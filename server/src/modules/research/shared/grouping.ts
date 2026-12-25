// Shared by the interactive preview and PostGIS-backed workflow execution.
export const binMethods = {
  quantile: '分位数',
  equal: '等距',
  jenks: '自然断点（Fisher–Jenks）',
  stddev: '标准差',
  headtail: '头尾断裂',
  manual: '自定义阈值',
} as const;
export type BinMethod = keyof typeof binMethods;
export type Bins = { method?: BinMethod; zero?: boolean; cuts?: number[] };
export const statLabels = {
  mean: '均值',
  median: '中位数',
  sum: '合计',
  count: '有效数',
  min: '最小值',
  max: '最大值',
  distinctEvents: '组内去重事件',
  weightedDensity: '关联 / 100 km²',
  areaShare: '参考面积份额 %',
  linkShare: '关联份额 %',
};
export type Statistic = keyof typeof statLabels;
export function validBins(value: unknown): value is Bins {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const b = value as Bins;
  return (
    Object.keys(b).every((k) => ['method', 'zero', 'cuts'].includes(k)) &&
    (b.zero === undefined || typeof b.zero === 'boolean') &&
    (b.method === undefined || Object.prototype.hasOwnProperty.call(binMethods, b.method)) &&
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
export const eventStats = ['distinctEvents', 'weightedDensity', 'areaShare', 'linkShare'];
type EventRow = Record<string, unknown>;
export function groupValue(items: EventRow[], all: EventRow[], key: string, stat: Statistic) {
  if (!eventStats.includes(stat))
    return aggregate(items.map((r) => r[key] as number).filter(Number.isFinite), stat);
  if (!items.length || !Array.isArray(items[0]['ids_' + key])) return NaN;
  if (stat === 'distinctEvents') return new Set(items.flatMap((u) => u['ids_' + key] as number[])).size;
  const sum = (rows: EventRow[], field: string) => rows.reduce((n, u) => n + Number(u[field]), 0);
  const denominator =
    stat === 'weightedDensity' ? sum(items, 'area') : sum(all, stat === 'areaShare' ? 'area' : key);
  return denominator > 0 ? (sum(items, stat === 'areaShare' ? 'area' : key) * 100) / denominator : NaN;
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
  const cuts = breaks(nums, k, b);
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

/** Exact weighted Fisher–Jenks classification of distinct values.
 * Sorted one-dimensional squared-error costs are Monge, allowing
 * divide-and-conquer optimization of each dynamic-programming row.
 */
function jenks(nums: number[], k: number): number[] {
  const unique: number[] = [],
    weights: number[] = [];
  for (const x of nums) {
    if (unique.length && x === unique[unique.length - 1]) weights[weights.length - 1]++;
    else {
      unique.push(x);
      weights.push(1);
    }
  }
  const n = unique.length,
    groups = Math.min(k, n);
  if (groups < 2) return [];
  if (groups === n) return unique.slice(0, -1);
  const magnitude = Math.max(Math.abs(unique[0]), Math.abs(unique[n - 1])) || 1;
  const lo = unique[0] / magnitude,
    span = unique[n - 1] / magnitude - lo;
  if (!span) return [];
  const w = new Float64Array(n + 1),
    s = new Float64Array(n + 1),
    q = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    const x = (unique[i] / magnitude - lo) / span,
      weight = weights[i];
    w[i + 1] = w[i] + weight;
    s[i + 1] = s[i] + weight * x;
    q[i + 1] = q[i] + weight * x * x;
  }
  const cost = (a: number, b: number) => {
    const weight = w[b] - w[a],
      sum = s[b] - s[a];
    return Math.max(0, q[b] - q[a] - (sum * sum) / weight);
  };
  let prev = new Float64Array(n + 1);
  prev.fill(Infinity);
  for (let i = 1; i <= n; i++) prev[i] = cost(0, i);
  const splits: Int32Array[] = [];
  for (let g = 2; g <= groups; g++) {
    const curr = new Float64Array(n + 1),
      back = new Int32Array(n + 1);
    curr.fill(Infinity);
    const solve = (left: number, right: number, min: number, max: number) => {
      if (left > right) return;
      const mid = Math.floor((left + right) / 2);
      let best = Infinity,
        split = min;
      for (let j = min; j <= Math.min(mid - 1, max); j++) {
        const value = prev[j] + cost(j, mid);
        if (value < best) {
          best = value;
          split = j;
        }
      }
      curr[mid] = best;
      back[mid] = split;
      solve(left, mid - 1, min, split);
      solve(mid + 1, right, split, max);
    };
    solve(g, n, g - 1, n - 1);
    splits[g] = back;
    prev = curr;
  }
  const cuts: number[] = [];
  for (let g = groups, end = n; g >= 2; g--) {
    const start = splits[g][end];
    cuts.unshift(unique[start - 1]);
    end = start;
  }
  return cuts;
}

/** Bounds are upper-inclusive, and repeated values are never split. */
function breaks(nums: number[], k: number, b: Bins): number[] {
  if (b.method === 'manual') return b.cuts ?? [];
  if (nums.length < 2 || nums[0] === nums[nums.length - 1]) return [];
  const lo = nums[0],
    hi = nums[nums.length - 1];
  const limit = Math.max(2, Math.min(10, Math.trunc(k) || 2));
  if (b.method === 'jenks') return jenks(nums, limit);
  if (b.method === 'headtail' || b.method === 'stddev') {
    const scale = Math.max(Math.abs(lo), Math.abs(hi)) || 1;
    if (b.method === 'headtail') {
      const cuts: number[] = [];
      let start = 0;
      while (start < nums.length - 1 && cuts.length < limit - 1) {
        let sum = 0;
        for (let i = start; i < nums.length; i++) sum += nums[i] / scale;
        const mean = (sum / (nums.length - start)) * scale;
        if (!(mean >= nums[start] && mean < hi) || (cuts.length && mean <= cuts[cuts.length - 1])) break;
        let next = start;
        while (next < nums.length && nums[next] <= mean) next++;
        if (next === start || next === nums.length) break;
        cuts.push(mean);
        // Continue only while the head is a minority (at most 40%).
        if ((nums.length - next) / (nums.length - start) > 0.4) break;
        start = next;
      }
      return cuts;
    }
    let mean = 0,
      m2 = 0,
      n = 0;
    for (const x of nums) {
      const v = x / scale,
        delta = v - mean;
      mean += delta / ++n;
      m2 += delta * (v - mean);
    }
    const sd = Math.sqrt(Math.max(0, m2 / n));
    return [
      ...new Set(
        Array.from({ length: limit - 1 }, (_, i) => (mean + (i + 1 - limit / 2) * sd) * scale).filter(
          (x) => Number.isFinite(x) && x >= lo && x < hi,
        ),
      ),
    ];
  }
  return [
    ...new Set(
      Array.from({ length: limit - 1 }, (_, i) =>
        b.method === 'equal'
          ? lo * (1 - (i + 1) / limit) + hi * ((i + 1) / limit)
          : nums[Math.floor(((i + 1) * (nums.length - 1)) / limit)],
      ).filter((v) => Number.isFinite(v) && v < hi),
    ),
  ];
}
