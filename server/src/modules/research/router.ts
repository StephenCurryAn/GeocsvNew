import { Router } from 'express';
import type { Pool, PoolClient } from 'pg';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import readline from 'node:readline';
import { researchLocalAccess } from './access';

// One database lock protects the active run across application instances.
const LOCK = 918403210;
const schema = `
CREATE TABLE IF NOT EXISTS geocsv_research_runs (
  id uuid PRIMARY KEY, status text NOT NULL, progress integer NOT NULL DEFAULT 0,
  error text, created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz
);
CREATE TABLE IF NOT EXISTS geocsv_research_units (
  run_id uuid NOT NULL REFERENCES geocsv_research_runs(id), unit_code text NOT NULL,
  metrics jsonb NOT NULL, geom geometry(MultiPolygon,4326) NOT NULL,
  PRIMARY KEY (run_id, unit_code)
);`;

export function createResearchRouter(pool: Pool) {
  const router = Router();
  let initialized: Promise<unknown> | undefined;
  const init = () =>
    (initialized ??= pool.query(schema).catch((error) => {
      initialized = undefined;
      throw error;
    }));
  const latest = async () => {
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
    const r = await pool.query('SELECT * FROM geocsv_research_runs ORDER BY created_at DESC LIMIT 1');
    if (!r.rows.length) return { status: 'idle', progress: 0 };
    const run = r.rows[0];
    const result: Record<string, unknown> = { status: run.status, progress: run.progress, runId: run.id };
    if (run.error) result.error = run.error;
    if (run.status === 'succeeded') {
      const rows = await pool.query(
        'SELECT metrics FROM geocsv_research_units WHERE run_id=$1 ORDER BY unit_code',
        [run.id],
      );
      result.rows = rows.rows.map((r) => r.metrics);
    }
    return result;
  };

  async function execute(client: PoolClient, id: string) {
    try {
      const root = process.env.LANDSCOPE_ROOT;
      if (!root) throw new Error('请配置 LANDSCOPE_ROOT');
      const python = process.env.MORPH_PYTHON || 'python';
      const script = path.resolve(process.cwd(), '../python_engine/research_morphology.py');
      const child = spawn(python, ['-B', '-u', script], {
        env: { ...process.env, LANDSCOPE_ROOT: root, PYTHONIOENCODING: 'utf-8' },
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let rows: Array<Record<string, any>> | undefined;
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
      if (!rows || rows.length !== 122 || new Set(rows.map((r) => r.code)).size !== 122)
        throw new Error('计算结果缺少街镇或包含重复代码');
      const metrics = ['base', 'edge', 'road', 'junction', 'distance', 'shareChange'];
      const invalid = rows.find((r) => metrics.some((field) => !Number.isFinite(r[field])));
      if (invalid) throw new Error(invalid.code + ' 存在缺测指标，请检查三期覆盖及路网版本');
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

  router.get('/research/status', researchLocalAccess, async (_req, res) => {
    try {
      res.json(await latest());
    } catch (error) {
      res.status(500).json({ error: String(error) });
    }
  });
  router.post('/research/run', researchLocalAccess, async (_req, res) => {
    let client: PoolClient | undefined;
    let locked = false;
    try {
      await init();
      client = await pool.connect();
      const lock = await client.query('SELECT pg_try_advisory_lock($1) AS locked', [LOCK]);
      locked = lock.rows[0].locked;
      if (!locked) {
        client.release();
        client = undefined;
        res.json(await latest());
        return;
      }
      // A previous process may have exited while its run was in progress.
      await client.query(
        "UPDATE geocsv_research_runs SET status='failed',error='计算进程已中断',completed_at=now() WHERE status='running'",
      );
      const id = randomUUID();
      await client.query("INSERT INTO geocsv_research_runs(id,status) VALUES ($1,'running')", [id]);
      const held = client;
      client = undefined;
      locked = false;
      void execute(held, id).catch((error) => console.error('[research]', error));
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
