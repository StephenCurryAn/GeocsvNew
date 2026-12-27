import {
  describe,
  readIntent,
  requiredRoles,
  steps,
  roles,
  type Step,
  type Plan,
  type Role,
  type Design,
} from '../../../../../server/src/modules/research/shared/guide.ts';
export * from '../../../../../server/src/modules/research/shared/guide.ts';
export type Template = { id: string; name: string; plan: Plan };
// A control edits the current proposal. Only the composer creates a new turn.
export function adjustPlan(
  plan: Plan,
  action: 'first' | 'change' | 'count' | 'rate' | 'lisa' | 'batch' | 'total' | 'records',
): Plan {
  const intent = readIntent(plan.design?.intent);
  let next = plan;
  if (action === 'batch' || action === 'total' || action === 'records') intent.measure = action;
  else if (action === 'count' || action === 'rate') {
    intent.populationPair = false;
    next = updateSteps(plan, 'rate', action === 'rate');
    if (!next.steps.some((s) => s.id === 'join')) next = updateSteps(next, 'correlation', false);
  } else {
    next = updateSteps(plan, action, true);
    if (action === 'first' && (intent.period.match(/\d{4}/g)?.length ?? 0) > 1) intent.period = '';
  }
  return withDesign(plan, next, describe(next, intent));
}
export function updateSteps(plan: Plan, id: Step, enabled: boolean): Plan {
  const set = new Set(plan.steps.filter((s) => s.enabled).map((s) => s.id));
  if (enabled) set.add(id);
  else set.delete(id);
  if (enabled && id === 'first') set.delete('change');
  if (enabled && id === 'change') set.delete('first');
  if (!enabled && id === 'count') set.delete('rate');
  if (id === 'scaleCompare' && enabled) {
    set.add('rollup');
    set.delete('correlation');
  }
  if (id === 'correlation' && enabled) set.delete('scaleCompare');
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
  if (
    !set.has('count') &&
    !set.has('density') &&
    !set.has('first') &&
    !set.has('change') &&
    !set.has('eventMatch')
  ) {
    set.delete('lisa');
    set.delete('correlation');
    set.delete('join');
  }
  const multi =
    ['count', 'density', 'first', 'change', 'eventMatch'].filter((k) => set.has(k as Step)).length > 1;
  if (multi) set.add('join');
  else set.delete('join');
  const ids = Object.keys(steps) as Step[];
  const next = {
    ...plan,
    steps: ids.filter((k) => set.has(k)).map((k) => ({ id: k, label: steps[k], enabled: true })),
    roles: requiredRoles([...set]).map((k) => ({
      id: k,
      label: roles[k],
      builtin: plan.domain !== 'custom',
    })),
  };
  const design = describe(next, readIntent(plan.design?.intent));
  return withDesign(plan, next, design);
}
function withDesign(plan: Plan, next: Plan, design: Design): Plan {
  const previous = [plan.design?.intent.region, plan.design?.metrics.map((m) => m.name).join('与')]
    .filter(Boolean)
    .join(' · ')
    .slice(0, 80);
  if (plan.domain === 'custom' && previous === plan.title && design.metrics.length)
    next = {
      ...next,
      title: [design.intent.region, design.metrics.map((m) => m.name).join('与')]
        .filter(Boolean)
        .join(' · ')
        .slice(0, 80),
    };
  return { ...next, design };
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

export const plannerInput = 'geocsv.planner.input';
export function openPlanner(question = '', runId?: string) {
  sessionStorage.setItem(plannerInput, question.trim());
  location.assign('?studio&planner' + (runId ? '&run=' + encodeURIComponent(runId) : ''));
}
export type Turn = { question: string; plan: Plan };
export type Chat = { id: string; turns: Turn[] };
export const stepHelp: Record<Step, string> = {
  count: '将点位落入边界，统计单元内的点数与密度。边界线上和未归属的点不计入。',
  rate: '按区域编码匹配人口表，按每万人标准化。检查人口为零或缺失的单元。',
  eventMatch: '用区域编码连接台账和边界，同时保留去重批次数与命中行数。',
  audit: '核查空键、未命中和部分命中，检查漏配是否集中在特定区域。',
  rollup: '按上级编码分别计算全量和子级命中样本，同一事件在同一上级只计一次。',
  density: '裁剪到各单元，在当地 UTM 投影下求线长并除以面积。',
  first: '按单元统计目标类别像元比例。排除无效值与指定类别，单期不能判断扩张。',
  change: '分别计算两期有效像元中的目标类别占比，末期减基期，保留正负变化。',
  join: '核对边界与单元编码，在同一统计单元上配对各来源指标。',
  correlation: '只用 X 和 Y 都有效的单元，分别检验线性与单调关系。报告有效样本数、r 与 ρ。',
  scaleCompare: '对照子级、上级全量和上级同源样本中的相关系数。',
  lisa: '对首个指标做 Queen 邻接检验，9,999 次置换，BH 校正，显著性水平 0.05。',
};

export function requirements(id: Role, d?: Design): string {
  const i = d?.intent;
  const sources: Record<Role, string> = {
    areas: '面 GeoJSON · 唯一区域编码、名称、WGS84 边界。建议向当地自然资源或民政部门核实区划版本。',
    parentAreas: '面 GeoJSON · 上级编码、名称和对照指标。与子级使用同版区划。',
    eventTable:
      'CSV · ' +
      (i?.event === '征地'
        ? '征地批次号、区域编码、批准日期。可查当地自然资源部门的征地公告或审批台账。'
        : '事件主键、区域编码、日期。可从业务登记台账导出。') +
      '请先筛选研究期，跨单元拆行。',
    firstGrid:
      '单波段投影 GeoTIFF · ' +
      (i?.cover || '目标类别') +
      '编码、年份、投影与 NoData。建议查土地调查成果或公开土地覆被产品（如 CLCD），按图例核实类别。',
    lastGrid: '单波段投影 GeoTIFF · 末期分类栅格。与基期使用相同分类体系、投影、网格、分辨率和范围。',
    points:
      '点 GeoJSON 或 CSV · ' +
      (i?.point || '点位') +
      '编号、类别、经纬度。可查主管部门名录或开放 POI，先去重并核实年份。',
    lines:
      '线 GeoJSON · ' + (i?.line || '线网') + '几何与类型。可查专项普查或 OpenStreetMap，先筛选线类并去重。',
    population: 'CSV · 区域编码、常住人口。可查同年人口普查或统计年鉴。',
    ledger: '内置台账 · 批次键、年度与县镇村名称。',
    villageUnits: '内置村居边界、上级编码与形态指标。',
    townUnits: '内置街镇边界、区域编码与形态指标。',
  };
  return sources[id];
}
export type Asset = {
  id: string;
  name: string;
  kind: string;
  builtin?: boolean;
  fields: string[];
  version: number;
  bytes: number;
};
export function candidates(assets: Asset[], id: Role, region = '') {
  const kind: Partial<Record<Role, string>> = {
    areas: 'boundary',
    parentAreas: 'boundary',
    lines: 'roads',
    firstGrid: 'raster',
    lastGrid: 'raster',
    eventTable: 'table',
    population: 'table',
    points: 'table',
  };
  const city = region.replace(/市$/, '');
  const score = (a: Asset) =>
    Number(!!city && a.name.includes(city)) * 2 + Number(a.fields.some((f) => /编码|code|id/i.test(f)));
  return assets
    .filter(
      (a) =>
        !a.builtin &&
        kind[id] === a.kind &&
        (id !== 'points' || a.fields.some((f) => /经度|^x$|^lon|^lng/i.test(f))),
    )
    .sort((a, b) => score(b) - score(a));
}
