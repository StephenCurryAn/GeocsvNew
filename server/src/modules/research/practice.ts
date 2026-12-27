import { Router } from 'express';
import { execFile } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Pool } from 'pg';
import { pointMatches } from './pointMatches';
import { local } from './spatialTools';
import { spatialPlan } from './shared/spatialPlan';

// Sample options select fixed files. Never resolve request paths, project IDs or personal asset IDs here.
const folder = path.resolve('../python_engine/samples/measurement');
const inputs = {
  areas: 'boundary.geojson',
  lines: 'roads.geojson',
  targets: 'major.geojson',
  firstGrid: '2018.tif',
  middleGrid: '2020.tif',
  lastGrid: '2023.tif',
  threshold: 'threshold2020.tif',
  gap: 'gap2020.tif',
  shift: 'shift2020.tif',
  degrees: 'degrees2020.tif',
  pointAreas: 'areas.geojson',
  points: 'points.geojson',
};
type Role = keyof typeof inputs;
const file = (role: Role) => path.join(folder, inputs[role]);
const features = async (role: Role) =>
  (JSON.parse(await readFile(file(role), 'utf8')) as GeoJSON.FeatureCollection).features;

async function points(pool: Pool, deduplicate: boolean) {
  const [areas, points] = await Promise.all([features('pointAreas'), features('points')]);
  const rows = points.map(({ properties, geometry }, index) => {
    const [x, y] = (geometry as GeoJSON.Point).coordinates;
    return {
      seq: index + 1,
      pid: deduplicate ? properties!.id : String(index + 1),
      category: properties!.kind,
      x,
      y,
      props: properties,
    };
  });
  // The production classifier runs on a statement-local set of areas. No research or source tables are written.
  const audit = await pool.query(
    `WITH region_shapes AS (
      SELECT code,ST_SetSRID(ST_GeomFromGeoJSON(geometry),4326) geom
      FROM jsonb_to_recordset($3::jsonb) a(code text, geometry jsonb)
    ), ` +
      pointMatches(true) +
      ` SELECT seq,props->>'id' AS id,unit_code AS code,status FROM matches ORDER BY seq`,
    [
      JSON.stringify(rows),
      '',
      JSON.stringify(areas.map((f) => ({ code: f.properties!.code, geometry: f.geometry }))),
    ],
  );
  return {
    audit: audit.rows,
    rows: areas.map(({ properties: p }) => ({
      code: p!.code,
      name: p!.name,
      count: audit.rows.filter((r) => r.code === p!.code && r.status === 'matched').length,
    })),
  };
}

function morphology(middle: Role) {
  const bound = {
    boundary: { path: file('areas'), code: 'id', name: 'name', county: 'county' },
    roads: { path: file('lines'), major: 'major' },
    rasters: [file('firstGrid'), file(middle), file('lastGrid')],
    built: 7,
    excluded: [0, 10],
  };
  return new Promise<{ rows: Record<string, unknown>[] }>((resolve, reject) => {
    const child = execFile(
      process.env.MORPH_PYTHON || 'python',
      ['-B', '-u', path.resolve('../python_engine/research_morphology.py'), '--bound'],
      {
        windowsHide: true,
        timeout: 30000,
        env: { ...process.env, LANDSCOPE_ROOT: undefined, PYTHONIOENCODING: 'utf-8' },
      },
      (error, stdout, stderr) => {
        if (error)
          return reject(
            Error(stderr.match(/形态计算失败：[^\r\n]+/)?.[0] || '模拟计算未完成，请检查本机 Python 环境。'),
          );
        try {
          const last = JSON.parse(stdout.trim().split('\n').pop()!);
          if (last.rows?.length !== 2) throw Error();
          resolve({ rows: last.rows });
        } catch {
          reject(Error('未取得完整的模拟结果。'));
        }
      },
    );
    child.stdin?.on('error', reject);
    child.stdin?.end(JSON.stringify(bound));
  });
}

export function practice(pool: Pool) {
  const r = Router();
  let computing = false;
  r.get('/', async (_req, res) => {
    try {
      const files = await Promise.all(
        (Object.keys(inputs) as Role[]).map(async (key) => [
          key,
          { name: inputs[key], bytes: (await stat(file(key))).size },
        ]),
      );
      res.json({ files: Object.fromEntries(files), simulated: true });
    } catch {
      res.status(503).json({ error: '模拟文件未安装完整。请返回原配置，已有研究不受影响。' });
    }
  });
  r.post('/', async (req, res) => {
    if (computing) return res.status(429).json({ error: '另一项模拟计算尚未结束，请稍后再试。' });
    const { mode, steps, middle, deduplicate } = req.body ?? {};
    const allowed =
      mode === 'spatial'
        ? ['mode', 'steps']
        : mode === 'morphology'
          ? ['mode', 'middle']
          : mode === 'points'
            ? ['mode', 'deduplicate']
            : [];
    if (!allowed.length || Object.keys(req.body).some((k) => !allowed.includes(k)))
      return res.status(400).json({ error: '模拟体验只能使用内置样本。' });
    computing = true;
    try {
      let result;
      if (mode === 'points') {
        if (typeof deduplicate !== 'boolean') throw Error('请核对点位去重设置。');
        result = await points(pool, deduplicate);
      } else if (mode === 'morphology') {
        if (!['middleGrid', 'threshold', 'gap', 'shift', 'degrees'].includes(middle))
          throw Error('请选用模拟中期栅格。');
        result = await morphology(middle);
      } else {
        if (!Array.isArray(steps) || steps.length > 7 || new Set(steps).size !== steps.length)
          throw Error('请核对选中的指标。');
        const plan = spatialPlan(steps, { category: 7, ignore: [0, 10] });
        result = await local.execute({
          files: Object.fromEntries(plan.inputs.map((role) => [role, file(role as Role)])),
          steps: plan.steps.map((s) => s.id),
          c: { ...plan.parameters, code: 'id', name: 'name' },
        });
      }
      res.json({ ...result, mode, simulated: true });
    } catch (e) {
      const message = e instanceof Error ? e.message : '';
      res.status(400).json({
        error: /^[\u4e00-\u9fff]/.test(message) ? message : '模拟计算未完成，请检查示例文件和本机计算环境。',
      });
    } finally {
      computing = false;
    }
  });
  return r;
}
