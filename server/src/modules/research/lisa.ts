export type Local = {
  id: string;
  p: number | null;
  i: number | null;
  neighbor_count: number;
  quadrant: string | null;
};
export function classify(local: Local[], alpha: number, correction: string) {
  if (![0.01, 0.05, 0.1].includes(alpha) || !['raw', 'bh'].includes(correction))
    throw Error('显著性参数无效');
  const valid = local
    .filter((r) => r.neighbor_count > 0 && r.p !== null && Number.isFinite(r.p))
    .sort((a, b) => a.p! - b.p!);
  const adjusted = new Map<string, number>();
  let q = 1;
  for (let i = valid.length - 1; i >= 0; i--) {
    q = Math.min(q, (valid[i].p! * valid.length) / (i + 1));
    adjusted.set(valid[i].id, q);
  }
  return local.map((r) => {
    const bh = adjusted.get(r.id) ?? null;
    const p = correction === 'bh' ? bh : r.p;
    const cluster = !r.neighbor_count
      ? '孤岛'
      : p === null
        ? '未检验'
        : p <= alpha && r.quadrant
          ? r.quadrant
          : '不显著';
    return { ...r, bh, cluster };
  });
}
