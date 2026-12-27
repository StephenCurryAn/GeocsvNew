export const catalog = [
  ['clip', 'clipByArea', '相交线要素数', '条', ['areas', 'lines']],
  ['length', 'sumLength', '区内线长', 'km', ['clip']],
  ['density', 'divideByArea', '线网密度', 'km/km²', ['length', 'areas']],
  ['nearest', 'nearestDistance', '最近距离', 'km', ['areas', 'targets']],
  ['first', 'categoryShare', '基期分类占比', '%', ['areas', 'firstGrid']],
  ['last', 'categoryShare', '末期分类占比', '%', ['areas', 'lastGrid']],
  ['change', 'difference', '分类占比变化', '百分点', ['first', 'last']],
] as const;
export const roles = ['areas', 'lines', 'targets', 'firstGrid', 'lastGrid'];
export type Params = { category: number; ignore: number[] };
export type Plan = {
  mode: 'spatial';
  inputs: string[];
  steps: { id: string; op: string; inputs: Record<string, string> }[];
  parameters: Params;
};
export function spatialPlan(ids: string[], parameters: Params): Plan {
  if (!Array.isArray(ids) || !ids.length || ids.some((k) => !catalog.some(([id]) => id === k)))
    throw Error('请选择已注册的空间算子');
  const needed = new Set(ids);
  for (const [id, , , , inputs] of [...catalog].reverse())
    if (needed.has(id)) for (const key of inputs) needed.add(key);
  return {
    mode: 'spatial',
    inputs: roles.filter((k) => needed.has(k)),
    parameters,
    steps: catalog
      .filter(([id]) => needed.has(id))
      .map(([id, op, , , inputs]) => ({ id, op, inputs: Object.fromEntries(inputs.map((k) => [k, k])) })),
  };
}
