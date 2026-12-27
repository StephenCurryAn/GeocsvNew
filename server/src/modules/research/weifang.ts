import type { Pool, PoolClient } from 'pg';
import type { RequestHandler } from 'express';
import { readFile, stat } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createHash, randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { csv } from './catalog';
import { builtinFields } from './fieldSchema';
import { matchEvents, audit, summarize, saveAudit, auditTable, type Area, type RecordRow } from './events';
import { correlations } from './shared/correlations';
import { groupAxis } from './shared/grouping';

const aliases: Record<string, string> = {
  临朐县辛寨镇: '辛寨街道',
  临朐县冶源镇: '冶源街道',
  临朐县龙岗镇: '山旺镇',
  临朐县沂山镇: '蒋峪镇',
  安丘市凌河镇: '凌河街道',
  昌乐县唐吾镇: '鄌郚镇',
  坊子区太保庄镇: '太保庄街道',
  青州市青州经济开发区管理委员会: '王母宫经济发展区',
};
function normalize(row: RecordRow) {
  let { county, town } = row;
  county = county.trim();
  town = town.trim();
  if (county === '高密市') town = town.replace(/^高密市/, '');
  if (county === '寒亭区' && ['大家洼街道', '央子街道'].includes(town)) county = '潍坊滨海经济技术开发区';
  return { ...row, county, town: aliases[county + town] ?? town };
}
type Unit = Area & { road: number; base: number; townCode?: string };
const labels = { town: '街镇全量', matched: '街镇同源', village: '村居同源' };
type Scale = keyof typeof labels;
export function dualScale(towns: Unit[], villages: Unit[], source: RecordRow[]) {
  const lookup = source.map(normalize),
    levels = [{ column: 'county', field: 'county' }];
  const raw = matchEvents(towns, lookup, {
    event: 'key',
    levels: [...levels, { column: 'town', field: 'name' }],
  });
  const hits = matchEvents(villages, lookup, {
    event: 'key',
    levels: [...levels, { column: 'town', field: 'town' }, { column: 'village', field: 'name' }],
  }).map((h, i) => ({
    ...h,
    parent: raw[i].code,
    place: [source[i].county, source[i].town, source[i].village].join(' / '),
  }));
  const byCode = new Map(villages.map((v) => [v.code, v.townCode]));
  const rolled = hits.filter((h) => h.code).map((h) => ({ ...h, code: byCode.get(h.code!) }));
  if (rolled.some((h) => !h.code || h.code !== h.parent)) throw Error('上级代码与地名归属冲突');
  const report = audit(hits, new Map(towns.map((u) => [u.code, u.road])));
  const results = {
    town: summarize(towns, raw),
    matched: summarize(towns, rolled),
    village: summarize(villages, hits),
  };
  const compare = (Object.keys(labels) as Scale[]).map((k) => {
    const units = k === 'village' ? villages : towns;
    const rows = results[k];
    return {
      scale: k,
      label: labels[k],
      n: units.length,
      active: rows.filter((x) => x.links > 0).length,
      links: rows.reduce((s, x) => s + x.links, 0),
      ...correlations(
        units
          .map((u, i) => ({ x: u.road, y: rows[i].density! }))
          .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y)),
      ),
    };
  });
  const road = groupAxis(
      villages.map((u) => u.road),
      'road',
      3,
    ),
    built = groupAxis(
      villages.map((u) => u.base),
      'base',
      3,
    );
  const selected = villages
    .map((u, i) => ({ ...results.village[i], ...u }))
    .filter((u) => road.idx(u.road) === 3 && built.idx(u.base) === 3);
  const area = selected.reduce((n, u) => n + u.area, 0),
    allArea = villages.reduce((n, u) => n + u.area, 0);
  const links = selected.reduce((n, u) => n + u.links, 0);
  const group = {
    n: selected.length,
    area,
    allArea,
    links,
    distinct: new Set(selected.flatMap((u) => u.keys)).size,
    density: (links * 100) / area,
    areaShare: (area * 100) / allArea,
    linkShare: (links * 100) / compare[2].links,
    road: road.cuts,
    base: built.cuts,
  };
  return { results, report: { ...report, compare, group }, hits };
}

async function reference(db: PoolClient, root: string, scale: string, digest: string, n: number) {
  await db.query('select pg_advisory_xact_lock(hashtext($1))', [digest]);
  if (
    (await db.query('select count(*)::int n from geocsv_reference_pack where digest=$1', [digest])).rows[0]
      .n === n
  )
    return;
  const child = spawn(
    process.env.MORPH_PYTHON || 'python',
    ['-B', path.resolve('../scripts/event_geometry.py'), root, scale],
    { windowsHide: true },
  );
  const done = new Promise<number | null>((resolve) => {
    child.on('error', () => resolve(-1));
    child.on('close', resolve);
  });
  child.stderr.resume();
  let batch: string[] = [],
    total = 0;
  async function insert() {
    if (!batch.length) return;
    await db.query(
      `insert into geocsv_reference_pack select $1,code,ST_Multi(ST_SetSRID(ST_GeomFromWKB(decode(geom,'hex')),4326)),anchor,display
 from json_to_recordset($2::json) as r(code text,geom text,anchor jsonb,display json)`,
      [digest, '[' + batch.join(',') + ']'],
    );
    total += batch.length;
    batch = [];
  }
  try {
    for await (const line of createInterface({ input: child.stdout, crlfDelay: Infinity })) {
      batch.push(line);
      if (batch.length === 100) await insert();
    }
    await insert();
    if ((await done) !== 0 || total !== n)
      throw Error('完整几何读取失败，请核对原始边界与 Python 环境 · 已读取 ' + total);
  } finally {
    if (child.exitCode === null) child.kill();
  }
}
const links = 'extra_0000000000000018',
  density = 'extra_0000000000000019',
  records = 'extra_0000000000000020';
export function weifang(pool: Pool): RequestHandler {
  return async (req, res) => {
    const db = await pool.connect();
    try {
      const { year, scale } = req.body as { year: number; scale: Scale };
      if (
        !Object.prototype.hasOwnProperty.call(labels, scale) ||
        !Number.isInteger(year) ||
        year < 2016 ||
        year > 2026
      )
        throw Error('请选择 2016–2026 年和有效尺度');
      const root = process.env.LANDSCOPE_ROOT;
      if (!root) throw Error('未配置本地 LandScope 数据目录');
      const base = path.join(root, '.raster/pivot');
      const [town, village, projects, ledger] = await Promise.all([
        readFile(path.join(base, 'town-metrics.json')),
        readFile(path.join(base, 'village-metrics.json')),
        readFile(path.join(root, 'seed/projects.json.gz')),
        readFile(path.join(root, '../output/地图学期末/07土地时空观察/reproduce/work/wf.csv')),
      ]);
      const towns: Unit[] = JSON.parse(town.toString()),
        villages: Unit[] = JSON.parse(village.toString());
      if (towns.length !== 122 || villages.length !== 9343) throw Error('参考范围不完整');
      const keys = new Set<string>(
        JSON.parse(gunzipSync(projects).toString())
          .filter(
            (p: { batch: boolean; city: string; year: number }) =>
              p.batch && p.city === '潍坊市' && p.year === year,
          )
          .map((p: { key: string }) => p.key),
      );
      const source = csv(ledger.toString()).rows.filter((u) => Number(u.year) === year && keys.has(u.key));
      if (new Set(source.map((r) => r.key)).size !== keys.size) throw Error('台账与批次目录不一致');
      const { results, report } = dualScale(towns, villages, source);
      const boundary = scale === 'village' ? 'village' : 'town',
        units = scale === 'village' ? villages : towns;
      const hash = createHash('sha256').update(town).update(village).update(ledger).update(projects);
      const refs = await Promise.all([
        stat(
          path.join(root, boundary === 'town' ? 'seed/regions.json.gz' : '.raster/pivot/villages.geojson.gz'),
        ),
        stat(path.join(root, 'seed/pivot/' + boundary + '.geojson.gz')),
      ]);
      const digest = createHash('sha256')
        .update(boundary + refs.map((x) => x.size + '@' + x.mtimeMs).join(':'))
        .digest('hex');
      const study = hash.update(digest + year + scale + '-v1').digest('hex');
      await db.query('BEGIN');
      await db.query('select pg_advisory_xact_lock(hashtext($1))', [study]);
      const existing = await db.query(
        "select id from geocsv_research_runs where binding->>'study'=$1 and not (binding ? 'project') and status='succeeded' and owner_id=$2 limit 1",
        [study, res.locals.owner],
      );
      if (existing.rowCount) {
        await db.query('COMMIT');
        res.json({ runId: existing.rows[0].id, report });
        return;
      }
      await db.query(
        auditTable +
          '; create table if not exists geocsv_reference_pack(digest text,code text,geom geometry(MultiPolygon,4326),anchor jsonb,display json,primary key(digest,code))',
      );
      await reference(db, root, boundary, digest, units.length);
      const auditId = await saveAudit(db, report);
      const id = randomUUID(),
        binding = {
          title: '潍坊 · ' + year + ' 征地 · ' + labels[scale],
          mode: 'compute',
          generic: true,
          study,
          scale,
          year,
          boundary,
          reference: digest,
          roads: 'osm',
          years: [2018, 2020, 2023],
          audits: { [links]: auditId },
          fields: [
            {
              key: density,
              label: '批次密度',
              type: 'number',
              unit: '批/100 km²',
              origin: { kind: 'events', version: 1, denominator: 'area', title: labels[scale] },
            },
            {
              key: links,
              label: boundary === 'town' ? '镇批关联' : '村批关联',
              type: 'number',
              unit: '次',
              origin: { kind: 'events', version: 1, prop: 'links', title: 'wf.csv · ' + year },
            },
            { key: records, label: '命中记录', type: 'number', unit: '条' },
            ...builtinFields,
            { key: 'extra_0000000000000021', label: '参考面积', unit: 'km²', type: 'number' },
          ],
        };
      const ids = new Map([...keys].map((key, i) => [key, i]));
      const metrics = units.map((u, i) => {
        const r = results[scale][i];
        return {
          ...u,
          [density]: r.density,
          [links]: r.links,
          [records]: r.records,
          ['ids_' + links]: r.keys.map((k) => ids.get(k)),
          extra_0000000000000021: u.area,
        };
      });
      await db.query(
        "insert into geocsv_research_runs(id,status,progress,completed_at,binding,owner_id) values($1,'succeeded',100,now(),$2,$3)",
        [id, binding, res.locals.owner],
      );
      const saved = await db.query(
        `insert into geocsv_research_units select $1,code,value||jsonb_build_object('anchor',anchor),geom from jsonb_array_elements($2::jsonb) as x(value) join geocsv_reference_pack on code=value->>'code' and digest=$3`,
        [id, JSON.stringify(metrics), digest],
      );
      if (saved.rowCount !== units.length) throw Error('空间单元缺失');
      await db.query('COMMIT');
      res.status(201).json({ runId: id, report });
    } catch (e) {
      await db.query('ROLLBACK');
      res.status(400).json({ error: (e as Error).message });
    } finally {
      db.release();
    }
  };
}
