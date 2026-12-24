// Shared by the interactive preview and PostGIS-backed workflow execution.
export type Bins = { method?: 'quantile' | 'equal' | 'manual'; zero?: boolean; cuts?: number[] };
export const statLabels = {
  mean: '均值',
  median: '中位数',
  sum: '合计',
  count: '有效数',
  min: '最小值',
  max: '最大值',
};
export type Statistic = keyof typeof statLabels;
export function validBins(value: unknown): value is Bins {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const b = value as Bins;
  return (
    Object.keys(b).every((k) => ['method', 'zero', 'cuts'].includes(k)) &&
    (b.zero === undefined || typeof b.zero === 'boolean') &&
    (b.method === undefined || ['quantile', 'equal', 'manual'].includes(b.method)) &&
    (b.method === 'manual'
      ? Array.isArray(b.cuts) &&
        b.cuts.length >= 1 &&
        b.cuts.length <= 9 &&
        b.cuts.every((x, i, a) => Number.isFinite(x) && (!i || x > a[i - 1]))
      : b.cuts === undefined)
  );
}
export function aggregate(values: number[], stat: Statistic) {
  if (!values.length) return NaN;
  switch (stat) {
    case 'count':
      return values.length;
    case 'min':
      return values.reduce((a, b) => Math.min(a, b));
    case 'max':
      return values.reduce((a, b) => Math.max(a, b));
    case 'sum':
      return values.reduce((a, b) => a + b, 0);
    case 'median': {
      const v = values.slice().sort((a, b) => a - b);
      return (v[Math.floor(v.length / 2)] + v[Math.floor((v.length - 1) / 2)]) / 2;
    }
    default:
      return values.reduce((a, b) => a + b, 0) / values.length;
  }
}
export function groupAxis(values: unknown[], key: string, k: number, b: Bins = {}) {
  const categories = [...new Set(values.filter((v): v is string => typeof v === 'string' && !!v))].sort();
  const labels = new Map(categories.map((v, i) => [v, i + 1]));
  const zero = b.zero ?? (!key.startsWith('extra_') && key !== 'shareChange');
  const nums = values
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && (!zero || v !== 0))
    .sort((a, b) => a - b);
  const lo = nums[0],
    hi = nums[nums.length - 1];
  const cuts =
    b.method === 'manual'
      ? (b.cuts ?? [])
      : [
          ...new Set(
            Array.from({ length: k - 1 }, (_, i) =>
              b.method === 'equal'
                ? lo + ((hi - lo) * (i + 1)) / k
                : nums[Math.floor(((i + 1) * (nums.length - 1)) / k)],
            ).filter((v) => Number.isFinite(v) && v < hi),
          ),
        ];
  function idx(v: unknown) {
    if (key === '__all') return 1;
    if (typeof v === 'string') return labels.get(v) ?? -1;
    if (typeof v !== 'number' || !Number.isFinite(v)) return -1;
    return zero && v === 0 ? 0 : 1 + cuts.filter((x) => v > x).length;
  }
  const counts = new Map<number, number>();
  for (const value of values) {
    const id = idx(value);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const ids = Array.from(counts.keys())
    .filter((i) => i >= 0)
    .sort((a, b) => a - b);
  function range(i: number, precision = 2) {
    const fmt = (v: number) => (precision > 12 ? String(v) : Number(v.toFixed(precision)).toString());
    if (key === '__all') return '全部';
    if (i < 0) return '缺测';
    if (categories.length) return categories[i - 1];
    if (i === 0) return '0';
    if (!cuts.length) return nums.length ? (lo === hi ? fmt(lo) : fmt(lo) + ' – ' + fmt(hi)) : '—';
    if (i === 1) return '≤ ' + fmt(cuts[0]);
    if (i > cuts.length) return '> ' + fmt(cuts[cuts.length - 1]);
    return '(' + fmt(cuts[i - 2]) + ', ' + fmt(cuts[i - 1]) + ']';
  }
  return { idx, ids, range, cuts, counts, nums, zero, categories };
}
