import { fields, type Plan, type Unit } from '../pivot.ts';
import { getCell, type Output, type Graph, type Branch, params } from './model.ts';

export function conditions(graph: Graph, branch: Branch) {
  const descriptions: string[] = [];
  let step = graph.nodes.find((s) => s.id === branch.parent);
  while (step?.kind === 'filter') {
    descriptions.unshift(params(step));
    const parent = step.parent;
    step = graph.nodes.find((n) => n.id === parent);
  }
  return descriptions;
}
export type Idea = {
  title: string;
  why: string;
  question: string;
  kind: 'bins' | 'stat' | 'road' | 'alert' | 'top';
};
export function ideas(
  rows: Unit[],
  focus: Unit,
  plan: Plan,
  out: Output,
  min: number | undefined,
  filtered: boolean,
): Idea[] {
  const bins = plan.k === 3 ? '四分位' : '三分位';
  const stat = plan.stat === 'mean' ? '中位数' : '均值';
  const cell = getCell(out, focus.code);
  const codes = new Set(out.cells?.flatMap((c) => c.codes));
  const included = rows.filter((r) => codes.has(r.code));
  const zero = included.filter((r) => r.road === 0).length;
  const low = included.filter((r) => r.road < 1).length;
  const choices: Idea[] = [];
  if (filtered)
    choices.push({
      kind: 'road',
      title: '恢复所有样本，结论有变化吗？',
      why: '当前保留 ' + out.count + ' / ' + rows.length + ' 个单元',
      question: '取消筛选，恢复全部样本',
    });
  if (!included.length) return choices;
  if (cell)
    choices.push({
      kind: 'bins',
      title: '换成' + bins + '，同组成员会变吗？',
      why:
        focus.name +
        '所在格有 ' +
        cell.codes.length +
        ' 个样本' +
        (min && cell.codes.length < min ? '，低于阈值 ' + min : ''),
      question: '改成' + bins + '，比较同组成员',
    });
  if (!filtered && low > 0 && low < included.length)
    choices.push({
      kind: 'road',
      title: '剔除低路网密度单元，再算中位数',
      why:
        low +
        ' 个单元低于 1 km/km²' +
        (zero ? '，其中 ' + zero + ' 个为零' : '，将保留 ' + (included.length - low) + ' 个'),
      question: '排除路网密度低于 1 的街镇，再用中位数算一次',
    });
  else if (!filtered && zero > 0 && zero < included.length)
    choices.push({
      kind: 'road',
      title: '排除无路网单元后再计算',
      why: '路网密度为零的单元有 ' + zero + ' 个',
      question: '去掉无路网的单元再算一次',
    });
  const values = new Map(included.map((r) => [r.code, r[plan.metric]]));
  const gaps = (out.cells || []).map((c) => {
    const v = c.codes.map((code) => values.get(code)!).sort((a, b) => a - b);
    return Math.abs(
      v.reduce((a, b) => a + b, 0) / v.length -
        (v[Math.floor(v.length / 2)] + v[Math.floor((v.length - 1) / 2)]) / 2,
    );
  });
  const gap = Math.max(...gaps);
  if (gap > 0.005)
    choices.push({
      kind: 'stat',
      title: '保持分组，用' + stat + '检验极端值影响',
      why: '各组均值与中位数最大相差 ' + gap.toFixed(2) + ' ' + fields[plan.metric][1],
      question: '改用' + stat + '重算',
    });
  if (min && out.cells?.length) {
    const next = min === 5 ? 3 : 5;
    choices.push({
      kind: 'alert',
      title: '把小样本阈值调到 ' + next + '，哪些格需复核？',
      why: out.cells.filter((c) => c.codes.length < min).length + ' 个格的样本数小于 ' + min,
      question: '把小样本阈值改为 ' + next + '，重新诊断',
    });
  }
  choices.push({
    kind: 'top',
    title: '哪些单元属于最高组？',
    why: '在 ' + (out.cells?.length ?? 0) + ' 个非空格中定位',
    question: '定位最高组',
  });
  return choices.slice(0, 4);
}
