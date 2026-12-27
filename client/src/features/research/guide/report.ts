import { type Report, type Plan } from './guideData';
import type { Preview } from './prepare';
import type { Comparison } from './observations';
import type { Outcome } from './guideRun';
import { comparisons } from './stepChoices';

export function makeReport(
  plan: Plan,
  files: string[],
  notes: string[],
  projects: Outcome[],
  data?: Preview,
  results?: Comparison,
): Report {
  const scope = plan.design?.intent;
  const lines = [
    [scope?.region || '未指定地区', scope?.scale || '未指定尺度', scope?.period || '未指定时段'].join(' · '),
    '输入文件　' + (files.join('、') || '内置数据'),
    plan.table
      ? plan.table.methods.map((m) => comparisons[m].name).join('、')
      : plan.steps
          .filter((s) => s.enabled)
          .map((s) => s.label)
          .join(' → '),
    ...notes,
  ];
  const setup = lines.splice(1);
  if (data && results && plan.table) {
    setup.push(data.rules);
    for (const d of data.details)
      setup.push(
        d.name +
          '（' +
          d.unit +
          '）← ' +
          d.source +
          ' / ' +
          d.field +
          ' · ' +
          d.policy +
          ' · 原始 ' +
          d.n +
          ' 行，缺失 ' +
          d.blank +
          '，非数值 ' +
          d.nonNumeric +
          '，重复 ' +
          d.duplicates +
          ' 组，排除重复 ' +
          d.omitted +
          ' 行，无效标识 ' +
          d.invalid +
          '，范围外 ' +
          d.outside +
          '，有效键 ' +
          d.usable +
          (d.gaps === undefined ? '' : '，整表缺少 ' + d.gaps + ' 个时段'),
      );
    for (const r of results) {
      lines.push('', r.left + ' 与 ' + r.right + ' · 有效 ' + r.n + ' 行 · 排除 ' + r.missing + ' 行');
      for (const k of plan.table.methods)
        lines.push(
          comparisons[k].name +
            '　' +
            (r.values[k]?.toFixed(3) ?? (r.n < 3 ? '有效行数不足 3' : '列恒定或系数未定义')),
        );
    }
    lines.push('仅描述所选样本，未检验显著性，不推断因果。');
  }
  for (const p of projects) lines.push(p.label + '　' + (p.stats || ''));
  return {
    id: crypto.randomUUID(),
    title: plan.title || '研究结果',
    created: new Date().toISOString(),
    report: [...lines, '', '输入与处理记录', ...setup].join('\n'),
    projects: [...new Set(projects.map((p) => p.runId))],
  };
}
