import type { PoolClient } from 'pg';
import { builtinFields, type DataField } from './fieldSchema';
import { eventStats } from './shared/grouping';

type PublishedField = DataField & { origin?: Record<string, unknown> };
type Source = {
  fields?: PublishedField[];
  title?: string;
  mode?: string;
  generic?: boolean;
  boundary?: string;
  reference?: string;
  year?: number;
} | null;
function displayFields(source: Source) {
  const fields: PublishedField[] = [];
  for (const { key, label, unit, type, origin } of source?.fields ?? []) {
    if (key.startsWith('ids_')) continue;
    if (type === 'number') fields.push({ key, label, unit, type });
    // LISA maps need precomputed classes and test settings, never the inputs or source identifiers.
    else if (origin?.prop === 'cluster' || origin?.prop === 'quadrant') {
      const { prop, alpha, correction, title, globalI, globalP } = origin;
      const { contiguity, permutations, seed } = (origin.options ?? {}) as Record<string, unknown>;
      fields.push({
        key,
        label,
        unit,
        type,
        origin: {
          prop,
          alpha,
          correction,
          title,
          globalI,
          globalP,
          options: { contiguity, permutations, seed },
        },
      });
    }
  }
  if (!source?.generic)
    for (const f of builtinFields) if (!fields.some((i) => i.key === f.key)) fields.push(f);
  return fields;
}

export function publicStudy(source: Source, rows: { metrics: Record<string, unknown> }[]) {
  const fields = displayFields(source);
  if (!fields.some((f) => f.type === 'number') && rows.some((r) => typeof r.metrics.area === 'number'))
    fields.push({ key: 'area', label: '单元面积', unit: 'km²', type: 'number' });
  const visible = new Set(['area', ...fields.map((f) => f.key)]);
  const labels = new Set([
    'name',
    'code',
    'county',
    ...fields.filter((f) => f.type === 'category').map((f) => f.key),
  ]);
  return {
    readOnly: true,
    binding: {
      title: source?.title || '潍坊市 · 城市形态',
      mode: source?.mode,
      generic: source?.generic,
      boundary: source?.boundary === 'town' ? 'town' : undefined,
      reference: !!source?.reference,
      year: source?.year,
      fields,
    },
    rows: rows.map(({ metrics }) =>
      Object.fromEntries(
        Object.entries(metrics).filter(
          ([k, v]) =>
            (visible.has(k) && (typeof v === 'number' || v === null)) ||
            (labels.has(k) && (typeof v === 'string' || typeof v === 'number')) ||
            (k === 'anchor' && Array.isArray(v) && v.length === 2 && v.every(Number.isFinite)),
        ),
      ),
    ),
  };
}

// A public scene must be reproducible from its public study projection.
export async function supportedScene(db: PoolClient, slug: string) {
  const { rows } = await db.query(
    `select shot->'plan' as plan,r.binding from geocsv_story_apps a,
  lateral jsonb_array_elements(a.chapters) c, lateral unnest(array[c->'snapshot',c->'peer']) shot,
  geocsv_research_runs r where a.slug=$1 and r.id::text=shot->>'run'`,
    [slug],
  );
  return rows.every(({ plan, binding }) => {
    if (!plan) return false;
    const fields = new Set(displayFields(binding).map((f) => f.key));
    return (
      !eventStats.includes(plan.stat) &&
      [plan.row, plan.col, plan.metric].every((k) => k === '__all' || fields.has(k))
    );
  });
}
