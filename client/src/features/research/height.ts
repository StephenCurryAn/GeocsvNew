import type { Pack, View, Unit } from './pivot';
export function elevationModel(p: { pack: Pack; view: View }) {
  const { view: v, pack } = p;
  const values = pack.rows
    .map((u) => u[v.height])
    .filter((n) => typeof n === 'number' && Number.isFinite(n) && n > 0);
  const max = v.period !== undefined ? 100 : Math.max(0.0001, ...values);
  const bounds = pack.bounds;
  const lift = bounds
    ? Math.max(0.0001, Math.min(1000, Math.max(bounds[2] - bounds[0], bounds[3] - bounds[1]) * 245))
    : 215;
  return (u: Unit) =>
    v.solid && Number.isFinite(u[v.height]) ? (Math.max(0, u[v.height]) / max) * v.lift * lift : 0;
}
