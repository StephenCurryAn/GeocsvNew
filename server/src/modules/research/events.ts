import type { PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';

export type RecordRow = Record<string, string>;
export type Area = { code: string; area: number; [key: string]: unknown };
export type Mapping = {
  event: string;
  code?: string;
  levels?: { column: string; field: string }[];
  parent?: string;
};
type Hit = { row: number; id: string; place: string; code?: string; parent?: string; status: string };
const text = (v: unknown) =>
  String(v ?? '')
    .trim()
    .normalize('NFKC');
export function clean(value: string) {
  return text(value)
    .replace(/\s+/g, '')
    .replace(/村(?:村民委员会|村委会|居民委员会|居委会)$/, '村')
    .replace(/社区(?:居民委员会|居委会)$/, '社区')
    .replace(/村民委员会$|村委会$/, '村')
    .replace(/居民委员会$|居委会$/, '居');
}
// Exact hierarchy first. Never infer a child by similarity or fall back to another parent.
export function matchEvents(units: Area[], rows: RecordRow[], m: Mapping): Hit[] {
  const levels = m.levels ?? [],
    code = m.code;
  const columns = [
    m.event,
    ...(code ? [code] : levels.map((l) => l.column)),
    ...(m.parent ? [m.parent] : []),
  ];
  if (
    !rows.length ||
    columns.some((k) => !k || !Object.prototype.hasOwnProperty.call(rows[0], k)) ||
    (!code &&
      (!levels.length ||
        levels.length > 5 ||
        levels.some((l) => !units.some((u) => Object.prototype.hasOwnProperty.call(u, l.field)))))
  )
    throw Error('请选择事件键与可用的编码列或分级名称列');
  const index = (norm: boolean) => {
    const map = new Map<string, string[]>();
    for (const u of units) {
      const keys = code ? [u.code] : levels.map((l) => text(u[l.field]));
      if (keys.some((k) => !k)) continue;
      const key = JSON.stringify(norm ? keys.map(clean) : keys);
      const ids = map.get(key) ?? [];
      ids.push(u.code);
      map.set(key, ids);
    }
    return map;
  };
  const exact = index(false),
    normal = code ? null : index(true);
  return rows.map((r, i) => {
    const id = String(r[m.event] ?? '').trim(),
      keys = code ? [String(r[code] ?? '').trim()] : levels.map((l) => text(r[l.column]));
    const hit = exact.get(JSON.stringify(keys)),
      list = hit ?? normal?.get(JSON.stringify(keys.map(clean))) ?? [];
    const status = !id
      ? '缺少事件键'
      : keys.some((k) => !k)
        ? '缺少位置'
        : list.length > 1
          ? '歧义'
          : !list.length
            ? '未命中'
            : hit
              ? '精确'
              : '规范化';
    return {
      row: i + 1,
      id,
      place: keys.join(' / '),
      parent: m.parent ? String(r[m.parent] ?? '').trim() : undefined,
      code: id && list.length === 1 && keys.every(Boolean) ? list[0] : undefined,
      status,
    };
  });
}
export function audit(hits: Hit[], parents?: Map<string, number>) {
  const all = new Set(hits.map((h) => h.id).filter(Boolean)),
    linked = new Set(hits.filter((h) => h.code).map((h) => h.id));
  const issues = hits.filter((h) => !h.code);
  const positive = [...(parents?.values() ?? [])]
    .filter((x) => x > 0 && Number.isFinite(x))
    .sort((a, b) => a - b);
  const cut = positive[Math.floor(((positive.length - 1) * 2) / 3)];
  const high = new Set(
    hits.filter((h) => h.id && h.parent && (parents?.get(h.parent) ?? 0) > cut).map((h) => h.id),
  );
  const highLinked = [...high].filter((id) => linked.has(id)).length;
  const rollup = parents ? Array.from(parents.keys()).map((code) => ({ code, area: 1 })) : null;
  const rolled = rollup
    ? summarize(
        rollup,
        hits.filter((h) => h.code && h.parent).map((h) => ({ ...h, code: h.parent })),
      )
    : null;
  return {
    total: hits.length,
    matched: hits.length - issues.length,
    exact: hits.filter((h) => h.status === '精确').length,
    events: all.size,
    linked: linked.size,
    partial: new Set(issues.filter((h) => linked.has(h.id)).map((h) => h.id)).size,
    ambiguous: issues.filter((h) => h.status === '歧义').length,
    issues,
    rollup:
      rollup && rolled
        ? rollup.flatMap(({ code }, i) =>
            rolled[i].records ? [{ code, records: rolled[i].records, events: rolled[i].links }] : [],
          )
        : undefined,
    bias:
      cut === undefined
        ? undefined
        : {
            cut,
            highLinked,
            highMissed: high.size - highLinked,
            unlocated: hits.filter((h) => !h.parent || !Number.isFinite(parents?.get(h.parent))).length,
          },
  };
}
export function summarize(units: Area[], hits: Hit[]) {
  const ids = new Map<string, Set<string>>(),
    counts = new Map<string, number>();
  for (const h of hits)
    if (h.code && h.id) {
      const set = ids.get(h.code) ?? new Set<string>();
      set.add(h.id);
      ids.set(h.code, set);
      counts.set(h.code, (counts.get(h.code) ?? 0) + 1);
    }
  return units.map((u) => {
    const keys = [...(ids.get(u.code) ?? [])];
    return {
      keys,
      records: counts.get(u.code) ?? 0,
      links: keys.length,
      density: u.area > 0 ? (keys.length * 100) / u.area : null,
    };
  });
}
export const auditTable =
  'CREATE TABLE IF NOT EXISTS geocsv_event_audits(id uuid primary key, report jsonb not null)';
export async function saveAudit(db: PoolClient, report: unknown) {
  const id = randomUUID();
  await db.query('insert into geocsv_event_audits(id,report) values($1,$2)', [id, JSON.stringify(report)]);
  return id;
}
