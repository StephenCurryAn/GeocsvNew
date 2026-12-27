import { formInputs, roadVintage } from './shared/formArchive';
import { schemaForColumns, fieldValue } from './fieldSchema';
import { Router } from 'express';
import type { Pool } from 'pg';
import multer from 'multer';
import { createReadStream, promises as fs } from 'node:fs';
import { randomUUID, createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';
import Papa from 'papaparse';
import { area, bbox, pointOnFeature, booleanValid } from '@turf/turf';
import { researchLocalAccess } from './access';

type Kind = 'boundary' | 'roads' | 'raster' | 'table';
type Metadata = {
  kind: Kind;
  fields: string[];
  count?: number;
  bounds?: number[];
  crs?: string;
  resolution?: number;
  metricGrid?: boolean;
  grid?: number[];
  bands?: number;
  width?: number;
  height?: number;
  sample?: Record<string, string>[];
};
type Asset = Metadata & {
  id: string;
  name: string;
  version: number;
  digest: string;
  bytes: number;
  builtin?: boolean;
  sourceFiles?: string[];
  year?: number;
};
const directory = path.resolve(process.env.RESEARCH_ASSETS || '../.research-assets');
const root = () => process.env.LANDSCOPE_ROOT || '';
export const assetSchema = `
CREATE TABLE IF NOT EXISTS geocsv_workspace_assets(
 id uuid primary key,name text not null,version integer not null,digest text not null,owner_id uuid not null, unique(owner_id,digest),
 filename text not null,bytes bigint not null,metadata jsonb not null, created_at timestamptz default now(),
 unique(owner_id,name,version)
);
ALTER TABLE geocsv_research_runs ADD COLUMN IF NOT EXISTS binding jsonb;`;

const keys = ['base', 'edge', 'road', 'junction', 'distance', 'shareChange'];
const label = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');
const hashFile = async (paths: string[]) => {
  const h = createHash('sha256');
  for (const file of paths) for await (const chunk of createReadStream(file)) h.update(chunk);
  return h.digest('hex');
};
const cache = new Map<string, Promise<Asset>>();
async function builtins() {
  if (!root()) return [];
  const items: [string, string, Metadata, string[], number?][] = [
    [
      'town',
      '潍坊市 · 街镇边界',
      { kind: 'boundary', fields: ['code', 'name', 'county'], count: 122, crs: 'EPSG:4326' },
      ['seed/regions.json.gz'],
    ],
    ...formInputs.years.map((y): (typeof items)[number] => [
      'lc' + y,
      '土地覆被 · ' + y,
      { kind: 'raster', fields: [], resolution: 10, crs: 'EPSG:32650' },
      ['.raster/50S_' + y + '.tif'],
      y,
    ]),
    [
      'osm',
      '潍坊市 · OSM 车行路网',
      { kind: 'roads', fields: [], crs: 'EPSG:4326' },
      ['.raster/pivot/roads.gz', '.raster/pivot/nodes.json.gz'],
      roadVintage,
    ],
  ];
  const list = await Promise.all(
    items.map(async ([id, name, meta, files, year]) => {
      try {
        const paths = files.map((f) => path.join(root(), f));
        const stats = await Promise.all(paths.map((f) => fs.stat(f)));
        const stamp = id + JSON.stringify(stats.map((s) => [s.size, s.mtimeMs]));
        if (!cache.has(stamp))
          cache.set(
            stamp,
            hashFile(paths).then((digest) => ({
              ...meta,
              id,
              name,
              builtin: true,
              sourceFiles: files,
              version: 1,
              digest,
              year,
              bytes: stats.reduce((n, s) => n + s.size, 0),
            })),
          );
        return await cache.get(stamp);
      } catch {
        return null;
      }
    }),
  );
  return list.filter((a): a is Asset => !!a);
}
export function csv(text: string) {
  const data = Papa.parse<Record<string, string>>(text.replace(/^\uFEFF/, ''), {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (x) => x.trim(),
  });
  const fields = data.meta.fields || [];
  if (
    data.errors.length ||
    !data.data.length ||
    !fields.length ||
    fields.some((f) => !f) ||
    Object.keys(data.meta.renamedHeaders || {}).length
  )
    throw Error('CSV 表头须唯一，数据行须与表头列数一致');
  return { fields, rows: data.data };
}
function preview(rows: Record<string, unknown>[], fields: string[]) {
  return rows
    .slice(0, 3)
    .map((row) => Object.fromEntries(fields.slice(0, 20).map((f) => [f, String(row[f] ?? '').slice(0, 80)])));
}
export function vector(text: string): Metadata {
  const obj = JSON.parse(text);
  if (obj?.type !== 'FeatureCollection' || !Array.isArray(obj.features) || !obj.features.length)
    throw Error('请选择非空 GeoJSON FeatureCollection');
  const polygon = ['Polygon', 'MultiPolygon'],
    line = ['LineString', 'MultiLineString'];
  const boundary = polygon.includes(obj.features[0]?.geometry?.type);
  if (obj.crs && !/(?:^|[:/])(?:4326|CRS84)$/i.test(String(obj.crs.properties?.name ?? '')))
    throw Error('请将 GeoJSON 从声明的坐标系重投影到 WGS84（EPSG:4326），按经度、纬度顺序导出。');
  const fields = new Set<string>();
  for (const feature of obj.features) {
    if (
      feature?.type !== 'Feature' ||
      !(boundary ? polygon : line).includes(feature.geometry?.type) ||
      !feature.properties ||
      !booleanValid(feature)
    )
      throw Error('只支持几何有效、属性非空的单一面或线图层');
    Object.keys(feature.properties).forEach((f) => fields.add(f));
  }
  const bounds = bbox(obj, { recompute: true });
  if (
    !bounds.every(Number.isFinite) ||
    bounds[0] < -180 ||
    bounds[2] > 180 ||
    bounds[1] < -90 ||
    bounds[3] > 90
  )
    throw Error('请先将矢量转为 WGS84 经纬度');
  if (!fields.size) throw Error('图层缺少属性字段');
  return {
    kind: boundary ? 'boundary' : 'roads',
    count: obj.features.length,
    crs: 'EPSG:4326',
    bounds,
    fields: [...fields],
    sample: preview(
      obj.features.map((f: GeoJSON.Feature) => f.properties),
      [...fields],
    ),
  };
}
async function inspect(file: string, ext: string, size: number): Promise<Metadata> {
  if (['.tif', '.tiff'].includes(ext)) {
    const { stdout } = await promisify(execFile)(
      process.env.MORPH_PYTHON || 'python',
      ['-B', path.resolve('../python_engine/research_morphology.py'), '--inspect', file],
      { timeout: 30000, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } },
    );
    return { ...JSON.parse(stdout), kind: 'raster', fields: [] };
  }
  if (size > 64 * 1024 * 1024) throw Error('CSV 和 GeoJSON 单文件上限 64 MB');
  const text = new TextDecoder('utf-8', { fatal: true })
    .decode(await fs.readFile(file))
    .replace(/^\uFEFF/, '');
  if (ext !== '.csv') return vector(text);
  const { rows, fields } = csv(text);
  return { kind: 'table', count: rows.length, fields, sample: preview(rows, fields) };
}

const columns = 'id,name,version,digest,bytes::float8 AS bytes, metadata';
function asset(row: any): Asset {
  const { metadata, ...rest } = row;
  return { ...metadata, ...rest };
}
async function catalog(pool: Pool, owner: string) {
  const { rows } = await pool.query(
    'SELECT ' + columns + ' FROM geocsv_workspace_assets WHERE owner_id=$1 ORDER BY created_at DESC',
    [owner],
  );
  return [...(await builtins()), ...rows.map(asset)];
}
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdir(directory, { recursive: true }).then(
      () => cb(null, directory),
      (e) => cb(e, directory),
    );
  },
  filename: (_req, file, cb) => cb(null, randomUUID() + path.extname(file.originalname).toLowerCase()),
});
const upload = multer({
  storage,
  limits: { fileSize: 1024 ** 3, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!/\.(csv|geojson|json|tiff?)$/i.test(file.originalname))
      return cb(Error('仅支持 GeoJSON、CSV 或 GeoTIFF'));
    cb(null, true);
  },
}).single('file');

export function catalogRouter(pool: Pool, init: () => Promise<unknown>) {
  const app = Router();
  app.use('/research/assets', researchLocalAccess);
  app.post('/research/assets/match', async (req, res) => {
    try {
      await init();
      const b = req.body || {};
      const { resolve, check } = await resolver(pool, res.locals.owner, b.digests);
      const boundary = await resolve(b.boundary, 'boundary'),
        table = await resolve(b.table, 'table');
      const code = check(boundary.a, b.code),
        key = check(table.a, b.key);
      const features = await boundaryFeatures(boundary.file);
      const attrs = csv(await fs.readFile(table.file, 'utf8')).rows;
      res.json(
        matchReport(
          features.map((f) => label(f.properties?.[code])),
          attrs.map((row) => label(row[key])),
        ),
      );
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : '无法核对编码' });
    }
  });
  // Only user imports with their original digest can be rebound in a guide.
  app.get(['/research/assets/:id/roads', '/research/assets/:id/input'], async (req, res) => {
    if (typeof req.params.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(req.params.id)) {
      res.sendStatus(400);
      return;
    }
    await init();
    const { rows } = await pool.query(
      "SELECT filename,digest FROM geocsv_workspace_assets WHERE id::text=$1 AND owner_id=$3 AND ($2 OR metadata->>'kind'='roads')",
      [req.params.id, req.path.endsWith('/input'), res.locals.owner],
    );
    if (!rows.length) {
      res.sendStatus(404);
      return;
    }
    const file = path.join(directory, rows[0].filename);
    try {
      if ((await hashFile([file])) !== rows[0].digest) throw Error('文件有变更');
      res
        .type(req.path.endsWith('/input') ? 'application/octet-stream' : 'application/geo+json')
        .sendFile(path.basename(file), { root: directory });
    } catch {
      res.sendStatus(409);
    }
  });
  app.get('/research/assets', async (_req, res) => {
    try {
      await init();
      const runs = await pool.query(
        `SELECT id, binding, status, progress, created_at AS date FROM geocsv_research_runs WHERE owner_id=$1 ORDER BY created_at DESC LIMIT 80`,
        [res.locals.owner],
      );
      res.json({
        assets: await catalog(pool, res.locals.owner),
        runs: runs.rows.map((r) =>
          r.binding
            ? r
            : {
                ...r,
                legacy: true,
                binding: {
                  mode: 'compute',
                  title: '潍坊 · 内置形态测度（历史版本）',
                  years: formInputs.years,
                },
              },
        ),
      });
    } catch {
      res.status(500).json({ error: '无法读取本地研究库' });
    }
  });
  app.post('/research/assets', (req, res) =>
    upload(req, res, async (error) => {
      if (error || !req.file) {
        res.status(400).json({ error: error?.message || '缺少文件' });
        return;
      }
      const file = req.file;
      let saved = false;
      try {
        await init();
        const decoded = Buffer.from(file.originalname, 'latin1').toString('utf8');
        const name = (decoded.includes('�') ? file.originalname : decoded).slice(0, 220);
        const digest = await hashFile([file.path]);
        const existing = await pool.query(
          'SELECT ' + columns + ' FROM geocsv_workspace_assets WHERE digest=$1 AND owner_id=$2',
          [digest, res.locals.owner],
        );
        if (existing.rows.length) {
          res.json({ ...asset(existing.rows[0]), duplicate: true });
          return;
        }
        const meta = await inspect(file.path, path.extname(file.path), file.size);
        const result = await pool.query(
          `INSERT INTO geocsv_workspace_assets (id,name,version,digest,filename,bytes,metadata,owner_id)
 SELECT $1,$2,coalesce(max(version),0)+1,$3,$4,$5,$6,$7 FROM geocsv_workspace_assets WHERE name=$2 AND owner_id=$7 RETURNING ` +
            columns,
          [randomUUID(), name, digest, file.filename, file.size, meta, res.locals.owner],
        );
        saved = true;
        res.status(201).json(asset(result.rows[0]));
      } catch (e) {
        const msg = e instanceof Error ? e.message : '';
        res.status(400).json({
          error: /^[\u4e00-\u9fff]|^CSV/.test(msg) ? msg : '导入失败，请检查文件格式、投影和 UTF-8 编码',
        });
      } finally {
        if (!saved) await fs.unlink(file.path).catch(() => {});
      }
    }),
  );
  return app;
}

export function joinIndicators(
  features: GeoJSON.Feature[],
  attrs: Record<string, string>[],
  mapping: Record<string, string>,
  names: { code: string; name: string; county?: string },
) {
  const table = new Map<string, Record<string, string>>();
  for (const item of attrs) {
    const key = label(item[mapping.key]);
    if (!key || table.has(key)) throw Error('指标表编码为空或重复 · ' + key);
    table.set(key, item);
  }
  const result = features.map((f) => {
    const props = f.properties || {},
      code = label(props[names.code]),
      name = label(props[names.name]),
      county = label(props[names.county || '']) || '研究区';
    const record = table.get(code);
    if (!name || !code || !record) throw Error('缺少名称、编码重复或未匹配 · ' + code);
    table.delete(code);
    const values = Object.fromEntries(
      keys.map((k) => {
        const raw = label(record[mapping[k]]),
          v = Number(raw);
        if (
          !raw ||
          !Number.isFinite(v) ||
          (k !== 'shareChange' && v < 0) ||
          (k === 'base' && v > 100) ||
          (k === 'shareChange' && Math.abs(v) > 100)
        )
          throw Error(code + ' 的 ' + mapping[k] + ' 缺失或超出有效范围');
        return [k, v];
      }),
    );
    return {
      ...values,
      code,
      name,
      county,
      area: area(f) / 1e6,
      geometry: f.geometry,
      anchor: pointOnFeature(f).geometry.coordinates.slice(0, 2),
    };
  });
  if (table.size) throw Error('指标表有 ' + table.size + ' 条多余编码，请确保与边界一一对应');
  return result;
}

async function resolver(pool: Pool, owner: string, digests?: Record<string, string>) {
  const assets = await catalog(pool, owner);
  const refs: Pick<Asset, 'name' | 'id' | 'digest' | 'version' | 'year'>[] = [];
  const resolve = async (id: string, kind: Kind) => {
    const a = assets.find((x) => x.id === id && x.kind === kind);
    if (!a) throw Error('角色缺失或数据类型不匹配 · ' + kind);
    if (refs.some((x) => x.id === a.id)) throw Error('不允许重复使用同一份输入');
    if (digests && digests[id] !== a.digest) throw Error('数据版本已变更，请刷新后重新确认');
    refs.push({ id: a.id, name: a.name, digest: a.digest, version: a.version, year: a.year });
    if (a.builtin) return { a, file: '' };
    const row = await pool.query('SELECT filename FROM geocsv_workspace_assets WHERE id=$1 AND owner_id=$2', [
      a.id,
      owner,
    ]);
    if (!row.rowCount) throw Error('数据已不可用，请刷新后重新确认');
    const file = path.join(directory, row.rows[0].filename);
    if ((await hashFile([file])) !== a.digest) throw Error('文件发生变化，请重新导入');
    return { a, file };
  };
  const check = (a: Asset, f: unknown) => {
    if (typeof f !== 'string' || !a.fields.includes(f)) throw Error('请绑定有效字段 · ' + a.name);
    return f;
  };

  return { resolve, check, refs };
}
async function boundaryFeatures(file: string): Promise<GeoJSON.Feature[]> {
  const features = file
    ? JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, '')).features
    : JSON.parse(gunzipSync(await fs.readFile(path.join(root(), 'seed/regions.json.gz'))).toString())
        .filter((u: any) => u.level === 'town')
        .map((u: any) => ({
          type: 'Feature',
          geometry: u.geom,
          properties: { code: u.code, name: u.name, county: u.county },
        }));

  return features;
}
export function matchReport(boundary: string[], table: string[]) {
  const tally = (codes: string[]) => {
    const counts = new Map<string, number>();
    for (const key of codes) counts.set(key, (counts.get(key) || 0) + 1);
    return counts;
  };
  const left = tally(boundary),
    right = tally(table);
  const missing = [...left.keys()].filter((key) => key && !right.has(key));
  const extra = [...right.keys()].filter((key) => key && !left.has(key));
  const repeated = [...new Set([...left, ...right].filter(([key, n]) => key && n > 1).map(([key]) => key))];
  const blank = (left.get('') || 0) + (right.get('') || 0);
  const matched = boundary.filter((key) => key && left.get(key) === 1 && right.get(key) === 1).length;
  const sample = (items: string[]) => ({
    count: items.length,
    examples: items.slice(0, 3).map((k) => k.slice(0, 36)),
  });
  return {
    matched,
    total: boundary.length,
    records: table.length,
    blank,
    missing: sample(missing),
    extra: sample(extra),
    repeated: sample(repeated),
    ok: matched > 0 && matched === boundary.length && matched === table.length,
  };
}
export async function bind(pool: Pool, b: any, owner: string) {
  if (!b || !['compute', 'join'].includes(b.mode) || !label(b.title) || label(b.title).length > 64)
    throw Error('请提供分析模式和研究区名称');
  if (
    !Array.isArray(b.years) ||
    b.years.length !== 3 ||
    !b.years.every(
      (y: number, i: number) => Number.isInteger(y) && y >= 1800 && y <= 2200 && (!i || y > b.years[i - 1]),
    )
  )
    throw Error('请按时间先后填写三个年份');
  const { resolve, check, refs } = await resolver(pool, owner, b.digests);
  const boundary = await resolve(b.boundary, 'boundary');
  const names = boundary.file
    ? {
        code: check(boundary.a, b.code),
        name: check(boundary.a, b.name),
        county: b.county ? check(boundary.a, b.county) : undefined,
      }
    : { code: 'code', name: 'name', county: 'county' };

  const base = { mode: b.mode, title: label(b.title), boundary: b.boundary, ...names, years: b.years, refs };
  if (b.mode === 'join') {
    const table = await resolve(b.table, 'table');
    const features = await boundaryFeatures(boundary.file);
    const attrs = csv(await fs.readFile(table.file, 'utf8')).rows;
    if (b.generic === true) {
      const key = check(table.a, b.mapping?.key);
      const columns = table.a.fields.filter((f) => f !== key);
      if (!columns.length || columns.length > 256 || columns.some((f) => f.length > 200))
        throw Error('请提供 1 至 256 个名称不超过 200 字的字段');
      const fields = schemaForColumns(columns, attrs);
      if (fields.length < 2 || !fields.some((f) => f.type === 'number'))
        throw Error('透视至少需要两个属性列，其中一个为数值。');
      const lookup = new Map<string, Record<string, string>>();
      for (const r of attrs) {
        const code = label(r[key]);
        if (!code || lookup.has(code)) throw Error('编码为空或重复');
        lookup.set(code, r);
      }
      const rows = features.map((f) => {
        const props = f.properties || {},
          code = label(props[names.code]),
          name = label(props[names.name]),
          record = lookup.get(code);
        if (!code || !name || !record) throw Error('未匹配的边界 · ' + code);
        lookup.delete(code);
        return {
          base: null,
          edge: null,
          road: null,
          junction: null,
          distance: null,
          shareChange: null,
          ...Object.fromEntries(
            fields.map((field, i) => [field.key, fieldValue(record[columns[i]], field.type)]),
          ),
          code,
          name,
          county: label(props[names.county || '']) || '研究区',
          area: area(f) / 1e6,
          geometry: f.geometry,
          anchor: pointOnFeature(f).geometry.coordinates.slice(0, 2),
        };
      });
      if (lookup.size) throw Error('指标表存在未匹配编码');
      return {
        binding: { ...base, table: b.table, mapping: { key }, generic: true, fields },
        rows,
        expected: rows.length,
      };
    }
    const mapping = Object.fromEntries(['key', ...keys].map((k) => [k, check(table.a, b.mapping?.[k])]));
    if (new Set(Object.values(mapping)).size !== 7) throw Error('编码和六个指标须分别绑定不同字段');
    const rows = joinIndicators(features, attrs, mapping, names);
    return { binding: { ...base, table: b.table, mapping }, rows, expected: rows.length };
  }
  if (!Array.isArray(b.rasters) || b.rasters.length !== 3) throw Error('请绑定三期土地覆被');
  const files: Awaited<ReturnType<typeof resolve>>[] = [];
  for (const id of b.rasters) {
    const r = await resolve(id, 'raster');
    if (r.a.year && r.a.year !== b.years[files.length])
      throw Error(
        ['基期', '中期', '末期'][files.length] +
          '填写了 ' +
          b.years[files.length] +
          '，所选覆被数据年份为 ' +
          r.a.year +
          '，请更换数据或修正年份',
      );
    files.push(r);
  }
  // Resolve the actual selected year, including mixed sets of built-in and uploaded grids.
  for (const r of files)
    if (r.a.builtin) r.file = path.resolve(root(), '.raster', '50S_' + r.a.year + '.tif');
  const missing = files.filter((r) => !r.a.grid);
  if (missing.length) {
    try {
      const { stdout } = await promisify(execFile)(
        process.env.MORPH_PYTHON || 'python',
        [
          '-B',
          path.resolve('../python_engine/research_morphology.py'),
          '--inspect-grids',
          ...missing.map((r) => r.file),
        ],
        { timeout: 30000, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } },
      );
      const headers = JSON.parse(stdout);
      missing.forEach((r, i) => {
        r.a = { ...r.a, ...headers[i] };
      });
    } catch {
      throw Error('无法读取三期 GeoTIFF 的网格信息，请检查文件、投影和本机 Python 环境。');
    }
  }
  if (boundary.a.builtin) {
    const features = await boundaryFeatures('');
    boundary.a = {
      ...boundary.a,
      count: features.length,
      bounds: bbox({ type: 'FeatureCollection', features }, { recompute: true }),
    };
  }
  if (files.some(({ a }) => a.crs !== files[0].a.crs || a.resolution !== files[0].a.resolution))
    throw Error('三期覆被的坐标系和分辨率须相同');
  for (const { a } of files) {
    if (a.metricGrid === false || (a.bands != null && a.bands !== 1))
      throw Error(a.name + ' 需要单波段、无旋转、以米为单位的正方形投影网格，请重投影并按最近邻对齐。');
    const first = files[0].a;
    if (
      a.grid &&
      first.grid &&
      (a.width !== first.width ||
        a.height !== first.height ||
        JSON.stringify(a.grid) !== JSON.stringify(first.grid))
    )
      throw Error('三期栅格须使用相同范围和原点，请用最近邻重采样对齐分类网格。');
  }
  const roads = await resolve(b.roads, 'roads');
  const bounds = boundary.a.bounds;
  if (
    bounds &&
    [...files.map((r) => r.a), roads.a].some(
      (a) =>
        a.bounds &&
        (a.bounds[0] > bounds[2] ||
          a.bounds[2] < bounds[0] ||
          a.bounds[1] > bounds[3] ||
          a.bounds[3] < bounds[1]),
    )
  )
    throw Error('边界与路网或覆被范围不相交，请核对经纬度顺序和覆盖范围，换用同一研究区的数据。');
  const major = roads.file ? check(roads.a, b.major) : undefined;
  if (
    !Number.isInteger(b.built) ||
    !Array.isArray(b.excluded) ||
    !b.excluded.every(Number.isInteger) ||
    b.excluded.includes(b.built)
  )
    throw Error('请核对建成类别和排除类别');
  if (
    files.some((r) => r.a.builtin) &&
    (b.built !== 7 || [...new Set<number>(b.excluded)].sort().join(',') !== '0,10')
  )
    throw Error('内置覆被按类别 7 识别建成区，剔除 0 与 10');
  const binding = {
    ...base,
    roads: b.roads,
    major,
    rasters: b.rasters,
    built: b.built,
    excluded: b.excluded,
  };
  const worker = {
    boundary: boundary.file ? { path: boundary.file, ...names } : undefined,
    roads: roads.file ? { path: roads.file, major } : undefined,
    rasters: files.map((x) => x.file),
    built: b.built,
    excluded: b.excluded,
  };
  const sources = [boundary, ...files, roads].map(({ a }) => ({
    id: a.id,
    name: a.name,
    version: a.version,
    builtin: !!a.builtin,
    sourceFiles: a.sourceFiles,
    year: a.year,
    bytes: a.bytes,
    bounds: a.bounds,
    crs: a.crs,
    resolution: a.resolution,
    count: a.count,
    width: a.width,
    height: a.height,
  }));
  return { binding, worker, expected: boundary.a.count!, sources };
}
