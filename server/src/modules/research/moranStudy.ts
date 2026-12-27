import { classify, type Local } from './lisa';
import { Router } from 'express';
import type { Pool } from 'pg';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { researchLocalAccess } from './access';
import { builtinFields, type DataField } from './fieldSchema';

type Row = { id: string; metrics: Record<string, unknown>; geometry?: unknown };
type Options = { field: string; contiguity: 'queen' | 'rook'; permutations: number; seed: number };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const extraLabels: Record<string, [string, string]> = {
  area: ['区域面积', 'km²'],
  valid: ['有效像元比例', ''],
  change: ['建成面积变化', 'km²'],
};
const schema = `
CREATE TABLE IF NOT EXISTS geocsv_moran_studies(
  id uuid PRIMARY KEY,
  run_id uuid NOT NULL REFERENCES geocsv_research_runs(id),
  options jsonb NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);`;

export function moranFields(rows: Row[], declared: DataField[] = []): DataField[] {
  const known = new Map([...builtinFields, ...declared].map((f) => [f.key, f]));
  const fields = new Map<string, DataField>();
  for (const row of rows) {
    for (const [key, value] of Object.entries(row.metrics)) {
      if (typeof value !== 'number' || !Number.isFinite(value) || fields.has(key)) continue;
      const f = known.get(key);
      const label = extraLabels[key];
      fields.set(
        key,
        f?.type === 'number'
          ? f
          : {
              key,
              label: label?.[0] ?? key,
              type: 'number',
              unit: label?.[1] ?? '',
            },
      );
    }
  }
  const ordered = [
    ...declared.filter((f) => fields.has(f.key)),
    ...Array.from(fields.values()).filter((f) => !declared.some((d) => d.key === f.key)),
  ];
  return ordered.filter(
    (f) => f.key !== 'area' || !declared.some((d) => d.label === '区域面积' && d.key !== 'area'),
  );
}

function execute(spec: unknown): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.env.MORPH_PYTHON || 'python',
      ['-B', path.resolve(process.cwd(), '../scripts/study_moran.py')],
      {
        windowsHide: true,
        timeout: 240000,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      },
    );
    let output = '';
    let tooLarge = false;
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      output += chunk;
      if (output.length > 32 * 1024 * 1024) {
        tooLarge = true;
        child.kill();
      }
    });
    child.stderr.resume();
    child.stdin.on('error', () => {});
    child.once('error', reject);
    child.once('close', (code) => {
      try {
        if (tooLarge) throw Error('结果过大，请缩小研究区');
        if (code !== 0) throw Error('空间统计进程未完成，请检查 Python 环境或运行时间');
        const result = JSON.parse(output);
        if (result.error) throw Error(result.error);
        resolve(result);
      } catch (error) {
        reject(error);
      }
    });
    child.stdin.end(JSON.stringify(spec));
  });
}

export function createMoranStudy(pool: Pool, init: () => Promise<unknown>) {
  const router = Router();
  let ready: Promise<unknown> | undefined;
  router.use('/research/moran-study', researchLocalAccess, async (_req, _res, next) => {
    try {
      await (ready ??= init()
        .then(() => pool.query(schema))
        .catch((error) => {
          ready = undefined;
          throw error;
        }));
      next();
    } catch (error) {
      next(error);
    }
  });

  async function load(id: string, geometry: boolean) {
    if (!uuid.test(id)) throw Error('研究编号无效');
    const run = (await pool.query('SELECT status,binding FROM geocsv_research_runs WHERE id=$1', [id]))
      .rows[0];
    if (!run || run.status !== 'succeeded') throw Error('研究不存在或尚未完成');
    const rows = (
      await pool.query(
        'SELECT unit_code AS id,metrics' +
          (geometry ? " ,encode(ST_AsBinary(geom),'base64') AS geometry" : '') +
          ' FROM geocsv_research_units WHERE run_id=$1 ORDER BY unit_code LIMIT 20001',
        [id],
      )
    ).rows as Row[];
    if (!rows.length || rows.length > 20000) throw Error('空间统计需要 1 至 20000 个单元');
    const declared = Array.isArray(run.binding?.fields) ? (run.binding.fields as DataField[]) : [];
    return { rows, fields: moranFields(rows, declared) };
  }

  router.get('/research/moran-study/results/:id', async (req, res) => {
    try {
      if (!uuid.test(req.params.id)) throw Error('结果编号无效');
      const item = (
        await pool.query(
          'SELECT id,run_id AS "runId",options,result,created_at AS "createdAt" FROM geocsv_moran_studies WHERE id=$1 AND run_id IN (SELECT id FROM geocsv_research_runs WHERE owner_id=$2)',
          [req.params.id, res.locals.owner],
        )
      ).rows[0];
      if (!item) {
        res.status(404).json({ error: '结果不存在' });
        return;
      }
      res.json(item);
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : '读取失败' });
    }
  });

  router.get('/research/moran-study/:runId', async (req, res) => {
    try {
      const { rows, fields } = await load(req.params.runId, false);
      res.json({ fields, count: rows.length });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : '读取失败' });
    }
  });

  router.post('/research/moran-study/:runId', async (req, res) => {
    try {
      const { field, contiguity = 'queen', permutations = 199, seed = 42 } = req.body ?? {};
      if (
        typeof field !== 'string' ||
        !['queen', 'rook'].includes(contiguity) ||
        !Number.isInteger(permutations) ||
        permutations < 0 ||
        permutations > 9999 ||
        !Number.isInteger(seed) ||
        seed < 0 ||
        seed > 2147483647
      )
        throw Error('请选择数值字段、邻接法和有效的置换次数');
      const { rows, fields } = await load(req.params.runId, true);
      const selected = fields.find((f) => f.key === field);
      if (!selected) throw Error('该研究没有所选数值字段');
      const options: Options = { field, contiguity, permutations, seed };
      const result = await execute({
        ...options,
        rows: rows.map((row) => ({
          id: row.id,
          geometry: row.geometry,
          value: typeof row.metrics[field] === 'number' ? row.metrics[field] : null,
        })),
      });
      const local = Array.isArray(result.local) ? (result.local as { id: string }[]) : [];
      const source = new Map(rows.map((row) => [row.id, row.metrics]));
      result.local = classify(local as Local[], 0.05, 'raw').map((row) => ({
        ...row,
        name: String(source.get(row.id)?.name ?? row.id),
        value: source.get(row.id)?.[field] ?? null,
      }));
      result.field = selected;
      const id = randomUUID();
      await pool.query('INSERT INTO geocsv_moran_studies(id,run_id,options,result) VALUES($1,$2,$3,$4)', [
        id,
        req.params.runId,
        options,
        result,
      ]);
      res.status(201).json({ id, runId: req.params.runId, options, result });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : '空间统计失败' });
    }
  });
  return router;
}
