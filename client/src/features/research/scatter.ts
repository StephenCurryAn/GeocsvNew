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
export { correlations } from '../../../../server/src/modules/research/shared/correlations.ts';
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
