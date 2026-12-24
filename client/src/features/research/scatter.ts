import type { Unit } from './pivot';

export type ScatterField = { key: string; label: string; unit: string; denominator?: string };
export type Pair = { id: string; name: string; x: number; y: number };
export function paired(rows: Unit[], x: string, y: string): Pair[] {
  return rows.flatMap((row) => {
    const r = row as unknown as Record<string, unknown>;
    const a = r[x],
      b = r[y];
    return typeof a === 'number' && Number.isFinite(a) && typeof b === 'number' && Number.isFinite(b)
      ? [{ id: row.code, name: row.name, x: a, y: b }]
      : [];
  });
}
function pearson(x: number[], y: number[]): number | null {
  if (x.length < 2) return null;
  const mx = x.reduce((s, v) => s + v / x.length, 0),
    my = y.reduce((s, v) => s + v / y.length, 0);
  let xx = 0,
    yy = 0,
    xy = 0;
  for (let i = 0; i < x.length; i++) {
    const a = x[i] - mx,
      b = y[i] - my;
    xx += a * a;
    yy += b * b;
    xy += a * b;
  }
  const r = xy / Math.sqrt(xx) / Math.sqrt(yy);
  return xx > 0 && yy > 0 && Number.isFinite(r) ? Math.max(-1, Math.min(1, r)) : null;
}
function ranks(values: number[]): number[] {
  const ordered = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const result = Array<number>(values.length);
  for (let i = 0; i < ordered.length; ) {
    let j = i + 1;
    while (j < ordered.length && ordered[j].v === ordered[i].v) j++;
    for (let k = i; k < j; k++) result[ordered[k].i] = (i + 1 + j) / 2;
    i = j;
  }
  return result;
}
export function correlations(pairs: Pair[]) {
  const x = pairs.map((p) => p.x),
    y = pairs.map((p) => p.y);
  return { pearson: pearson(x, y), spearman: pearson(ranks(x), ranks(y)) };
}
/** Central 99% viewport, calculated separately for each axis. */
export function extent(values: number[], central: boolean): [number, number] {
  if (!values.length) return [0, 1];
  const sorted = [...values].sort((a, b) => a - b);
  const quantile = (p: number) => {
    const at = (sorted.length - 1) * p,
      lo = Math.floor(at),
      hi = Math.ceil(at);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo);
  };
  const a = central ? quantile(0.005) : sorted[0],
    b = central ? quantile(0.995) : sorted[sorted.length - 1];
  if (a === b) {
    const pad = Math.abs(a) * 0.05 || 1;
    return [a - pad, b + pad];
  }
  return [a, b];
}
export function commonDenominator(a?: ScatterField, b?: ScatterField): boolean {
  return !!a?.denominator && a.denominator === b?.denominator;
}
