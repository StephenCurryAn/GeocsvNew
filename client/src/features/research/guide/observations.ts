import { correlations } from '../../../../../server/src/modules/research/shared/correlations.ts';
import { pairOptions, type TableStudy } from './guideData.ts';

export type ColumnSelection = { key: string; values: string[] };
export function selectedPairs(t: TableStudy) {
  return pairOptions(t.variables).filter((pair) => t.pairs.includes(pair.id));
}
export function selectedVariables(t: TableStudy) {
  const used = new Set(selectedPairs(t).flatMap((p) => [p.left, p.right]));
  return t.variables.filter((v) => used.has(v));
}
export function initialColumns(t: TableStudy, cols: string[]): ColumnSelection {
  const match = (name: string) => cols.find((c) => c.trim().toLowerCase() === name.toLowerCase()) ?? '';
  return {
    key: cols.find((c) => /^(日期|时间|年月|年份|编号|区域编码|date|id|year|time)$/i.test(c.trim())) ?? '',
    values: t.variables.map(match),
  };
}
export function checkColumns(t: TableStudy, c: ColumnSelection) {
  const values = selectedVariables(t).map((v) => c.values[t.variables.indexOf(v)]);
  if (!c.key) return '请选择一列用来区分每行，例如日期或区域编号';
  if (values.some((v) => !v)) return '请为已选指标指定对应的数值列';
  if (new Set([c.key, ...values]).size !== values.length + 1) return '行标识和各项指标需要使用不同的列';
  return '';
}
function number(value: string | undefined) {
  const v = value?.trim();
  if (!v || !/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(v)) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
export function compareRows(t: TableStudy, c: ColumnSelection, rows: Record<string, string>[]) {
  const issue = checkColumns(t, c);
  if (issue) throw Error(issue);
  const keys = new Set<string>();
  for (const row of rows) {
    const id = row[c.key]?.trim();
    if (!id || keys.has(id))
      throw Error('行标识有空值或重复。请先整理为每个观测对象一行，多个站点可用日期与站点组成唯一编号。');
    keys.add(id);
  }
  const field = (v: string) => c.values[t.variables.indexOf(v)];
  return selectedPairs(t).map(({ id, left, right }) => {
    const xKey = field(left),
      yKey = field(right);
    const pairs = rows.flatMap((row) => {
      const x = number(row[xKey]),
        y = number(row[yKey]);
      return x === null || y === null ? [] : [{ x, y }];
    });
    const values = pairs.length >= 3 ? correlations(pairs, t.methods) : { pearson: null, spearman: null };
    return { id, left, right, xKey, yKey, n: pairs.length, missing: rows.length - pairs.length, values };
  });
}
export type Comparison = ReturnType<typeof compareRows>;
