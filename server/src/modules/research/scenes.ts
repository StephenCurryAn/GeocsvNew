import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { researchLocalAccess } from './access';
import { installStudies } from './studies';

export const sceneSchema = `CREATE TABLE IF NOT EXISTS geocsv_story_apps(
 slug text PRIMARY KEY, title text NOT NULL, region text NOT NULL, chapters jsonb NOT NULL,
 builtin boolean NOT NULL DEFAULT false, revision integer NOT NULL DEFAULT 1, updated timestamptz NOT NULL DEFAULT now()
); ALTER TABLE geocsv_story_apps ADD COLUMN IF NOT EXISTS owner_id uuid, ADD COLUMN IF NOT EXISTS is_public boolean NOT NULL DEFAULT false;`;
const label = (v: unknown, n: number) => {
  if (typeof v !== 'string' || !v.trim() || v.length > n) throw Error('请检查标题、区域与结论的长度');
  return v.trim();
};
export function sceneRouter(pool: Pool, init: () => Promise<unknown>) {
  const r = Router(),
    root = '/research/scenes';
  let startup: Promise<void> | undefined;
  async function prepare() {
    await init();
    const {
      rows: [schema],
    } = await pool.query(
      "SELECT to_regclass('research_findings') findings,to_regclass('geocsv_research_flows') flows",
    );
    if (schema.flows && schema.findings) await installStudies(pool);
  }
  r.use(root, researchLocalAccess, async (_req, res, next) => {
    try {
      await (startup ??= prepare().catch((e) => {
        startup = undefined;
        throw e;
      }));
      next();
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: '场景目录初始化失败' });
    }
  });
  r.get(root, async (_req, res) => {
    const { rows } = await pool.query(
      `select slug,title,region,builtin,revision,updated,(builtin or is_public) as public,coalesce(owner_id=$1,false) as mine,jsonb_array_length(chapters) as count,
 chapters->0->'snapshot'->>'run' as run,chapters->0->'snapshot'->'view' as view,chapters->0->'snapshot'->>'topicKey' as topic,
 (select max((chapter->'snapshot'->>'n')::int) from jsonb_array_elements(chapters) chapter) as n
 from geocsv_story_apps where builtin or is_public or owner_id=$1 order by builtin desc, updated desc`,
      [res.locals.owner],
    );
    res.json(rows);
  });
  r.get(root + '/findings', async (_req, res) => {
    if (!(await pool.query("select to_regclass('research_findings') ok")).rows[0].ok) {
      res.json([]);
      return;
    }
    const { rows } = await pool.query(
      `select f.id, f.run_id as run,f.saved_at as date,coalesce(r.binding->>'title','潍坊市 · 建成空间形态') as title,
 f.snapshot->'context' as context,f.snapshot->'plan' as plan,jsonb_array_length(f.snapshot->'codes') as n,u.metrics->>'name' as unit,
 (select coalesce(json_agg(json_build_object('id',id,'title',title,'count',jsonb_array_length(pages))),'[]') from research_documents d where d.run_id=f.run_id and original is not null) as docs
 from research_findings f join geocsv_research_runs r on r.id=f.run_id join geocsv_research_units u on u.run_id=f.run_id and u.unit_code=f.snapshot->>'code' where r.status='succeeded' and r.owner_id=$1 order by f.saved_at desc limit 200`,
      [res.locals.owner],
    );
    res.json(rows);
  });
  r.get(root + '/:slug', async (req, res) => {
    const {
      rows: [item],
    } = await pool.query(
      'select slug,title,region,chapters,builtin,revision,updated,(builtin or is_public) as public,coalesce(owner_id=$2,false) as mine from geocsv_story_apps where slug=$1 and (builtin or is_public or owner_id=$2)',
      [req.params.slug, res.locals.owner],
    );
    if (!item) {
      res.status(404).json({ error: '该场景尚未发布或本机缺少对应研究版本' });
      return;
    }
    res.json(item);
  });
  r.post(root, async (req, res) => {
    try {
      const { slug, revision, chapters } = req.body;
      const title = label(req.body.title, 88),
        region = label(req.body.region, 42);
      if (!Array.isArray(chapters) || !chapters.length || chapters.length > 24)
        throw Error('请选择 1–24 个发现');
      const items = [];
      for (const ch of chapters) {
        const {
          rows: [f],
        } = await pool.query(
          `select f.run_id,f.snapshot,r.binding from research_findings f join geocsv_research_runs r on r.id=f.run_id and r.status='succeeded' where f.id=$1 and r.owner_id=$2`,
          [ch.finding, res.locals.owner],
        );
        if (!f) throw Error('找不到已保存的发现');
        const snapshot = { ...f.snapshot, run: f.run_id, n: f.snapshot.codes.length };
        if (!snapshot.view?.color || !snapshot.plan?.metric || !snapshot.camera?.center)
          throw Error('该发现缺少地图视角，请先在工作台地图中重新保存');
        const docs = [];
        if (ch.pdf) {
          const {
            rows: [doc],
          } = await pool.query(
            'select id,title,source,codes,jsonb_array_length(pages) as count from research_documents where run_id=$1 and id=$2 and original is not null',
            [f.run_id, ch.pdf],
          );
          if (!doc || !Number.isInteger(ch.page) || ch.page < 1 || ch.page > doc.count)
            throw Error('原件与研究版本或页码不符');
          docs.push({ ...doc, scene: true, pdf: true, page: ch.page });
        }
        items.push({
          finding: ch.finding,
          title: label(ch.title, 50),
          text: label(ch.text, 300),
          snapshot,
          docs,
          peer: snapshot.peer,
        });
      }
      const args = [slug || randomUUID(), title, region, JSON.stringify(items), res.locals.owner];
      const result = slug
        ? await pool.query(
            'update geocsv_story_apps set title=$2,region=$3,chapters=$4,is_public=false,revision=revision+1,updated=now() where slug=$1 and revision=$6 and owner_id=$5 and not builtin returning slug,revision',
            [...args, revision],
          )
        : await pool.query(
            'insert into geocsv_story_apps(slug,title,region,chapters,owner_id) values($1,$2,$3,$4,$5) returning slug,revision',
            args,
          );
      if (!result.rowCount) {
        res.status(409).json({ error: '场景已更新或属于内置研究，请重新打开' });
        return;
      }
      res.status(slug ? 200 : 201).json(result.rows[0]);
    } catch (e) {
      res
        .status(400)
        .json({ error: e instanceof Error && !('code' in e) ? e.message : '无效的发现或章节参数' });
    }
  });
  return r;
}
