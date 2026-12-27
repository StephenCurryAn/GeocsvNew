import { restoreTableScope } from './tableScope';
import { Router } from 'express';
import type { Pool } from 'pg';

const summary = 'id,title,revision,updated,expires';
const scoped = 'owner_id=$1 AND (expires IS NULL OR expires>now())';
const stale = { error: '对话已更新、删除或过期，请重新打开后再修改' };

function validTurn(turn: unknown) {
  const t = turn as {
    question?: unknown;
    plan?: { title?: unknown; steps?: unknown; roles?: unknown; alternatives?: unknown; selection?: unknown };
  };
  return (
    typeof t?.question === 'string' &&
    !!t.question.trim() &&
    t.question.length <= 500 &&
    typeof t.plan?.title === 'string' &&
    Array.isArray(t.plan.steps) &&
    Array.isArray(t.plan.roles) &&
    Array.isArray(t.plan.alternatives) &&
    Array.isArray(t.plan.selection)
  );
}
export function conversations(pool: Pool) {
  const r = Router();
  r.get('/', async (_req, res) => {
    res.json(
      (
        await pool.query(
          'SELECT ' + summary + ' FROM geocsv_chats WHERE ' + scoped + ' ORDER BY updated DESC',
          [res.locals.owner],
        )
      ).rows,
    );
  });
  r.param('id', (req, res, next, id) => {
    if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)) return res.sendStatus(400);
    next();
  });
  // One insert per v1 chat. Cloned tabs must not overwrite newer edits.
  r.post('/:id/import', async (req, res) => {
    const turns = req.body?.turns;
    if (!Array.isArray(turns) || turns.length < 1 || turns.length > 24 || !turns.every(validTurn))
      return res.status(400).json({ error: '旧对话格式不完整，已保留原记录' });
    await pool.query(
      `INSERT INTO geocsv_chats(owner_id,id,title,turns,expires)
      VALUES($1,$2,$3,$4,CASE WHEN $5 THEN NULL ELSE now()+interval '7 days' END)
      ON CONFLICT DO NOTHING`,
      [
        res.locals.owner,
        req.params.id,
        turns[0].question.slice(0, 80),
        JSON.stringify(turns),
        !!res.locals.name,
      ],
    );
    res.json({ ok: true });
  });
  // Store a read-only report, never source rows or a caller-provided navigation URL.
  r.post('/:id/results', async (req, res) => {
    const { id, revision, title, report, projects } = req.body ?? {};
    const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
    if (
      typeof id !== 'string' ||
      !uuid.test(id) ||
      !Number.isSafeInteger(revision) ||
      revision < 1 ||
      typeof title !== 'string' ||
      !title.trim() ||
      title.length > 100 ||
      typeof report !== 'string' ||
      !report.trim() ||
      report.length > 24000 ||
      !Array.isArray(projects) ||
      projects.length > 10 ||
      projects.some((v) => typeof v !== 'string' || !uuid.test(v))
    )
      return res.status(400).json({ error: '结果摘要格式或长度不符合要求' });
    const saved = await pool.query(
      `INSERT INTO geocsv_chat_results(owner_id,chat_id,id,title,report,projects)
      SELECT owner_id,id,$4,$5,$6,$7::jsonb FROM geocsv_chats WHERE ` +
        scoped +
        ` AND id=$2 AND revision=$3
      ON CONFLICT(owner_id,chat_id,id) DO UPDATE SET id=excluded.id
      RETURNING id,created,title,report,projects`,
      [res.locals.owner, req.params.id, revision, id, title, report, JSON.stringify(projects)],
    );
    if (!saved.rowCount) return res.status(409).json(stale);
    res.json(saved.rows[0]);
  });
  r.get('/:id', async (req, res) => {
    const item = (
      await pool.query('SELECT ' + summary + ',turns FROM geocsv_chats WHERE ' + scoped + ' AND id=$2', [
        res.locals.owner,
        req.params.id,
      ])
    ).rows[0];
    if (!item) return res.status(404).json(stale);
    restoreTableScope(item.turns);
    item.results = (
      await pool.query(
        'SELECT id,created,title,report,projects FROM geocsv_chat_results WHERE owner_id=$1 AND chat_id=$2 ORDER BY created DESC',
        [res.locals.owner, req.params.id],
      )
    ).rows;
    res.json(item);
  });
  r.delete('/:id', async (req, res) => {
    if (!/^[1-9]\d{0,8}$/.test(String(req.query.revision))) return res.status(400).json(stale);
    const result = await pool.query('DELETE FROM geocsv_chats WHERE owner_id=$1 AND id=$2 AND revision=$3', [
      res.locals.owner,
      req.params.id,
      Number(req.query.revision),
    ]);
    if (!result.rowCount) return res.status(409).json(stale);
    res.json({ ok: true });
  });
  r.put('/:id', async (req, res) => {
    const { turn, revision, append, title, keep } = req.body ?? {};
    const args = [res.locals.owner, req.params.id];
    if (
      !Number.isSafeInteger(revision) ||
      revision < 0 ||
      (title !== undefined && (typeof title !== 'string' || !title.trim() || title.length > 80)) ||
      (keep !== undefined && typeof keep !== 'boolean') ||
      (keep && !res.locals.name) ||
      (append !== undefined && typeof append !== 'boolean') ||
      ((!revision || turn !== undefined) && !validTurn(turn))
    )
      return res.status(400).json({ error: '请检查对话内容及保存期限' });
    const data = turn ? JSON.stringify([turn]) : null;
    const saved =
      revision === 0
        ? await pool.query(
            `INSERT INTO geocsv_chats(owner_id,id,title,turns,expires)
       VALUES($1,$2,$3,$4,CASE WHEN $5 THEN NULL ELSE now()+interval '7 days' END)
       ON CONFLICT DO NOTHING RETURNING ` + summary,
            [...args, turn.question.slice(0, 80), data, keep ?? !!res.locals.name],
          )
        : await pool.query(
            `UPDATE geocsv_chats SET title=coalesce($4,title), revision=revision+1, updated=now(),
       expires=CASE WHEN coalesce($5,expires IS NULL) THEN NULL ELSE now()+interval '7 days' END,
       turns=CASE WHEN $6::jsonb IS NULL THEN turns WHEN $7 THEN turns || $6 ELSE (turns - -1) || $6 END
       WHERE ` +
              scoped +
              ' AND id=$2 AND revision=$3 RETURNING ' +
              summary,
            [...args, revision, title?.trim(), keep, data, !!append],
          );
    if (!saved.rowCount) return res.status(409).json(stale);
    res.json(saved.rows[0]);
  });
  return r;
}
