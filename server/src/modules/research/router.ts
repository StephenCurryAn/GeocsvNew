import { publicStudy } from './publication';
import { accounts } from './accounts';
import { publicRuns } from './studies';
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { sceneRouter, sceneSchema } from './scenes';
import { geometryHandler } from './geometry';
import { createMoranStudy } from './moranStudy';
import { evidenceRouter } from './evidenceRouter';
import { createFlowRouter } from './flowRouter';
import { Router } from 'express';
import type { Pool, PoolClient } from 'pg';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import readline from 'node:readline';
import { catalogRouter, assetSchema, bind } from './catalog';
import { researchLocalAccess } from './access';
import { createRegionsRouter } from './regions';

// One database lock protects the active run across application instances.
const LOCK = 918403210;
const schema = `
CREATE TABLE IF NOT EXISTS geocsv_research_runs (
  id uuid PRIMARY KEY, status text NOT NULL, progress integer NOT NULL DEFAULT 0,
  error text, created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz
);
ALTER TABLE geocsv_research_runs ADD COLUMN IF NOT EXISTS owner_id uuid, ADD COLUMN IF NOT EXISTS is_public boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS assigned_at timestamptz;
CREATE INDEX IF NOT EXISTS research_owner_recent ON geocsv_research_runs(owner_id,created_at DESC);
CREATE TABLE IF NOT EXISTS geocsv_research_units (
  run_id uuid NOT NULL REFERENCES geocsv_research_runs(id), unit_code text NOT NULL,
  metrics jsonb NOT NULL, geom geometry(MultiPolygon,4326) NOT NULL,
  PRIMARY KEY (run_id, unit_code)
);`;

export function createResearchRouter(pool: Pool) {
  const router = Router();
  let initialized: Promise<unknown> | undefined;
  const init = () =>
    (initialized ??= pool.query(schema + assetSchema + sceneSchema).catch((error) => {
      initialized = undefined;
      throw error;
    }));
  router.use(accounts(pool, init));
  router.use(evidenceRouter(pool, init));
  router.use(sceneRouter(pool, init));
  router.use(catalogRouter(pool, init));
  router.use(createFlowRouter(pool, init));
  router.use(createRegionsRouter(pool, init));
  router.use(createMoranStudy(pool, init));
  router.get('/research/geometry/:key', researchLocalAccess, geometryHandler(pool));
  const latest = async (owner: string, runId?: string, excludeGeometry = false) => {
    await init();
    const client = await pool.connect();
    try {
      const lock = await client.query('SELECT pg_try_advisory_lock($1) AS locked', [LOCK]);
      if (lock.rows[0].locked) {
        try {
          await client.query(
            "UPDATE geocsv_research_runs SET status='failed',error='计算进程已中断',completed_at=now() WHERE status='running'",
          );
        } finally {
          await client.query('SELECT pg_advisory_unlock($1)', [LOCK]);
        }
      }
    } finally {
      client.release();
    }
    const r = runId
      ? await pool.query(
          "SELECT * FROM geocsv_research_runs WHERE id=$1 AND (owner_id=$2 OR id=ANY($3::uuid[]) OR (is_public AND status='succeeded'))",
          [runId, owner, publicRuns],
        )
      : await pool.query(
          'SELECT * FROM geocsv_research_runs WHERE binding IS NULL AND owner_id=$1 ORDER BY created_at DESC LIMIT 1',
          [owner],
        );
    if (!r.rows.length) return { status: 'idle', progress: 0 };
    const run = r.rows[0];
    const result: Record<string, unknown> = {
      status: run.status,
      progress: run.progress,
      runId: run.id,
      binding: run.binding,
    };
    if (run.error) result.error = run.error;
    if (run.status === 'succeeded') {
      const rows = await pool.query(
        'SELECT metrics' +
          (excludeGeometry
            ? ''
            : run.binding?.reference
              ? ', (select display from geocsv_reference_pack p where p.digest=$2 and p.code=unit_code) AS geometry'
              : run.binding
                ? ', ST_AsGeoJSON(geom,7)::json AS geometry'
                : '') +
          ' FROM geocsv_research_units WHERE run_id=$1 ORDER BY unit_code',
        !excludeGeometry && run.binding?.reference ? [run.id, run.binding.reference] : [run.id],
      );
      if (run.is_public && (!owner || run.owner_id !== owner) && !publicRuns.includes(run.id))
        Object.assign(result, publicStudy(run.binding, rows.rows));
      else result.rows = rows.rows.map((r) => r.metrics);
      if (run.binding && !run.binding.archivedFrom && excludeGeometry)
        result.geometryKey = run.binding.reference || run.id;
      if (run.binding && !excludeGeometry)
        result.features = rows.rows.map((r) => ({
          type: 'Feature',
          geometry: r.geometry,
          properties: { code: r.metrics.code },
        }));
    }
    return result;
  };

  type Inputs = Awaited<ReturnType<typeof bind>>;
  async function execute(client: PoolClient, id: string, inputs?: Inputs) {
    try {
      const root = process.env.LANDSCOPE_ROOT;
      let rows: Array<Record<string, unknown>> | undefined = inputs?.rows;
      if (!rows) {
        if (!root && !inputs) throw new Error('请配置 LANDSCOPE_ROOT');
        const python = process.env.MORPH_PYTHON || 'python';
        const script = path.resolve(process.cwd(), '../python_engine/research_morphology.py');
        const child = spawn(python, ['-B', '-u', script, ...(inputs ? ['--bound'] : [])], {
          env: { ...process.env, LANDSCOPE_ROOT: root, PYTHONIOENCODING: 'utf-8' },
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        child.stdin.on('error', () => {});
        child.stdin.end(inputs ? JSON.stringify(inputs.worker) : '');
        let stderr = '';
        child.stderr.on('data', (chunk) => {
          stderr = (stderr + String(chunk)).slice(-4000);
        });
        const lines = readline.createInterface({ input: child.stdout });
        let parseError: Error | undefined;
        let writes = Promise.resolve();
        lines.on('line', (line) => {
          try {
            const msg = JSON.parse(line);
            if (Array.isArray(msg.rows)) rows = msg.rows;
            if (Number.isInteger(msg.progress) && msg.progress >= 0 && msg.progress < 100) {
              writes = writes.then(async () => {
                await pool.query(
                  "UPDATE geocsv_research_runs SET progress=$2 WHERE id=$1 AND status='running'",
                  [id, msg.progress],
                );
              });
            }
          } catch {
            parseError = new Error('计算进程输出格式错误');
          }
        });
        await new Promise<void>((resolve, reject) => {
          child.once('error', reject);
          child.once('close', (code) =>
            code === 0 ? resolve() : reject(new Error(stderr || '计算进程退出 ' + code)),
          );
        });
        await writes;
        if (parseError) throw parseError;
      }
      if (
        !rows ||
        rows.length !== (inputs?.expected ?? 122) ||
        new Set(rows.map((r) => r.code)).size !== rows.length
      )
        throw new Error('计算结果缺少街镇或包含重复代码');
      const metrics = ['base', 'edge', 'road', 'junction', 'distance', 'shareChange'];
      const invalid = rows.find((r) => metrics.some((field) => !Number.isFinite(r[field])));
      if (invalid && inputs?.binding.mode !== 'join')
        throw new Error(invalid.code + ' 存在缺测指标，请检查三期覆盖及路网版本');
      await client.query('BEGIN');
      try {
        await client.query(
          `
          INSERT INTO geocsv_research_units(run_id,unit_code,metrics,geom)
          SELECT $1, item->>'code', item - 'geometry',
            ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(item->'geometry'),4326)),3))
          FROM jsonb_array_elements($2::jsonb) AS item
        `,
          [id, JSON.stringify(rows)],
        );
        const bad = await client.query(
          'SELECT unit_code FROM geocsv_research_units WHERE run_id=$1 AND (ST_IsEmpty(geom) OR NOT ST_IsValid(geom)) LIMIT 1',
          [id],
        );
        if (bad.rows.length) throw Error('无有效面几何 · ' + bad.rows[0].unit_code);
        await client.query(
          "UPDATE geocsv_research_runs SET status='succeeded',progress=100,completed_at=now() WHERE id=$1",
          [id],
        );
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    } catch (error) {
      await pool.query(
        "UPDATE geocsv_research_runs SET status='failed',error=$2,completed_at=now() WHERE id=$1",
        [id, String(error instanceof Error ? error.message : error).slice(-4000)],
      );
    } finally {
      try {
        await client.query('SELECT pg_advisory_unlock($1)', [LOCK]);
      } finally {
        client.release();
      }
    }
  }

  router.get('/research/cases', async (_req, res) => {
    const { rows } =
      await pool.query(`select id,coalesce(binding->>'title','潍坊市 · 城市形态') title,coalesce(binding->>'mode','compute') mode, created_at
      from geocsv_research_runs where is_public and status='succeeded' order by created_at desc`);
    res.json(rows);
  });
  router.get('/research/status', researchLocalAccess, async (_req, res) => {
    try {
      const id = _req.query.id;
      if (
        id !== undefined &&
        (typeof id !== 'string' ||
          !/^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.test(id))
      ) {
        res.status(400).json({ error: '无效的运行编号' });
        return;
      }
      const result = await latest(res.locals.owner, id, _req.query.excludeGeometry === '1');
      if (id && result.status === 'idle') {
        res.status(404).json({ error: '未找到该运行' });
        return;
      }
      if (_req.query.excludeGeometry === '1' && _req.acceptsEncodings('gzip') && 'rows' in result) {
        res
          .type('json')
          .set({ 'Cache-Control': 'private, no-store', Vary: 'Accept-Encoding', 'Content-Encoding': 'gzip' })
          .send(await promisify(gzip)(JSON.stringify(result), { level: 1 }));
        return;
      }
      res.json(result);
    } catch (error) {
      res.status(500).json({ error: String(error) });
    }
  });
  router.post('/research/run', researchLocalAccess, async (_req, res) => {
    let client: PoolClient | undefined;
    let locked = false;
    try {
      await init();
      let inputs: Inputs | undefined;
      if (_req.body && Object.keys(_req.body).length) {
        try {
          inputs = await bind(pool, _req.body.binding, res.locals.owner);
        } catch (error) {
          res.status(400).json({ error: error instanceof Error ? error.message : '角色绑定失败' });
          return;
        }
      }
      client = await pool.connect();
      const lock = await client.query('SELECT pg_try_advisory_lock($1) AS locked', [LOCK]);
      locked = lock.rows[0].locked;
      if (!locked) {
        client.release();
        client = undefined;
        res.status(409).json({ error: '已有计算正在运行，请稍后重试' });
        return;
      }
      // A previous process may have exited while its run was in progress.
      await client.query(
        "UPDATE geocsv_research_runs SET status='failed',error='计算进程已中断',completed_at=now() WHERE status='running'",
      );
      const id = randomUUID();
      await client.query(
        "INSERT INTO geocsv_research_runs(id,status,binding,owner_id) VALUES ($1,'running',$2,$3)",
        [id, inputs?.binding ?? null, res.locals.owner],
      );
      const held = client;
      client = undefined;
      locked = false;
      void execute(held, id, inputs).catch((error) => console.error('[research]', error));
      res.json({ status: 'running', progress: 0, runId: id });
    } catch (error) {
      if (client) {
        if (locked) await client.query('SELECT pg_advisory_unlock($1)', [LOCK]).catch(() => {});
        client.release();
      }
      res.status(500).json({ error: String(error) });
    }
  });
  return router;
}
