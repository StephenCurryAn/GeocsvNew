import Papa from 'papaparse';
export type RegionalConfig = {
  title: string;
  boundary: { code: string; name?: string };
  point: { id?: string; category?: string; categoryFilter?: string; x?: string; y?: string };
  population?: { code: string; value: string };
  includeBoundary: boolean;
  per: number;
  toolId?: string;
};
export type Definition = {
  mode: 'count' | 'rate' | 'spatial';
  parameters: {
    category?: number;
    ignore?: number[];
    per: number;
    includeBoundary: boolean;
    deduplicate: boolean;
  };
  inputs: string[];
  steps: { id: string; op: string; inputs: Record<string, string> }[];
};
export type Tool = { id: string; name: string; version: number; definition: Definition };
export type Region = {
  sample?: string;
  config: RegionalConfig;
  summary: Record<string, number>;
  categories: string[];
  categoryCount: number;
  plan: Definition;
};
export type RecordRow = {
  seq: number;
  pointId: string;
  unitCode: string;
  category: string;
  matchStatus: string;
  x: number;
  y: number;
  properties: Record<string, unknown>;
};
export async function api<T>(url = '', body?: unknown, signal?: AbortSignal): Promise<T> {
  const form = body instanceof FormData;
  const res = await fetch('/api/research/regions' + url, {
    signal,
    method: body ? 'POST' : 'GET',
    headers: body && !form ? { 'Content-Type': 'application/json' } : {},
    body: form ? body : JSON.stringify(body),
  });
  const result = await res.json().catch(() => ({ error: '请检查文件格式及大小（每份不超过 40 MB）' }));
  if (!res.ok) throw Error(result.error || '操作失败');
  return result;
}
export const runUrl = (id: string) => '?studio&run=' + encodeURIComponent(id);
export type Upload = { file: File; columns: string[]; sample: string[]; size: number; csv: boolean };
export async function parseFile(file: File, role: string): Promise<Upload> {
  if (file.size > 40 * 1024 * 1024) throw Error('单份文件不能超过 40 MB');
  const source = await file.text(),
    csv = /\.csv$/i.test(file.name);
  let rows: Record<string, unknown>[] = [];
  if (csv) {
    if (role === 'boundaries') throw Error('区域边界需要面 GeoJSON');
    const p = Papa.parse<Record<string, string>>(source, { header: true, skipEmptyLines: 'greedy' });
    if (p.errors.length) throw Error('请检查 CSV 文件的表头、分隔符和编码');
    rows = p.data;
  } else {
    if (role === 'population') throw Error('人口表需要 CSV');
    const data = JSON.parse(source);
    const features = data.type === 'FeatureCollection' ? data.features : [data];
    if (
      features.some(
        (f: GeoJSON.Feature) =>
          !(role === 'points' ? ['Point'] : ['Polygon', 'MultiPolygon']).includes(f.geometry?.type),
      )
    )
      throw Error(role === 'points' ? '请上传点图层' : '请上传面图层');
    rows = features.map((f: GeoJSON.Feature) => f.properties || {});
  }
  if (!rows.length) throw Error('文件中没有记录');
  const columns = Array.from(new Set(rows.slice(0, 200).flatMap(Object.keys)));
  return { file, columns, csv, sample: columns.map((k) => String(rows[0][k] ?? '')), size: rows.length };
}
export const roles: Record<string, string> = {
  areas: '区域边界',
  points: '点位',
  lines: '线网',
  targets: '目标要素',
  firstGrid: '基期栅格',
  lastGrid: '末期栅格',
  population: '人口表',
};
export const steps: Record<string, string> = {
  clip: '按区裁剪线网',
  length: '计算线长',
  density: '线网密度',
  nearest: '最近要素距离',
  first: '基期分类占比',
  last: '末期分类占比',
  change: '占比变化',
};
