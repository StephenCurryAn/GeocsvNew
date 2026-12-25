import {
  groupValue,
  groupAxis,
  type Bins,
  type Statistic,
} from '../../../../server/src/modules/research/shared/grouping.ts';
import { formatNumber } from '../../../../server/src/modules/research/shared/numberFormat.ts';
export { formatNumber };
export {
  groupAxis,
  aggregate,
  statLabels,
  groupValue,
  eventStats,
  binMethods,
  type BinMethod,
  type Bins,
} from '../../../../server/src/modules/research/shared/grouping.ts';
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
export type Origin = {
  kind: string;
  version: number;
  parent: string;
  from?: string;
  key?: string;
  column?: string;
  code?: string;
  title?: string;
  digest?: string;
  category?: string;
  expression?: string;
  inputs?: string[];
  denominator?: string;
  study?: string;
  options?: { field: string; contiguity: string; permutations: number; seed: number };
  alpha?: number;
  correction?: string;
  prop?: string;
  globalI?: number;
  globalP?: number;
};
export type DataField = {
  origin?: Origin;
  key: string;
  label: string;
  type: 'number' | 'category';
  unit?: string;
};
export function summaryUnit(stat: string, unit: string) {
  return (
    (
      {
        count: '个',
        weightedDensity: '次/100 km²',
        areaShare: '%',
        linkShare: '%',
        distinctEvents: '件',
      } as Record<string, string>
    )[stat] ?? unit
  );
}
export function fieldInfo(key: string, schema: DataField[] = []): [string, string] {
  if (key === '__all') return ['全部', ''];
  const f = schema.find((f) => f.key === key);
  if (f) return [f.label, f.unit || ''];
  return fields[key as BuiltinMetric] ? [...fields[key as BuiltinMetric]] : [key, ''];
}
export function defaultPlan(schema: DataField[]): Plan | null {
  const numbers = schema.filter((f) => f.type === 'number'),
    axes = schema.filter((f) => f.key !== 'shareChange');
  if (!numbers.length || !axes.length) return null;
  return {
    k: 3,
    stat: 'mean',
    row: axes[0].key as Axis,
    col: (axes[1]?.key ?? '__all') as Axis,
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
  town?: string;
  area: number;
  anchor: [number, number];
  series?: number[];
};
export type Pack = {
  bounds?: number[];
  regionId?: string;
  roads?: string;
  rows: Unit[];
  features: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon, { code: string }>[];
  version: string;
};
export type Plan = {
  k: number;
  stat: Statistic;
  rowBins?: Bins;
  colBins?: Bins;
  row: Axis;
  col: Axis;
  metric: Metric;
};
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
  provider?: 'local' | 'ofm' | 'tianditu-vector' | 'protomaps';
  units: boolean;
  network?: boolean;
  points?: boolean;
  grading?: Bins & { k: number };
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
export const signed = (v: number, m: Metric, schema: DataField[] = [], stat?: string) =>
  formatNumber(v, { unit: fieldInfo(m, schema)[1], stat, positiveSign: m === 'shareChange' });
function dimension(rows: Unit[], key: Axis, k: number, b?: Bins) {
  const a = groupAxis(
    rows.map((r) => r[key]),
    key,
    k,
    b,
  );
  if (a.counts.has(-1)) a.ids.unshift(-1);
  return a;
}
export function pivot(rows: Unit[], p: Plan) {
  const y = dimension(rows, p.row, p.k, p.rowBins),
    x = dimension(rows, p.col, p.k, p.colBins);
  const id = (u: Unit) => y.idx(u[p.row]) + '-' + x.idx(u[p.col]);
  const cells = new Map<string, Cell>();
  for (const u of rows) {
    const key = id(u);
    if (!cells.has(key)) cells.set(key, { id: key, list: [], value: 0 });
    cells.get(key)!.list.push(u);
  }
  for (const c of cells.values()) {
    c.list.sort((a, b) => b[p.metric] - a[p.metric] || a.code.localeCompare(b.code));
    c.value = groupValue(c.list, rows, p.metric, p.stat);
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
  if (v.grading || (!change && v.period === undefined && String(v.color).startsWith('extra_'))) {
    const separateZero =
      !!v.grading?.zero && rows.some((u) => u[v.color] === 0) && !rows.some((u) => u[v.color] < 0);
    const cuts = groupAxis(
      rows.map((u) => u[v.color]),
      v.color,
      v.grading?.k ?? 5,
      { ...v.grading, zero: separateZero, method: v.grading?.method ?? 'quantile' },
    ).cuts;
    const ramp = Array.from({ length: cuts.length + 1 }, (_, i) => {
      const t = (i * 4) / Math.max(1, cuts.length),
        left = Math.floor(t);
      const a = colors[1 + left],
        b = colors[Math.min(5, 2 + left)];
      return (
        '#' +
        [1, 3, 5]
          .map((k) =>
            Math.round(
              parseInt(a.slice(k, k + 2), 16) * (1 - t + left) + parseInt(b.slice(k, k + 2), 16) * (t - left),
            )
              .toString(16)
              .padStart(2, '0'),
          )
          .join('')
      );
    });
    if (separateZero) {
      cuts.unshift(0);
      ramp.unshift('#617e94');
    }
    return {
      cuts,
      colors: ramp,
      hex: (u: Unit) =>
        Number.isFinite(u[v.color]) ? ramp[cuts.filter((c) => u[v.color] > c).length] : '#9aa7b5',
    };
  }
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
