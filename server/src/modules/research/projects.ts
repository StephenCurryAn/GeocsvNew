import { audit, auditTable, matchEvents, saveAudit, summarize, type Area } from './events';
import { Router } from 'express';
import multer from 'multer';
import type { Pool, PoolClient } from 'pg';
import { randomUUID, createHash } from 'node:crypto';
import { csv } from './catalog';
import { availableFields, validSchema, schemaForColumns, fieldValue, type DataField } from './fieldSchema';
import { evaluateFormula } from './formula';
import { classify, type Local } from './lisa';

const upload = multer({ storage: multer.memoryStorage(), limits: { files: 1, fileSize: 40 * 1024 * 1024 } });
const table = `${auditTable}; CREATE TABLE IF NOT EXISTS geocsv_project_formulas(
 id uuid primary key,name text not null,expression text not null,inputs jsonb not null,unit text not null,created_at timestamptz default now());
 CREATE TABLE IF NOT EXISTS geocsv_project_csv(digest text primary key,content bytea not null); ALTER TABLE geocsv_project_formulas ADD COLUMN IF NOT EXISTS owner_id uuid`;
type Unit = { unit_code: string; metrics: Record<string, unknown> };
const key = () => 'extra_' + randomUUID().replace(/-/g, '').slice(0, 16);
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const unique = (x: unknown): string[] => {
  if (
    !Array.isArray(x) ||
    !x.length ||
    x.length > 128 ||
    x.some((k) => typeof k !== 'string') ||
    new Set(x).size !== x.length
  )
    throw Error('请选择 1 至 128 个不同的字段或类别');
  return x;
};
const fieldList = (binding: { fields?: DataField[] } | null) => availableFields(binding?.fields);
async function snapshot(db: PoolClient, id: string, owner: string) {
  const {
    rows: [r],
  } = await db.query(
    "select binding from geocsv_research_runs where id=$1 and owner_id=$2 and status='succeeded'",
    [id, owner],
  );
  if (!r) throw Error('研究尚未完成或不存在');
  return (
    r.binding ?? {
      title: '潍坊市 · 城市形态',
      mode: 'compute',
      boundary: 'town',
      roads: 'osm',
      years: [2018, 2020, 2023],
    }
  );
}
async function check(db: PoolClient, id: string, other: string) {
  const {
    rows: [r],
  } = await db.query(
    `select count(*) filter(where a.unit_code is null or b.unit_code is null)::int as codes,
 count(*) filter(where not ST_Equals(a.geom,b.geom))::int as shapes
 from (select unit_code,geom from geocsv_research_units where run_id=$1)a full join
 (select unit_code,geom from geocsv_research_units where run_id=$2)b using(unit_code)`,
    [id, other],
  );
  if (r.codes || r.shapes)
    throw Error(
      '不能合并 · 编码差异 ' + r.codes + ' 个，几何边界差异 ' + r.shapes + ' 个。请统一空间单元与边界版本。',
    );
}
export function projects(pool: Pool) {
  const r = Router();
  let ready: Promise<unknown> | undefined;
  r.use(async (_req, _res, next) => {
    await (ready ??= pool.query(table).catch((e) => {
      ready = undefined;
      throw e;
    }));
    next();
  });
  r.get('/:id', async (req, res) => {
    const db = await pool.connect();
    try {
      const id = req.params.id,
        b = await snapshot(db, id, res.locals.owner),
        root = b.project?.root ?? id;
      const [sources, versions, tools, categories] = [
        await db.query(
          `select id,coalesce(binding->>'title','潍坊市 · 城市形态') title,binding->'fields' as fields,created_at from geocsv_research_runs where status='succeeded' and id<>$1 and owner_id=$2 order by created_at desc`,
          [id, res.locals.owner],
        ),
        await db.query(
          "select id,created_at, binding->'project'->>'action' as action, binding->'project'->>'version' as version, binding->'project'->>'parent' as parent, binding->'project'->>'example' as example from geocsv_research_runs where owner_id=$2 and (id=$1 or binding->'project'->>'root'=$1::text) order by created_at desc",
          [root, res.locals.owner],
        ),
        await db.query(
          'select id,name,expression,inputs,unit,created_at from geocsv_project_formulas where owner_id=$1 order by created_at desc',
          [res.locals.owner],
        ),
        await db.query(
          "select category,count(*)::int as n from geocsv_region_records where run_id=$1 and status='matched' and category<>'' group by 1 order by 2 desc,1",
          [root],
        ),
      ];
      res.json({
        sources: sources.rows.map((x) => ({ ...x, fields: fieldList(x) })),
        versions: versions.rows,
        tools: tools.rows,
        categories: categories.rows,
      });
    } catch (e) {
      res.status(400).json({ error: (e as Error).message });
    } finally {
      db.release();
    }
  });
  r.get('/:id/audit/:key', async (req, res) => {
    const q = await pool.query(
      "select a.report from geocsv_research_runs r join geocsv_event_audits a on a.id::text=r.binding->'audits'->>$2::text where r.id=$1",
      [req.params.id, req.params.key],
    );
    if (!q.rowCount) {
      res.status(404).json({ error: '没有关联报告' });
      return;
    }
    res.json(q.rows[0].report);
  });
  r.get('/:id/boundary', async (req, res) => {
    const { rows } = await pool.query(
      "select unit_code code,metrics->>'name' as name,ST_AsGeoJSON(geom,17)::json as geometry from geocsv_research_units where run_id=$1 order by unit_code",
      [req.params.id],
    );
    res.json({
      type: 'FeatureCollection',
      features: rows.map(({ code, name, geometry }) => ({
        type: 'Feature',
        properties: { code, name },
        geometry,
      })),
    });
  });
  r.post('/:id', upload.single('csv'), async (req, res) => {
    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      const id = String(req.params.id),
        b = await snapshot(db, id, res.locals.owner),
        root = b.project?.root ?? id;
      const body = req.file ? JSON.parse(req.body.config) : req.body;
      const { kind } = body,
        fields = [...fieldList(b)];
      await db.query('select pg_advisory_xact_lock(hashtext($1))', [root]);
      const version = (
        await db.query(
          "select coalesce(max((binding->'project'->>'version')::int),1)+1 as v from geocsv_research_runs where binding->'project'->>'root'=$1",
          [root],
        )
      ).rows[0].v;
      let example: string | undefined;
      const { rows } = await db.query<Unit>(
        'select unit_code,metrics from geocsv_research_units where run_id=$1 order by unit_code',
        [id],
      );
      if (!rows.length) throw Error('研究单元为空');
      const additions: Record<string, unknown>[] = rows.map(() => ({}));
      const add = (field: DataField, values: unknown[], source: Record<string, unknown>) => {
        let label = field.label.trim(),
          index = 2;
        if (!label) throw Error('请填写字段名称');
        while (fields.some((f) => f.label === label)) label = field.label + ' · ' + index++;
        const k = key();
        const next = { ...field, key: k, label, origin: { kind, version, parent: id, ...source } };
        fields.push(next);
        values.forEach((v, i) => (additions[i][k] = v ?? null));
        return k;
      };
      let action = '',
        lisaKey: string | undefined;
      if (kind === 'join') {
        const from = text(body.from),
          other = await snapshot(db, from, res.locals.owner);
        await check(db, id, from);
        const values = new Map(
          (
            await db.query<Unit>('select unit_code,metrics from geocsv_research_units where run_id=$1', [
              from,
            ])
          ).rows.map((u) => [u.unit_code, u.metrics]),
        );
        for (const k of unique(body.keys)) {
          const field = fieldList(other).find((f) => f.key === k);
          if (!field) throw Error('指标不在来源研究中');
          const added = add(
            field,
            rows.map((u) => values.get(u.unit_code)![k]),
            {
              from,
              title: other.title,
              key: k,
              denominator: (field as DataField & { origin?: { denominator?: string } }).origin?.denominator,
            },
          );
          if (other.audits?.[k]) {
            Object.assign((fields[fields.length - 1] as DataField & { origin: object }).origin, {
              prop: 'links',
            });
            b.audits = { ...b.audits, [added]: other.audits[k] };
            rows.forEach((r, i) => {
              additions[i]['ids_' + added] = values.get(r.unit_code)!['ids_' + k];
            });
          }
        }
        action = '合并 · ' + other.title;
      } else if (kind === 'categories') {
        const categories = unique(body.categories);
        const data = await db.query(
          "select category,unit_code,count(*)::int as n from geocsv_region_records where run_id=$1 and status='matched' and category=any($2::text[]) group by 1,2",
          [root, categories],
        );
        for (const category of categories) {
          const counts = new Map(
            data.rows.filter((r) => r.category === category).map((r) => [r.unit_code, r.n]),
          );
          if (!counts.size) throw Error('类别没有已匹配记录');
          add(
            { label: text(body.labels?.[category]) || category, type: 'number', unit: '条', key: '' },
            rows.map((u) => counts.get(u.unit_code) ?? 0),
            { category, from: root },
          );
        }
        action = '分类计数 · ' + categories.length + ' 项';
      } else if (kind === 'events' && req.file) {
        const parsed = csv(req.file.buffer.toString('utf8'));
        const units = rows.map((r) => ({ ...r.metrics, code: r.unit_code }) as Area);
        if (units.some((u) => !Number.isFinite(u.area) || u.area <= 0)) {
          const areas = await db.query(
            'select unit_code, ST_Area(geom::geography)/1e6 as area from geocsv_research_units where run_id=$1 order by unit_code',
            [id],
          );
          units.forEach((u, i) => {
            if (!Number.isFinite(u.area) || u.area <= 0) {
              u.area = areas.rows[i].area;
              additions[i].area = u.area;
            }
          });
        }
        const hits = matchEvents(units, parsed.rows, body.mapping);
        let parents: Map<string, number> | undefined;
        if (body.mapping.parent) {
          const par = await snapshot(db, text(body.parentRun), res.locals.owner);
          if (!fieldList(par).some((f) => f.key === body.parentMetric && f.type === 'number'))
            throw Error('请选择上级区域的数值指标');
          parents = new Map(
            (
              await db.query(
                'select unit_code,metrics->$2::text as value from geocsv_research_units where run_id=$1',
                [body.parentRun, body.parentMetric],
              )
            ).rows
              .filter((r) => Number.isFinite(r.value))
              .map((r) => [r.unit_code, r.value]),
          );
        }
        const report = audit(hits, parents);
        if (body.preview === true) {
          await db.query('ROLLBACK');
          res.json(report);
          return;
        }
        if (!report.matched) throw Error('没有命中单元，请先预览匹配报告');
        const summary = summarize(units, hits);
        const digest = createHash('sha256').update(req.file.buffer).digest('hex');
        await db.query('insert into geocsv_project_csv values($1,$2) on conflict do nothing', [
          digest,
          req.file.buffer,
        ]);
        const origin = {
          digest,
          title: text(body.name).slice(0, 160),
          mapping: body.mapping,
          parentRun: body.parentRun,
          parentMetric: body.parentMetric,
        };
        const k = add(
          { key: '', label: '单元事件关联', type: 'number', unit: '次' },
          summary.map((r) => r.links),
          { ...origin, prop: 'links' },
        );
        add(
          { key: '', label: '命中记录', type: 'number', unit: '条' },
          summary.map((r) => r.records),
          origin,
        );
        add(
          { key: '', label: '事件关联密度', type: 'number', unit: '次/100 km²' },
          summary.map((r) => r.density),
          { ...origin, denominator: 'area', inputs: [k] },
        );
        const dict = new Map([...new Set(hits.map((r) => r.id))].map((id, i) => [id, i]));
        summary.forEach((r, i) => {
          additions[i]['ids_' + k] = r.keys.map((id) => dict.get(id));
        });
        b.audits = { ...b.audits, [k]: await saveAudit(db, report) };
        action = '事件挂接 · ' + report.matched + '/' + report.total + ' 行';
      } else if (kind === 'csv' && req.file) {
        const parsed = csv(req.file.buffer.toString('utf8')),
          code = text(body.code);
        if (!parsed.fields.includes(code)) throw Error('编码列不存在');
        const dict = new Map(parsed.rows.map((r) => [r[code].trim(), r]));
        if (dict.has('') || dict.size !== parsed.rows.length) throw Error('编码为空或重复，请先按单元汇总');
        const matched = rows.filter((r) => dict.has(r.unit_code)).length;
        if (!matched) throw Error('没有匹配编码');
        if ((matched !== rows.length || matched !== dict.size) && body.partial !== true)
          throw Error(
            '已匹配 ' +
              matched +
              ' 个，缺失 ' +
              (rows.length - matched) +
              ' 个，多余 ' +
              (dict.size - matched) +
              ' 个。确认允许部分匹配后再试。',
          );
        const digest = createHash('sha256').update(req.file.buffer).digest('hex');
        await db.query('insert into geocsv_project_csv values($1,$2) on conflict do nothing', [
          digest,
          req.file.buffer,
        ]);
        const columns = unique(body.keys);
        if (columns.some((v) => v === code || !parsed.fields.includes(v)))
          throw Error('请选择要追加的属性列');
        for (const [i, field] of schemaForColumns(columns, parsed.rows).entries()) {
          const name = columns[i];
          add(
            field,
            rows.map((u) => fieldValue(dict.get(u.unit_code)?.[name], field.type)),
            { column: name, code, digest, title: text(body.name).slice(0, 160), matched },
          );
        }
        action = 'CSV 关联 · ' + matched + '/' + rows.length;
      } else if (kind === 'formula') {
        const label = text(body.label),
          unit = text(body.unit),
          expression = text(body.expression);
        const { inputs, values } = evaluateFormula(
          expression,
          rows.map((u) => u.metrics),
          fields.filter((f) => f.type === 'number').map((f) => f.key),
        );
        if (inputs.length > 26) throw Error('单个公式最多引用 26 个字段');
        if (!inputs.length) throw Error('公式至少需要引用一个研究指标');
        const refs = inputs.map((k) => fields.find((f) => f.key === k)!);
        if (body.save === true)
          await db.query(
            'insert into geocsv_project_formulas(id,name,expression,inputs,unit,owner_id) values($1,$2,$3,$4,$5,$6)',
            [
              randomUUID(),
              label,
              expression,
              JSON.stringify(refs.map(({ key, label, unit }) => ({ key, label, unit }))),
              unit,
              res.locals.owner,
            ],
          );
        const area = refs.find((f) => f.label === '区域面积' || f.label === '单元面积');
        add({ key: '', type: 'number', label, unit }, values, {
          expression,
          inputs,
          denominator:
            area && expression.replace(/\s/g, '').includes('/[' + area.key + ']') ? 'area' : undefined,
        });
        action = '公式 · ' + label;
      } else if (kind === 'lisa') {
        const {
          rows: [study],
        } = await db.query('select options,result from geocsv_moran_studies where id=$1 and run_id=$2', [
          body.study,
          id,
        ]);
        if (!study) throw Error('检验与当前版本不一致，请重新计算');
        const { alpha, correction } = body;
        const locals = classify(study.result.local as Local[], alpha, correction);
        const index = new Map(locals.map((x) => [x.id, x]));
        const source = fields.find((f) => f.key === study.options.field) as
          (DataField & { origin?: { category?: string; from?: string } }) | undefined;
        if (
          source?.origin?.category === 'Pothole in Street Complaint' &&
          source.origin.from === root &&
          study.options.contiguity === 'queen' &&
          study.options.permutations === 9999 &&
          study.options.seed === 42 &&
          correction === 'bh' &&
          alpha === 0.05
        )
          example = 'street-bh';
        const provenance = {
          study: body.study,
          options: study.options,
          alpha,
          correction,
          inputs: [study.options.field],
          title: study.result.field.label,
          globalI: study.result.global_i,
          globalP: study.result.global_p,
        };
        for (const [prop, label, type] of [
          ['cluster', 'LISA 集聚类型', 'category'],
          ['quadrant', '原始象限', 'category'],
          ['i', '局部 Moran’s I', 'number'],
          ['p', '局部 p', 'number'],
          ['bh', 'BH 校正 p', 'number'],
        ] as const) {
          const k = add(
            { key: '', type, label, unit: '' },
            rows.map((u) => index.get(u.unit_code)?.[prop] ?? (prop === 'cluster' ? '缺测' : null)),
            { ...provenance, prop },
          );
          if (prop === 'cluster') lisaKey = k;
        }
        action = 'LISA · ' + study.result.field.label + ' · ' + correction.toUpperCase();
      } else throw Error('未知操作');
      if (!validSchema(fields)) throw Error('字段名过长或总数超过 256 列');
      const next = randomUUID();
      const hasFlows = (await db.query("select to_regclass('geocsv_research_flows') is not null as ok"))
        .rows[0].ok;
      const inherited = hasFlows
        ? (await db.query('select graph from geocsv_research_flows where run_id=$1', [id])).rows[0]?.graph
        : undefined;
      const binding = {
        ...b,
        fields,
        generic: true,
        project: {
          root,
          parent: id,
          version,
          action,
          example,
          graph: inherited ?? b.project?.graph ?? null,
          lisaKey: lisaKey ?? b.project?.lisaKey,
        },
      };
      await db.query(
        "insert into geocsv_research_runs(id,status,progress,completed_at,binding,owner_id) values($1,'succeeded',100,now(),$2,$3)",
        [next, binding, res.locals.owner],
      );
      await db.query(
        `insert into geocsv_research_units(run_id,unit_code,metrics,geom)
 select $1,u.unit_code,u.metrics || a.v,u.geom from geocsv_research_units u join jsonb_to_recordset($3::jsonb) as a(code text,v jsonb) on a.code=u.unit_code where u.run_id=$2`,
        [next, id, JSON.stringify(rows.map((u, i) => ({ code: u.unit_code, v: additions[i] })))],
      );
      await db.query('COMMIT');
      res.status(201).json({ runId: next, fields, lisaKey });
    } catch (e) {
      await db.query('ROLLBACK');
      res.status(400).json({ error: (e as Error).message });
    } finally {
      db.release();
    }
  });
  return r;
}
