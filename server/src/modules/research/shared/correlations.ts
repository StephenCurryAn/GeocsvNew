function pearson(x: number[], y: number[]): number | null {
  // Rounding in the mean can otherwise turn a constant decimal column into a spurious correlation.
  if (x.length < 2 || x.every((v) => v === x[0]) || y.every((v) => v === y[0])) return null;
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
  for (let i = 0; i < ordered.length;) {
    let j = i + 1;
    while (j < ordered.length && ordered[j].v === ordered[i].v) j++;
    for (let k = i; k < j; k++) result[ordered[k].i] = (i + 1 + j) / 2;
    i = j;
  }
  return result;
}
export function correlations(
  pairs: { x: number; y: number }[],
  methods: readonly ('pearson' | 'spearman')[] = ['pearson', 'spearman'],
) {
  const x = pairs.map((p) => p.x),
    y = pairs.map((p) => p.y);
  return {
    pearson: methods.includes('pearson') ? pearson(x, y) : null,
    spearman: methods.includes('spearman') ? pearson(ranks(x), ranks(y)) : null,
  };
}
