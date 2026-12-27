import type { Router } from 'express';
import type { Pool } from 'pg';
import multer from 'multer';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { schemaForColumns } from './fieldSchema';

const catalog = [
  ['clip', 'clipByArea', '相交线要素数', '条', ['areas', 'lines']],
  ['length', 'sumLength', '区内线长', 'km', ['clip']],
  ['density', 'divideByArea', '线网密度', 'km/km²', ['length', 'areas']],
  ['nearest', 'nearestDistance', '最近距离', 'km', ['areas', 'targets']],
  ['first', 'categoryShare', '基期分类占比', '%', ['areas', 'firstGrid']],
  ['last', 'categoryShare', '末期分类占比', '%', ['areas', 'lastGrid']],
  ['change', 'difference', '分类占比变化', '百分点', ['first', 'last']],
] as const;
const roles = ['areas', 'lines', 'targets', 'firstGrid', 'lastGrid'];
type Params = { category: number; ignore: number[] };
type Plan = {
  mode: 'spatial';
  inputs: string[];
  steps: { id: string; op: string; inputs: Record<string, string> }[];
  parameters: Params;
};
export function spatialPlan(ids: string[], parameters: Params): Plan {
  if (!Array.isArray(ids) || !ids.length || ids.some((k) => !catalog.some(([id]) => id === k)))
    throw Error('请选择已注册的空间算子');
  const needed = new Set(ids);
  for (const [id, , , , inputs] of [...catalog].reverse())
    if (needed.has(id)) for (const key of inputs) needed.add(key);
  return {
    mode: 'spatial',
    inputs: roles.filter((k) => needed.has(k)),
    parameters,
    steps: catalog
      .filter(([id]) => needed.has(id))
      .map(([id, op, , , inputs]) => ({ id, op, inputs: Object.fromEntries(inputs.map((k) => [k, k])) })),
  };
}
export function subsetPlan(plan: Plan, ids: string[]) {
  if (!Array.isArray(ids) || ids.some((id) => !plan.steps.some((step) => step.id === id)))
    throw Error('请从当前运行选择算子');
  return spatialPlan(ids, plan.parameters);
}
type ResultRow = {
  code: string;
  name: string;
  anchor: number[];
  area: number;
  geometry: unknown;
  [key: string]: unknown;
};
type Job = { files: Record<string, string>; c: Params & { code: string; name: string }; steps: string[] };
export interface MeasureProvider {
  id: string;
  execute: (job: Job) => Promise<{ rows: ResultRow[]; epsg: number }>;
}
const local: MeasureProvider = {
  id: 'local-utm-v1',
  execute: (job) =>
    new Promise((resolve, reject) => {
      const child = spawn(
        process.env.MORPH_PYTHON || 'python',
        ['-B', path.resolve('../scripts/spatial_measures.py')],
        { windowsHide: true, timeout: 240000, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } },
      );
      let text = '';
      child.stdout.setEncoding('utf8').on('data', (data) => {
        text += data;
      });
      child.stdin.on('error', reject);
      child.stderr.resume();
      child.on('error', reject);
      child.on('close', (code) => {
        try {
          if (code !== 0) throw Error('空间计算进程未完成，请检查 Python 依赖、输入规模与运行时间');
          const result = JSON.parse(text);
          if (result.error) throw Error(result.error);
          resolve(result);
        } catch (e) {
          reject(e);
        }
      });
      child.stdin.end(JSON.stringify(job));
    }),
};
const folder = path.resolve(process.env.RESEARCH_ASSETS || '../.research-assets', 'spatial');
const upload = multer({
  dest: folder,
  limits: { fileSize: 180 * 1024 * 1024, fields: 1, files: 5, fieldSize: 8192 },
}).fields(roles.map((name) => ({ name, maxCount: 1 })));
export function installSpatialTools(router: Router, root: string, pool: Pool, provider = local) {
  router.post(root + '/measure', upload, async (req, res) => {
    const uploads = (req.files as Record<string, Express.Multer.File[]>) || {};
    let saved = false;
    try {
      const raw = JSON.parse(req.body.config);
      let plan: Plan;
      const params = { category: Number(raw.category ?? 1), ignore: raw.ignore ?? [] };
      if (
        !Number.isInteger(params.category) ||
        !Array.isArray(params.ignore) ||
        !params.ignore.every(Number.isInteger) ||
        params.ignore.includes(params.category)
      )
        throw Error('分类值需为整数，且不能同时排除目标类别');
      if (raw.toolId) {
        const found = (
          await pool.query(
            "SELECT definition FROM geocsv_region_tools WHERE id=$1 AND owner_id=$2 AND definition->>'mode'='spatial'",
            [raw.toolId, res.locals.owner],
          )
        ).rows[0]?.definition;
        if (!found) throw Error('工具版本不存在');
        plan = spatialPlan(
          found.steps.map((s: { id: string }) => s.id),
          params,
        );
      } else plan = spatialPlan(raw.steps, params);
      const files: Record<string, string> = {},
        names: Record<string, string> = {},
        assets: Record<string, string> = {};
      let previous: Record<string, string> = {};
      if (raw.from) {
        const row = (
          await pool.query(
            "SELECT binding FROM geocsv_research_runs WHERE id=$1 AND owner_id=$2 AND binding->>'mode'='spatial'",
            [raw.from, res.locals.owner],
          )
        ).rows[0];
        if (!row) throw Error('找不到输入记录');
        previous = row.binding.assets;
        Object.assign(names, row.binding.names);
      }
      if (Object.keys(uploads).some((k) => !plan.inputs.includes(k))) throw Error('有文件没有绑定到选中步骤');
      for (const k of plan.inputs) {
        const f = uploads[k]?.[0];
        if (f) names[k] = Buffer.from(f.originalname, 'latin1').toString('utf8');
        const ref = f?.filename || previous[k];
        if (!ref || !/^\w+$/.test(ref)) throw Error('缺少输入 · ' + k);
        assets[k] = ref;
        files[k] = path.join(folder, ref);
      }
      const code = String(raw.code || '').trim(),
        name = String(raw.name || '').trim();
      if (!code) throw Error('请选择区域编码');
      const { rows, epsg } = await provider.execute({
        files,
        c: { ...params, code, name },
        steps: plan.steps.map((s) => s.id),
      });
      if (!rows.length) throw Error('没有可用区域');
      const cols: [string, string, string][] = [
        ...catalog
          .filter(([k]) => plan.steps.some((s) => s.id === k))
          .reverse()
          .map(([id, , label, unit]) => [id, label, unit] as [string, string, string]),
        ['area', '区域面积', 'km²'],
        ['name', '区域名称', ''],
      ];
      const labels = cols.map((c) => c[1]);
      const fields = schemaForColumns(labels, [
        Object.fromEntries(labels.map((label) => [label, label === '区域名称' ? '名称' : '1'])),
      ]).map((f, i) => ({ ...f, unit: cols[i][2] }));
      const payload = rows.map((r) => ({
        code: r.code,
        geometry: r.geometry,
        metrics: {
          name: r.name,
          code: r.code,
          county: '',
          area: r.area,
          anchor: r.anchor,
          ...Object.fromEntries(fields.map((f, i) => [f.key, r[cols[i][0]]])),
        },
      }));
      const binding = {
        mode: 'spatial',
        generic: true,
        fields,
        plan,
        code,
        name,
        epsg,
        provider: provider.id,
        assets,
        names,
        from: raw.from,
        toolId: raw.toolId,
        title: String(raw.title || '空间测度').slice(0, 80),
      };
      const id = randomUUID(),
        db = await pool.connect();
      try {
        await db.query('BEGIN');
        await db.query(
          "INSERT INTO geocsv_research_runs(id,status,binding,progress,completed_at,owner_id) VALUES($1,'succeeded',$2,100,now(),$3)",
          [id, binding, res.locals.owner],
        );
        await db.query(
          `INSERT INTO geocsv_research_units(run_id,unit_code,metrics,geom)
          SELECT $1,code,metrics,ST_Multi(ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON(geometry),4326)))
          FROM jsonb_to_recordset($2) a(code text,geometry jsonb,metrics jsonb)`,
          [id, JSON.stringify(payload)],
        );
        await db.query('COMMIT');
        saved = true;
      } catch (e) {
        await db.query('ROLLBACK');
        throw e;
      } finally {
        db.release();
      }
      res.status(201).json({ runId: id, binding });
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : '计算失败' });
    } finally {
      if (!saved)
        await Promise.allSettled(
          Object.values(uploads)
            .flat()
            .map((f) => rm(f.path, { force: true })),
        );
    }
  });
}
