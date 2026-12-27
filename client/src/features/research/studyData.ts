import type { Pack, Unit } from './pivot';
import type { Binding } from './Library';
export type Run = {
  readOnly?: boolean;
  status: 'idle' | 'running' | 'failed' | 'succeeded' | 'cancelled';
  canCancel?: boolean;
  phase?: 'computing' | 'committing' | 'cancelling';
  createdAt?: string;
  completedAt?: string;
  progress: number;
  rows?: Unit[];
  binding?: Binding;
  geometryKey?: string;
  error?: string;
  runId?: string;
};
export type Dataset = { run: Run; pack: Pack };
const shapes = new Map<string, Promise<Pick<Pack, 'features' | 'bounds'>>>();
const runs = new Map<string, Promise<Dataset>>();
export async function getJson<T>(url: string, options?: RequestInit): Promise<T> {
  const r = await fetch(url, options);
  if (!r.ok) throw Error((await r.json().catch(() => null))?.error || '未能读取研究数据');
  return r.json();
}
function geometry(key: string) {
  let job = shapes.get(key);
  if (!job) {
    job = getJson<{ bounds: number[]; shapes: [string, Pack['features'][number]['geometry']][] }>(
      '/api/research/geometry/' + key,
    )
      .then(({ bounds, shapes }) => ({
        bounds,
        features: shapes.map(([code, geometry]) => ({
          type: 'Feature' as const,
          geometry,
          properties: { code },
        })),
      }))
      .catch((e) => {
        shapes.delete(key);
        throw e;
      });
    if (shapes.size >= 6) shapes.delete(shapes.keys().next().value!);
    shapes.set(key, job);
  }
  return job;
}
export async function packFor(run: Run): Promise<Pack> {
  const { binding: b, rows, geometryKey, runId } = run;
  if (!rows || !runId) throw Error('运行未完成');
  if (!geometryKey) {
    const seed = await getJson<Pack>('/research/units.json');
    const metrics = new Map(rows.map((r) => [r.code, r]));
    if (
      b?.archivedFrom &&
      (metrics.size !== seed.rows.length || seed.rows.some((row) => !metrics.has(row.code)))
    )
      throw Error('归档的街镇编码与当前底图不一致，请从数据集库重新绑定。');
    return { ...seed, rows: seed.rows.map((u) => ({ ...u, ...metrics.get(u.code), anchor: u.anchor })) };
  }
  const { features, bounds } = await geometry(geometryKey);
  if (rows.length !== features.length) throw Error('边界与研究版本不一致');
  return {
    rows,
    features,
    bounds: b?.boundary === 'town' || b?.reference ? undefined : bounds,
    version: runId,
    roads: b?.roads !== 'osm' ? b?.roads : undefined,
    regionId: b?.mode === 'region' ? (b.project?.root ?? runId) : undefined,
  };
}
// Start the request while the studio bundle is loading. Reuse it under StrictMode.
let warm: { id: string; promise: Promise<Dataset | undefined> } | undefined;
export function warmStudy(id: string) {
  warm = { id, promise: study(id).catch(() => undefined) };
}
export function warmed(id: string) {
  return warm?.id === id ? warm.promise : undefined;
}
export function study(id: string) {
  let job = runs.get(id);
  if (!job) {
    job = getJson<Run>('/api/research/status?excludeGeometry=1&id=' + encodeURIComponent(id))
      .then(async (run) => ({ run, pack: await packFor(run) }))
      .catch((e) => {
        runs.delete(id);
        throw e;
      });
    if (runs.size >= 7) runs.delete(runs.keys().next().value!);
    runs.set(id, job);
  }
  return job;
}
