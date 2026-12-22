const builtin = {
  base: ['建成占比', '%'],
  edge: ['建成边缘密度', 'm/ha'],
  road: ['路网密度', 'km/km²'],
  junction: ['路口密度', '个/km²'],
  distance: ['距国省道', 'km'],
  shareChange: ['建成占比净变化', '百分点'],
} as const;
export type BuiltinMetric = keyof typeof builtin;
export type Metric = BuiltinMetric;
export const fields = new Proxy(builtin as Record<Metric, readonly [string, string]>, {
  get(target, key) {
    return typeof key === 'string' ? (target[key as Metric] ?? [key, '']) : undefined;
  },
});
export type DataField = { key: string; label: string; type: 'number' | 'category'; unit?: string };
export function fieldInfo(key: string, schema: DataField[] = []): [string, string] {
  const f = schema.find((f) => f.key === key);
  if (f) return [f.label, f.unit || ''];
  return fields[key as BuiltinMetric] ? [...fields[key as BuiltinMetric]] : [key, ''];
}
export function defaultPlan(schema: DataField[]): Plan | null {
  const numbers = schema.filter((f) => f.type === 'number'),
    axes = schema.filter((f) => f.key !== 'shareChange');
  if (!numbers.length || axes.length < 2) return null;
  return {
    k: 3,
    stat: 'mean',
    row: axes[0].key as Axis,
    col: axes[1].key as Axis,
    metric: numbers[0].key as Metric,
  };
}
export type Axis = Exclude<Metric, 'shareChange'>;
export const metrics = Object.keys(fields) as BuiltinMetric[];
export const axes = metrics.filter((f): f is Axis => f !== 'shareChange');
export type Unit = Record<Metric, number> & {
  code: string;
  name: string;
  county: string;
  area: number;
  anchor: [number, number];
  series?: number[];
};
export type Pack = {
  bounds?: number[];
  roads?: string;
  rows: Unit[];
  features: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon, { code: string }>[];
  version: string;
};
export type Plan = { k: 3 | 4; stat: 'mean' | 'median'; row: Axis; col: Axis; metric: Metric };
export const initial: Plan = { k: 3, stat: 'mean', row: 'base', col: 'edge', metric: 'shareChange' };
export type View = {
  height: Axis;
  period?: number;
  color: Metric;
  lift: number;
  palette: 'sea' | 'ember';
  solid: boolean;
  labels: boolean;
  baseMap: boolean;
  units: boolean;
  network?: boolean;
};
export const defaultView: View = {
  height: 'base',
  color: 'shareChange',
  lift: 70,
  palette: 'sea',
  solid: true,
  labels: true,
  baseMap: true,
  units: true,
};
export type Cell = { id: string; list: Unit[]; value: number };
export const signed = (v: number, m: Metric) =>
  !Number.isFinite(v) ? '—' : (v > 0 && m === 'shareChange' ? '+' : '') + v.toFixed(2);
function dimension(rows: Unit[], key: Axis, k: number) {
  const numbers = rows
    .map((u) => u[key])
    .filter((v) => v > 0)
    .sort((a, b) => a - b);
  const cuts = [
    ...new Set(
      Array.from(
        { length: k - 1 },
        (_, i) => numbers[Math.floor(((i + 1) * (numbers.length - 1)) / k)],
      ).filter((x) => x < numbers.at(-1)!),
    ),
  ];
  const idx = (v: number) => (!Number.isFinite(v) ? -1 : v === 0 ? 0 : 1 + cuts.filter((c) => v > c).length);
  const ids = [...new Set(rows.map((u) => idx(u[key])))].sort((a, b) => a - b);
  const range = (i: number, precision = 2) =>
    i < 0
      ? '缺测'
      : i === 0
        ? '0'
        : (i === 1 ? '0' : cuts[i - 2].toFixed(precision)) +
          ' – ' +
          (cuts[i - 1] ?? numbers.at(-1)!).toFixed(precision);
  return { idx, ids, range, cuts };
}
export function pivot(rows: Unit[], p: Plan) {
  const y = dimension(rows, p.row, p.k),
    x = dimension(rows, p.col, p.k);
  const id = (u: Unit) => y.idx(u[p.row]) + '-' + x.idx(u[p.col]);
  const cells = new Map<string, Cell>();
  for (const u of rows) {
    const key = id(u);
    if (!cells.has(key)) cells.set(key, { id: key, list: [], value: 0 });
    cells.get(key)!.list.push(u);
  }
  for (const c of cells.values()) {
    c.list.sort((a, b) => b[p.metric] - a[p.metric] || a.code.localeCompare(b.code));
    const v = c.list.map((u) => u[p.metric]).filter(Number.isFinite),
      n = v.length;
    c.value = !n
      ? NaN
      : p.stat === 'mean'
        ? v.reduce((a, b) => a + b, 0) / n
        : (v[Math.floor(n / 2)] + v[Math.floor((n - 1) / 2)]) / 2;
  }
  const ranking = [...cells.values()]
    .filter((c) => Number.isFinite(c.value))
    .sort((a, b) => b.value - a.value);
  return { x, y, cells, ranking, cell: (u: Unit) => cells.get(id(u))! };
}
export type Pivot = ReturnType<typeof pivot>;
export const schemes = {
  sea: ['#ff9a47', '#c6dbe6', '#8aeeea', '#28c4cf', '#098bc6', '#19499f'],
  ember: ['#557dc8', '#ede9e1', '#ffdb9c', '#faaa56', '#ed6a38', '#b6362c'],
};
export function scale(rows: Unit[], v: View) {
  const colors = schemes[v.palette],
    change = v.color === 'shareChange';
  const vals = rows
    .map((u) => u[v.color])
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  const cuts = change
    ? [0, 1, 2, 4]
    : v.period !== undefined
      ? [10, 25, 50, 75]
      : [0.2, 0.4, 0.6, 0.8].map((q) => vals[Math.floor(q * (vals.length - 1))] ?? 0);
  const bin = (x: number) =>
    change
      ? x < 0
        ? 0
        : x === 0
          ? 1
          : x <= 1
            ? 2
            : x <= 2
              ? 3
              : x <= 4
                ? 4
                : 5
      : 1 + cuts.filter((t) => x > t).length;
  return {
    colors: change ? colors : colors.slice(1),
    cuts,
    hex: (u: Unit) => (Number.isFinite(u[v.color]) ? colors[bin(u[v.color])] : '#9aa7b5'),
  };
}
