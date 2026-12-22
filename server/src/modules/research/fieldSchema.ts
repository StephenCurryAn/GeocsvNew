import { createHash } from 'node:crypto';
export type DataField = { key: string; label: string; type: 'number' | 'category'; unit?: string };
export const builtinFields: DataField[] = [
  { key: 'base', label: '建成占比', type: 'number', unit: '%' },
  { key: 'edge', label: '建成边缘密度', type: 'number', unit: 'm/ha' },
  { key: 'road', label: '路网密度', type: 'number', unit: 'km/km²' },
  { key: 'junction', label: '路口密度', type: 'number', unit: '个/km²' },
  { key: 'distance', label: '距国省道', type: 'number', unit: 'km' },
  { key: 'shareChange', label: '建成占比净变化', type: 'number', unit: '百分点' },
];
export function schemaForColumns(headers: string[], samples: Record<string, string>[]): DataField[] {
  const hasBuiltins = builtinFields.every((f) => headers.includes(f.key));
  return headers.map((label) => {
    const builtin = hasBuiltins ? builtinFields.find((f) => f.key === label) : undefined;
    if (builtin) return { ...builtin };
    const values = samples.map((r) => String(r[label] ?? '').trim()).filter(Boolean);
    const type = values.length > 0 && values.every((v) => Number.isFinite(Number(v))) ? 'number' : 'category';
    return { key: 'extra_' + createHash('sha256').update(label).digest('hex').slice(0, 16), label, type };
  });
}
export function validSchema(fields: unknown): fields is DataField[] {
  if (!Array.isArray(fields) || fields.length > 256) return false;
  const seen = new Set<string>();
  return fields.every((f) => {
    if (!f || typeof f !== 'object' || typeof f.key !== 'string' || seen.has(f.key)) return false;
    const builtin = builtinFields.find((b) => b.key === f.key);
    if (builtin) {
      if (f.type !== builtin.type || f.label !== builtin.label || f.unit !== builtin.unit) return false;
    } else if (
      !/^extra_[a-f0-9]{16}$/.test(f.key) ||
      typeof f.label !== 'string' ||
      !f.label.length ||
      f.label.length > 200 ||
      !['number', 'category'].includes(f.type) ||
      (f.unit !== undefined && (typeof f.unit !== 'string' || f.unit.length > 40))
    )
      return false;
    seen.add(f.key);
    return true;
  });
}
export function availableFields(extra: unknown): DataField[] {
  return validSchema(extra) && extra.length ? extra : builtinFields;
}
export function fieldValue(raw: unknown, type: DataField['type']): number | string | null {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  if (type === 'category') return s;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
