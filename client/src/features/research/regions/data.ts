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
  mode: 'count' | 'rate';
  parameters: { per: number; includeBoundary: boolean; deduplicate: boolean };
  inputs: string[];
  steps: { id: string; op: string; inputs: Record<string, string> }[];
};
export type Tool = { id: string; name: string; version: number; definition: Definition };
export type Region = {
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
export const demoNames = [
  '长青',
  '西湖',
  '北岸',
  '云杉',
  '新桥',
  '学府',
  '东湖',
  '文苑',
  '临江',
  '星河',
  '南园',
  '滨海',
];
export const demoCounts = [3, 7, 4, 8, 5, 12, 6, 2, 4, 6, 3, 5];
const nodes = [
  [
    [50, 24],
    [149, 8],
    [238, 31],
    [322, 18],
    [417, 49],
  ],
  [
    [31, 94],
    [129, 107],
    [227, 85],
    [313, 116],
    [436, 125],
  ],
  [
    [9, 170],
    [144, 188],
    [216, 169],
    [335, 201],
    [409, 188],
  ],
  [
    [51, 240],
    [126, 268],
    [235, 245],
    [323, 270],
    [398, 242],
  ],
];
const pop = [32000, 98000, 54000, 40000, 65000, 120000, 75000, 50000, 42000, 55000, 35000, 75000];
export const areas = demoNames.map((name, i) => {
  const y = Math.floor(i / 4),
    x = i % 4;
  const poly = [nodes[y][x], nodes[y][x + 1], nodes[y + 1][x + 1], nodes[y + 1][x]];
  const code = String(i + 1).padStart(3, '0');
  const blend = (a: number, b: number) =>
    [0, 1].map(
      (d) => (1 - b) * ((1 - a) * poly[0][d] + a * poly[1][d]) + b * ((1 - a) * poly[3][d] + a * poly[2][d]),
    );
  const points = Array.from({ length: demoCounts[i] }, (_, j) =>
    blend(0.13 + ((j * 0.38 + i * 0.17) % 0.74), 0.15 + ((j * 0.27 + i * 0.13) % 0.68)),
  );
  return { name: name + '街道', code, population: pop[i], poly, points, center: blend(0.5, 0.5) };
});
export function demoFiles() {
  const xy = ([x, y]: number[]) => [+(118.61 + x / 1200).toFixed(6), +(32.2 - y / 1400).toFixed(6)];
  const boundaries = new File(
    [
      JSON.stringify({
        type: 'FeatureCollection',
        features: areas.map((a) => ({
          type: 'Feature',
          properties: { code: a.code, name: a.name },
          geometry: { type: 'Polygon', coordinates: [[...a.poly, a.poly[0]].reverse().map(xy)] },
        })),
      }),
    ],
    '街道边界.geojson',
  );
  const lines = areas.flatMap((a) =>
    a.points.map((p, i) => [a.code + '-' + (i + 1), ...xy(p), i % 2 ? '诊所' : '医院'].join(',')),
  );
  const points = new File(
    [['id,lon,lat,类别', ...lines, lines[0], 'X-01,118.62,32.2,医院'].join('\n')],
    '医疗机构.csv',
  );
  const population = new File(
    [['code,population', ...areas.map((a) => [a.code, a.population].join(','))].join('\n')],
    '常住人口.csv',
  );
  return { boundaries, points, population };
}
