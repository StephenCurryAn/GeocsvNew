import { spatialPlan } from '../../../../server/src/modules/research/shared/spatialPlan.ts';

export const hints: Record<string, string> = {
  areas: '面 GeoJSON · 每个区域有唯一编码，名称可选。最多 40 MB。',
  lines: '线 GeoJSON · 例如道路、河流。请去掉重复线段。',
  targets: '点、线或面 GeoJSON · 例如医院或干道。要包含区外可能更近的目标。',
  firstGrid: '单波段分类 GeoTIFF · 选定的早期或唯一一期。',
  lastGrid: '单波段分类 GeoTIFF · 较晚一期。两期网格与类别口径须相同。',
};
export const selectedPlan = (chosen: string[]) =>
  chosen.length ? spatialPlan(chosen, { category: 7, ignore: [] }) : { inputs: [] as string[], steps: [] };

export function morphologyTerms(years?: readonly number[]) {
  const start = years?.[0] ? years[0] + ' 年' : '基期';
  const end = years?.[2] ? years[2] + ' 年' : '末期';
  return {
    base: start + '建成用地占比。只统计三期都有有效分类的像元。',
    edge: start + '每公顷有效面积内，建成与非建成格子之间的分界线有多长。只量相邻格子的共边，不量对角线。',
    road: '每平方公里有多少公里车行道路。按区域边界裁剪后，用区内总长度除以区域面积。',
    junction: '每平方公里有多少个路口。只计区域内部连接至少三个不同邻点的道路顶点，例如丁字路口。',
    distance: '从区域几何中心到最近国省道的直线距离。中心落在面外时改用内部代表点，区外道路也参与。',
    shareChange: end + '建成占比减去' + start + '占比。例如从 20% 到 35%，增加 15 个百分点。',
  };
}
