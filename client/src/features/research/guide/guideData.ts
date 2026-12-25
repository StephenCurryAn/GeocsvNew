export const roles = {
  areas: '统计单元边界',
  points: '事件或设施点位',
  lines: '线网',
  firstGrid: '基期分类栅格',
  lastGrid: '末期分类栅格',
  population: '人口表',
  eventTable: '业务事件表',
  parentAreas: '上级统计单元边界',
  ledger: '征地批次台账 wf.csv',
  townUnits: '122 街镇与形态快照',
  villageUnits: '9,343 村居与形态快照',
} as const;
export const steps = {
  count: '点位归属与分类计数',
  rate: '人口标准化',
  density: '线网裁剪与密度',
  change: '分类占比与变化',
  join: '按空间单元合并指标',
  lisa: 'Moran / LISA 集聚检验',
  correlation: 'Pearson / Spearman 相关探索',
  eventMatch: '事件表按编码挂接',
  rollup: '按批次键上卷去重',
  audit: '匹配质量与漏配偏态审计',
  scaleCompare: '全量与同源双尺度相关对照',
} as const;
export type Role = keyof typeof roles;
export type Step = keyof typeof steps;
export type Plan = {
  title: string;
  domain: 'chicago' | 'weifang' | 'custom';
  roles: { id: Role; label: string; builtin: boolean }[];
  steps: { id: Step; label: string; enabled: boolean }[];
  alternatives: { id: string; label: string; n?: number }[];
  selection: string[];
  year?: number;
  source: 'model' | 'bge' | 'rules' | 'template';
  note: string;
};
export type Template = { id: string; name: string; plan: Plan };
export function requiredRoles(ids: Step[]): Role[] {
  const r: Role[] = ['areas'];
  if (ids.includes('count') || ids.includes('rate')) r.push('points');
  if (ids.includes('eventMatch')) r.push('eventTable');
  if (ids.includes('rollup')) r.push('parentAreas');
  if (ids.includes('rate')) r.push('population');
  if (ids.includes('density')) r.push('lines');
  if (ids.includes('change')) r.push('firstGrid', 'lastGrid');
  return r;
}
export function updateSteps(plan: Plan, id: Step, enabled: boolean): Plan {
  const set = new Set(plan.steps.filter((s) => s.enabled).map((s) => s.id));
  if (enabled) set.add(id);
  else set.delete(id);
  if (id === 'scaleCompare' && enabled) set.add('rollup');
  if (id === 'eventMatch' && !enabled) {
    set.delete('rollup');
    set.delete('scaleCompare');
  }
  if (id === 'rollup' && !enabled) set.delete('scaleCompare');
  if (['eventMatch', 'rollup', 'scaleCompare'].includes(id) && enabled) {
    set.delete('count');
    set.delete('rate');
  }
  if ((id === 'count' || id === 'rate') && enabled) {
    set.delete('eventMatch');
    set.delete('rollup');
    set.delete('audit');
    set.delete('scaleCompare');
  }
  if (set.has('rate')) set.add('count');
  if (!set.has('count')) set.delete('rate');
  if (set.has('rollup')) set.add('eventMatch');
  if (set.has('scaleCompare')) set.add('rollup');
  if (set.has('eventMatch')) set.add('audit');
  if (!set.has('eventMatch')) {
    set.delete('rollup');
    set.delete('scaleCompare');
    set.delete('audit');
  }
  if (!set.has('count') && !set.has('density') && !set.has('change') && !set.has('eventMatch')) {
    set.delete('lisa');
    set.delete('correlation');
    set.delete('join');
  }
  const multi = ['count', 'density', 'change', 'eventMatch'].filter((k) => set.has(k as Step)).length > 1;
  if (multi) set.add('join');
  else set.delete('join');
  const ids = Object.keys(steps) as Step[];
  return {
    ...plan,
    steps: ids.filter((k) => set.has(k)).map((k) => ({ id: k, label: steps[k], enabled: true })),
    roles: requiredRoles([...set]).map((k) => ({
      id: k,
      label: roles[k],
      builtin: plan.domain !== 'custom',
    })),
  };
}
export async function request<T>(url: string, body?: unknown): Promise<T> {
  const form = body instanceof FormData;
  const response = await fetch('/api/research/regions' + url, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined || form ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : form ? body : JSON.stringify(body),
  });
  const json = await response.json().catch(() => ({ error: '服务未返回有效结果' }));
  if (!response.ok) throw Error(json.error || '操作失败');
  return json as T;
}
export const runLink = (id: string, lisa = false) =>
  '?studio&run=' + encodeURIComponent(id) + '&data' + (lisa ? '&lisa' : '');
