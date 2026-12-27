import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { installSpatialTools, subsetPlan } from './spatialTools';
import { pointInAreaPredicate } from '../spatialPivot/plan';
import { Router, type Request, type Response } from 'express';
import type { Pool, PoolClient } from 'pg';
import multer from 'multer';
import Papa from 'papaparse';
import { randomUUID } from 'node:crypto';
import { researchLocalAccess } from './access';
import { projects } from './projects';
import { createGuideRouter } from './guide';
import { weifang } from './weifang';
import { schemaForColumns } from './fieldSchema';

type Row = Record<string, unknown>;
type Feature = { properties: Row; geometry: { type: string; coordinates: unknown[] } };
type Config = {
  title: string;
  boundary: { code: string; name?: string };
  point: { id?: string; category?: string; categoryFilter?: string; x?: string; y?: string };
  population?: { code: string; value: string };
  includeBoundary: boolean;
  per: number;
  toolId?: string;
};
type Source = { boundaries: Feature[]; points: Feature[]; population: Row[]; csv: boolean };
type Mode = 'count' | 'rate';
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 40 * 1024 * 1024, files: 3, fields: 1, fieldSize: 8192 },
});
const schema = `
CREATE TABLE IF NOT EXISTS geocsv_region_sources(id uuid PRIMARY KEY,source jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS geocsv_region_runs(run_id uuid PRIMARY KEY REFERENCES geocsv_research_runs(id) ON DELETE CASCADE,
 source_id uuid NOT NULL REFERENCES geocsv_region_sources(id));
CREATE TABLE IF NOT EXISTS geocsv_region_records(run_id uuid NOT NULL REFERENCES geocsv_research_runs(id) ON DELETE CASCADE,seq bigint NOT NULL,point_id text,unit_code text,category text,x double precision,y double precision,status text NOT NULL,properties jsonb NOT NULL,PRIMARY KEY(run_id,seq));
CREATE INDEX IF NOT EXISTS geocsv_region_records_lookup ON geocsv_region_records(run_id,unit_code,status);
CREATE TABLE IF NOT EXISTS geocsv_region_tools(id uuid PRIMARY KEY,name text NOT NULL,version integer NOT NULL,definition jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(name,version)); ALTER TABLE geocsv_region_tools ADD COLUMN IF NOT EXISTS owner_id uuid;`;
function csv(buf: Buffer) {
  const parsed = Papa.parse<Record<string, string>>(buf.toString('utf8'), {
    header: true,
    skipEmptyLines: 'greedy',
  });
  if (parsed.errors.length || !parsed.data.length || Object.keys(parsed.meta.renamedHeaders ?? {}).length)
    throw Error('请检查 CSV 表头、行列数与编码（UTF-8）');
  return parsed.data;
}
function geo(buf: Buffer, point = false): Feature[] {
  const data = JSON.parse(buf.toString('utf8'));
  const features = data.type === 'FeatureCollection' ? data.features : [data];
  if (
    !Array.isArray(features) ||
    !features.length ||
    (data.crs && !/(4326|CRS84)$/i.test(data.crs.properties?.name))
  )
    throw Error('需使用 WGS84 经纬度 GeoJSON');
  for (const f of features) {
    if (
      f?.type !== 'Feature' ||
      !(point ? ['Point'] : ['Polygon', 'MultiPolygon']).includes(f.geometry?.type)
    )
      throw Error(point ? '点位需要 Point 几何' : '边界需要 Polygon 或 MultiPolygon 面');
    f.properties ??= {};
  }
  return features;
}
function text(v: unknown) {
  return typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '';
}
function field(row: Row, k?: string) {
  return k && Object.prototype.hasOwnProperty.call(row, k) ? text(row[k]) : '';
}
function config(raw: any, source: Source): Config {
  const pick = (rows: Row[], k: unknown, required: boolean, label: string) => {
    const name = text(k);
    if ((required || name) && (!name || !rows.some((row) => Object.prototype.hasOwnProperty.call(row, name))))
      throw Error('请检查' + label + '字段');
    return name;
  };
  const b = source.boundaries.map((f) => f.properties),
    p = source.points.map((f) => f.properties),
    v = raw?.point;
  const per = Number(raw?.per ?? 10000);
  if (!Number.isInteger(per) || per < 1 || per > 100000000) throw Error('倍率需为 1 至 1 亿的整数');
  const c: Config = {
    title: text(raw?.title).slice(0, 80) || '区域点位统计',
    includeBoundary: raw?.includeBoundary === true,
    per,
    boundary: {
      code: pick(b, raw?.boundary?.code, true, '区域编码'),
      name: pick(b, raw?.boundary?.name, false, '区域名称'),
    },
    point: {
      id: pick(p, v?.id, false, '点位编号'),
      category: pick(p, v?.category, false, '类别'),
      categoryFilter: text(v?.categoryFilter),
      x: pick(p, v?.x, source.csv, '经度'),
      y: pick(p, v?.y, source.csv, '纬度'),
    },
    toolId: text(raw?.toolId) || undefined,
  };
  if (source.csv && c.point.x === c.point.y) throw Error('经纬度不能选择同一列');
  if (
    c.point.categoryFilter &&
    (!c.point.category || !p.some((row) => field(row, c.point.category) === c.point.categoryFilter))
  )
    throw Error('找不到指定的类别');
  if (source.population.length && raw.population?.code === raw.population?.value)
    throw Error('人口和编码需要不同的列');
  if (source.population.length)
    c.population = {
      code: pick(source.population, raw.population?.code, true, '人口表编码'),
      value: pick(source.population, raw.population?.value, true, '人口数'),
    };
  return c;
}
export function regionPlan(c: Config, mode: Mode) {
  const rate = mode === 'rate';
  return {
    mode,
    inputs: rate ? ['areas', 'points', 'population'] : ['areas', 'points'],
    parameters: { includeBoundary: c.includeBoundary, per: c.per, deduplicate: !!c.point.id },
    steps: [
      { id: 'matched', op: 'spatialJoin', inputs: { areas: 'areas', events: 'points' } },
      { id: 'count', op: 'countByArea', inputs: { pairs: 'matched', areas: 'areas' } },
      ...(rate
        ? [
            { id: 'joined', op: 'joinByKey', inputs: { counts: 'count', denominator: 'population' } },
            { id: 'rate', op: 'normalize', inputs: { rows: 'joined' } },
          ]
        : []),
    ],
    outputs: rate ? ['count', 'rate'] : ['count'],
  };
}
async function compute(db: PoolClient, id: string, source: Source, c: Config, owner: string) {
  const mode = c.population ? 'rate' : 'count';
  const plan = regionPlan(c, mode);
  if (c.toolId) {
    const t = (
      await db.query('SELECT definition FROM geocsv_region_tools WHERE id=$1 AND owner_id=$2', [
        c.toolId,
        owner,
      ])
    ).rows[0]?.definition;
    if (!t || t.mode !== mode || t.parameters.deduplicate !== !!c.point.id)
      throw Error('请按工具要求绑定输入和去重编号');
    plan.steps = t.steps;
  }
  const populations = new Map<string, number | null>();
  for (const row of source.population) {
    const code = field(row, c.population?.code),
      v = field(row, c.population?.value);
    if (!code || populations.has(code)) throw Error('人口表编码缺失或重复 · ' + code);
    if (v && (!Number.isFinite(Number(v)) || Number(v) < 0)) throw Error('人口必须是非负数 · ' + code);
    populations.set(code, v ? Number(v) : null);
  }
  const codes = new Set<string>();
  const boundaries = source.boundaries.map((f) => {
    const code = field(f.properties, c.boundary.code);
    if (!code || codes.has(code)) throw Error('区域编码缺失或重复 · ' + code);
    codes.add(code);
    return { code, name: field(f.properties, c.boundary.name) || code, geometry: f.geometry };
  });
  const points = source.points.map((f, i) => {
    const p = f.properties,
      [x, y] = source.csv ? [field(p, c.point.x), field(p, c.point.y)] : f.geometry.coordinates;
    const pid = c.point.id ? field(p, c.point.id) : String(i + 1);
    if (!pid) throw Error('点位编号为空 · 第 ' + (i + 1) + ' 行');
    if (!text(x) || !text(y) || !(Math.abs(Number(x)) <= 180 && Math.abs(Number(y)) <= 90))
      throw Error('第 ' + (i + 1) + ' 个点坐标无效，请使用经纬度');
    return { seq: i + 1, pid, x: Number(x), y: Number(y), category: field(p, c.point.category), props: p };
  });
  await db.query(
    `CREATE TEMP TABLE region_shapes ON COMMIT DROP AS
 SELECT a.code,a.name,ST_Multi(ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON(a.geometry),4326))) AS geom
 FROM jsonb_to_recordset($1) a(code text,name text,geometry jsonb)`,
    [JSON.stringify(boundaries)],
  );
  const invalid = await db.query(
    `SELECT code FROM region_shapes WHERE ST_IsEmpty(geom) OR NOT ST_IsValid(geom) OR NOT ST_CoveredBy(geom,ST_MakeEnvelope(-180,-90,180,90,4326)) LIMIT 1`,
  );
  if (invalid.rowCount) throw Error('区域几何或坐标无效 · ' + invalid.rows[0].code);
  await db.query('CREATE INDEX ON region_shapes USING gist(geom); ANALYZE region_shapes');
  // Compile the named dependencies to local operators. A source can be reused across immutable runs.
  const results = new Map<string, any>([
    ['areas', boundaries],
    ['points', points],
    ['population', populations],
  ]);
  for (const step of plan.steps) {
    const input = (key: string) =>
      results.get((step.inputs as Record<string, string | undefined>)[key] ?? '');
    if (!Object.values(step.inputs).every((key) => results.has(key))) throw Error('工具缺少上游输入');
    switch (step.op) {
      case 'spatialJoin': {
        await db.query(
          `WITH src AS (
 SELECT *, ST_SetSRID(ST_Point(x,y),4326) AS g FROM jsonb_to_recordset($1) AS p(seq int,pid text,x float8,y float8,category text,props jsonb)
 ), ranked AS (
 SELECT *,row_number() OVER(PARTITION BY pid ORDER BY seq) AS rn,
 (min(x) OVER w<>max(x) OVER w OR min(y) OVER w<>max(y) OVER w OR min(category) OVER w<>max(category) OVER w) AS conflict
 FROM src WINDOW w AS (PARTITION BY pid)
 ), located AS (
 SELECT r.*,hits.code,hits.n,hits.covered FROM ranked r CROSS JOIN LATERAL
 (SELECT min(code) FILTER (WHERE accepted) AS code,count(*) FILTER (WHERE accepted) AS n,count(*) AS covered FROM
  (SELECT b.code,${pointInAreaPredicate(c.includeBoundary)}(b.geom,r.g) AS accepted FROM region_shapes b WHERE ST_Covers(b.geom,r.g)) candidates) hits
 )
 INSERT INTO geocsv_region_records
 SELECT $2,seq,pid,CASE WHEN n=1 THEN code END,category,x,y,
 CASE WHEN $3<>'' AND category<>$3 THEN 'filtered' WHEN conflict THEN 'conflict' WHEN rn>1 THEN 'duplicate'
 WHEN n=0 AND covered>0 THEN 'boundary' WHEN n=0 THEN 'outside' WHEN n>1 THEN 'ambiguous' ELSE 'matched' END,props FROM located`,
          [JSON.stringify(input('events')), id, c.point.categoryFilter],
        );
        results.set(step.id, id);
        break;
      }
      case 'countByArea': {
        const counts = await db.query(
          `SELECT b.code,b.name,ST_Area(b.geom::geography)/1e6 area,
 ARRAY[ST_X(ST_PointOnSurface(b.geom)),ST_Y(ST_PointOnSurface(b.geom))] anchor,COALESCE(t.n,0)::int AS count
 FROM region_shapes b LEFT JOIN (SELECT unit_code,count(*) n FROM geocsv_region_records WHERE run_id=$1 AND status='matched' GROUP BY unit_code)t ON b.code=t.unit_code ORDER BY b.code`,
          [input('pairs')],
        );
        results.set(step.id, counts.rows);
        break;
      }
      case 'joinByKey':
        results.set(
          step.id,
          input('counts').map((row: Row) => ({
            ...row,
            population: input('denominator').get(row.code) ?? null,
          })),
        );
        break;
      case 'normalize':
        results.set(
          step.id,
          input('rows').map((row: any) => ({
            ...row,
            rate: row.population > 0 ? (row.count / row.population) * c.per : null,
          })),
        );
        break;
      default:
        throw Error('不支持的计算步骤');
    }
  }
  const rows = results.get(mode) as Array<{
    code: string;
    name: string;
    count: number;
    population: number | null;
    rate: number | null;
    area: number;
    anchor: number[];
  }>;
  const categories = Array.from(new Set(points.map((p) => p.category).filter(Boolean))).sort();
  const separate = categories.length <= 12 && !c.point.categoryFilter ? categories : [];
  const groupCounts = new Map<string, Map<string, number>>();
  if (separate.length) {
    const groups = await db.query(
      "SELECT unit_code,category,count(*)::int AS n FROM geocsv_region_records WHERE run_id=$1 AND status='matched' GROUP BY unit_code,category",
      [id],
    );
    for (const row of groups.rows) {
      if (!groupCounts.has(row.unit_code)) groupCounts.set(row.unit_code, new Map());
      groupCounts.get(row.unit_code)!.set(row.category, row.n);
    }
  }
  const names = [
    '点位数',
    ...(c.population ? ['人口', c.per === 10000 ? '每万人点位数' : '每 ' + c.per + ' 人点位数'] : []),
    '区域面积',
    '区域名称',
    '每百平方公里点位数',
    ...separate.map((k) => '点位 · ' + k),
  ];
  if (names.some((n) => n.length > 200)) throw Error('类别字段过长，请选择简短的分类字段');
  const fields = schemaForColumns(names, [
    Object.fromEntries(names.map((n) => [n, n === '区域名称' ? '名称' : '1'])),
  ]).map((f) => ({
    ...f,
    unit:
      f.label === '区域面积'
        ? 'km²'
        : f.label === '每百平方公里点位数'
          ? '个/100 km²'
          : f.label === '人口'
            ? '人'
            : f.label === '区域名称'
              ? ''
              : '个',
  }));
  const metrics = rows.map((r) => {
    const values = [
      r.count,
      ...(c.population ? [r.population, r.rate] : []),
      r.area,
      r.name,
      r.area > 0 ? (100 * r.count) / r.area : null,
      ...separate.map((k) => groupCounts.get(r.code)?.get(k) ?? 0),
    ];
    return {
      code: r.code,
      name: r.name,
      county: '',
      area: r.area,
      anchor: r.anchor,
      ...Object.fromEntries(fields.map((f, i) => [f.key, values[i]])),
    };
  });
  await db.query(
    `INSERT INTO geocsv_research_units(run_id,unit_code,metrics,geom)
 SELECT $1,code,item,geom FROM region_shapes JOIN jsonb_array_elements($2::jsonb) AS item ON code=item->>'code'`,
    [id, JSON.stringify(metrics)],
  );
  const statuses = await db.query(
    'SELECT status,count(*)::int AS n FROM geocsv_region_records WHERE run_id=$1 GROUP BY status',
    [id],
  );
  const summary = {
    total: points.length,
    units: rows.length,
    missingPopulation: c.population ? rows.filter((r) => !(Number(r.population) > 0)).length : 0,
    unusedPopulation: [...populations.keys()].filter((k) => !codes.has(k)).length,
    ...Object.fromEntries(statuses.rows.map((s) => [s.status, s.n])),
  };
  const binding = {
    title: c.title,
    mode: 'region',
    generic: true,
    fields,
    summary,
    config: c,
    plan,
    categories: categories.slice(0, 200),
    categoryCount: categories.length,
  };
  await db.query(
    "UPDATE geocsv_research_runs SET binding=$2,status='succeeded',progress=100,completed_at=now() WHERE id=$1",
    [id, binding],
  );
  return { runId: id, binding };
}
export function createRegionsRouter(pool: Pool, init: () => Promise<unknown>) {
  const r = Router();
  let ready: Promise<unknown> | undefined;
  const root = '/research/regions';
  r.use(root, researchLocalAccess, async (_req, _res, next) => {
    try {
      await init();
      await (ready ??= pool.query(schema).catch((e) => {
        ready = undefined;
        throw e;
      }));
      next();
    } catch (e) {
      next(e);
    }
  });
  r.use(root + '/projects', projects(pool));
  r.use(root + '/guide', createGuideRouter(pool));
  r.post(root + '/weifang', weifang(pool));
  const guard =
    (fn: (req: Request, res: Response) => Promise<void>) => async (req: Request, res: Response) => {
      try {
        await fn(req, res);
      } catch (e) {
        res.status(400).json({ error: e instanceof Error ? e.message : '区域分析失败' });
      }
    };
  const run = guard(async (req, res) => {
    const db = await pool.connect();
    try {
      const id = randomUUID();
      let source: Source, sourceId: string, c: Config;
      await db.query('BEGIN');
      const isChicago = req.path === root + '/chicago';
      let sample = '';
      if (isChicago) {
        sample = 'chicago-311-202401';
        await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [sample]);
        const known = await db.query(
          "SELECT id FROM geocsv_research_runs WHERE binding->>'sample'=$1 AND status='succeeded' AND owner_id=$2 ORDER BY created_at LIMIT 1",
          [sample, res.locals.owner],
        );
        if (known.rowCount) {
          await db.query('COMMIT');
          res.json({ runId: known.rows[0].id });
          return;
        }
        const dir = path.resolve(process.env.CHICAGO_311_DIR || '../../00-integration/.tmp/chicago311');
        const read = async (file: string) =>
          readFile(path.join(dir, file)).catch(() => {
            throw Error('芝加哥 311 原始数据未安装，请配置 CHICAGO_311_DIR');
          });
        source = {
          boundaries: geo(await read('Chicago-community-areas.geojson')),
          points: geo(await read('Chicago-311-2024-01.geojson'), true),
          csv: false,
          population: [],
        };
        if (source.boundaries.length !== 77 || source.points.length !== 89807)
          throw Error('芝加哥数据包数量不符');
        c = config(
          {
            title: '芝加哥 · 311 服务请求',
            boundary: { code: 'community_id', name: 'community' },
            point: { category: 'category' },
          },
          source,
        );
        sourceId = randomUUID();
        await db.query('INSERT INTO geocsv_region_sources VALUES ($1,$2)', [sourceId, source]);
      } else if (req.params.id) {
        const prev = (
          await db.query(
            `SELECT s.id,s.source,r.binding FROM geocsv_region_sources s JOIN geocsv_region_runs rr ON s.id=rr.source_id JOIN geocsv_research_runs r ON rr.run_id=r.id WHERE r.id=$1`,
            [req.params.id],
          )
        ).rows[0];
        if (!prev) throw Error('原始输入不存在');
        source = prev.source;
        if (prev.binding.sample) sample = 'chicago-311-filtered';
        sourceId = prev.id;
        c = config({ ...prev.binding.config, ...req.body.config }, source);
      } else {
        const f = req.files as Record<string, Express.Multer.File[]>;
        if (!f?.boundaries?.[0] || !f.points?.[0]) throw Error('需要区域边界和点位文件');
        const pt = f.points[0],
          isCsv = pt.originalname.toLowerCase().endsWith('.csv');
        source = {
          boundaries: geo(f.boundaries[0].buffer),
          csv: isCsv,
          points: isCsv
            ? csv(pt.buffer).map((properties) => ({
                properties,
                geometry: { type: 'Point', coordinates: [] },
              }))
            : geo(pt.buffer, true),
          population: f.population?.[0] ? csv(f.population[0].buffer) : [],
        };
        c = config(JSON.parse(req.body.config), source);
        sourceId = randomUUID();
        await db.query('INSERT INTO geocsv_region_sources VALUES ($1,$2)', [sourceId, source]);
      }
      await db.query("INSERT INTO geocsv_research_runs(id,status,owner_id) VALUES($1,'running',$2)", [
        id,
        res.locals.owner,
      ]);
      await db.query('INSERT INTO geocsv_region_runs VALUES($1,$2)', [id, sourceId]);
      const result = await compute(db, id, source, c, res.locals.owner);
      if (sample)
        await db.query(
          "UPDATE geocsv_research_runs SET binding=binding||jsonb_build_object('sample',$2::text) WHERE id=$1",
          [id, sample],
        );
      await db.query('COMMIT');
      res.status(201).json(result);
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    } finally {
      db.release();
    }
  });
  r.post(
    root,
    upload.fields([
      { name: 'boundaries', maxCount: 1 },
      { name: 'points', maxCount: 1 },
      { name: 'population', maxCount: 1 },
    ]),
    run,
  );
  r.post(root + '/:id/recompute', run);
  r.post(root + '/chicago', run);
  installSpatialTools(r, root, pool);
  r.get(
    root,
    guard(async (_req, res) => {
      res.json(
        (
          await pool.query(
            `SELECT id,coalesce(binding->>'title','潍坊市 · 城市形态') AS title,coalesce(binding->>'mode','compute') AS mode, (SELECT count(*)::int FROM geocsv_research_units WHERE run_id=r.id) AS n, binding->'project'->>'root' AS root, is_public as public, created_at FROM geocsv_research_runs r WHERE status='succeeded' AND owner_id=$1 ORDER BY coalesce(assigned_at,created_at) DESC,created_at DESC`,
            [res.locals.owner],
          )
        ).rows,
      );
    }),
  );
  r.get(
    root + '/:id/points',
    guard(async (req, res) => {
      const pts = await pool.query(
        "SELECT x,y,unit_code FROM geocsv_region_records WHERE run_id=$1 AND status='matched' ORDER BY seq LIMIT 100000",
        [req.params.id],
      );
      res.json(pts.rows);
    }),
  );
  r.get(
    root + '/:id/records',
    guard(async (req, res) => {
      const q = req.query,
        offset = Math.max(0, Math.trunc(Number(q.offset) || 0)),
        limit = Math.min(200, Math.max(1, Math.trunc(Number(q.limit) || 40)));
      const args = [req.params.id, text(q.code), text(q.status), text(q.category)];
      const where = `WHERE run_id=$1 AND ($2='' OR unit_code=$2) AND ($3='' OR status=$3 OR ($3='issues' AND status NOT IN('filtered','matched'))) AND ($4='' OR category=$4)`;
      const total = (await pool.query('SELECT count(*)::int AS n FROM geocsv_region_records ' + where, args))
        .rows[0].n;
      const items = (
        await pool.query(
          'SELECT seq, point_id AS "pointId",unit_code AS "unitCode",category,x,y,status AS "matchStatus",properties FROM geocsv_region_records ' +
            where +
            ' ORDER BY seq OFFSET $5 LIMIT $6',
          [...args, offset, limit],
        )
      ).rows;
      res.json({ total, items });
    }),
  );
  r.get(
    root + '/tools',
    guard(async (_req, res) => {
      res.json(
        (
          await pool.query(
            'SELECT id,name,version,definition,created_at FROM geocsv_region_tools WHERE owner_id=$1 ORDER BY created_at DESC',
            [res.locals.owner],
          )
        ).rows,
      );
    }),
  );
  r.post(
    root + '/tools',
    guard(async (req, res) => {
      const { runId, mode } = req.body,
        name = text(req.body.name);
      const c = (
        await pool.query(
          `SELECT binding FROM geocsv_research_runs WHERE id=$1 AND owner_id=$2 AND binding->>'mode' IN ('region','spatial')`,
          [runId, res.locals.owner],
        )
      ).rows[0]?.binding;
      const spatial = c?.mode === 'spatial';
      if (
        !name ||
        name.length > 60 ||
        !c ||
        (!spatial && (!['count', 'rate'].includes(mode) || (mode === 'rate' && !c.config.population)))
      )
        throw Error('请检查工具名称与输入');
      const db = await pool.connect();
      try {
        await db.query('BEGIN');
        await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['tool:' + name]);
        const result = await db.query(
          'INSERT INTO geocsv_region_tools(id,name,version,definition,owner_id) SELECT $1,$2,coalesce(max(version),0)+1,$3,$4 FROM geocsv_region_tools WHERE name=$2 RETURNING *',
          [
            randomUUID(),
            name,
            spatial ? subsetPlan(c.plan, req.body.steps) : regionPlan(c.config, mode),
            res.locals.owner,
          ],
        );
        await db.query('COMMIT');
        res.status(201).json(result.rows[0]);
      } catch (e) {
        await db.query('ROLLBACK');
        throw e;
      } finally {
        db.release();
      }
    }),
  );
  return r;
}
