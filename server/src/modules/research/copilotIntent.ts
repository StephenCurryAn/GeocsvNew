import { statLabels, validBins, type BinMethod, type Statistic, type Bins } from './shared/grouping';
import { getLLMClient, isLLMConfigured } from '../../integrations/llm/client';
import { type Metric, type Axis } from './flowEngine';
import { availableFields, type DataField } from './fieldSchema';
import { semanticIntent } from './copilotSemantic';

export type Intent = {
  action: 'branch' | 'compare' | 'explain' | 'top';
  patch?: {
    k?: number;
    stat?: Statistic;
    row?: Axis;
    col?: Axis;
    metric?: Metric;
    rowBins?: Bins;
    colBins?: Bins;
  };
  filter?: { field: Metric; op: 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq'; value: number | string };
  clearFilters?: boolean;
  min?: number;
  base?: string;
  other?: string;
};
export type Current = {
  k: number;
  rowBins?: Bins;
  colBins?: Bins;
  stat: Statistic;
  row: Axis;
  col: Axis;
  metric: Metric;
};
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const member = (v: unknown, list: readonly string[]) => typeof v === 'string' && list.includes(v);
const keys = (v: Record<string, unknown>, allowed: string[]) =>
  Object.keys(v).every((k) => allowed.includes(k));
export function validIntent(v: unknown, extra?: DataField[]): v is Intent {
  const schema = availableFields(extra);
  const exists = (key: unknown, number = false) =>
    schema.some((f) => f.key === key && (!number || f.type === 'number'));
  if (
    !record(v) ||
    !keys(v, ['action', 'patch', 'filter', 'clearFilters', 'min', 'base', 'other']) ||
    !member(v.action, ['branch', 'compare', 'explain', 'top'])
  )
    return false;
  if (v.patch !== undefined) {
    const p = v.patch;
    if (
      !record(p) ||
      !Object.keys(p).length ||
      !keys(p, ['k', 'stat', 'row', 'col', 'metric', 'rowBins', 'colBins']) ||
      (p.rowBins !== undefined && !validBins(p.rowBins)) ||
      (p.colBins !== undefined && !validBins(p.colBins)) ||
      (p.k !== undefined && (typeof p.k !== 'number' || !Number.isInteger(p.k) || p.k < 2 || p.k > 10)) ||
      (p.stat !== undefined && !member(p.stat, Object.keys(statLabels))) ||
      (p.row !== undefined && !exists(p.row)) ||
      (p.col !== undefined && !exists(p.col)) ||
      (p.metric !== undefined && !exists(p.metric, true)) ||
      (p.row && p.row === p.col)
    )
      return false;
  }
  if (v.filter !== undefined) {
    const f = v.filter;
    if (
      !record(f) ||
      !keys(f, ['field', 'op', 'value']) ||
      !exists(f.field) ||
      !member(f.op, ['gt', 'gte', 'lt', 'lte', 'eq', 'neq']) ||
      (schema.find((s) => s.key === f.field)?.type === 'category'
        ? !['eq', 'neq'].includes(String(f.op)) || typeof f.value !== 'string' || f.value.length > 500
        : typeof f.value !== 'number' || !Number.isFinite(f.value))
    )
      return false;
  }
  if (v.clearFilters !== undefined && typeof v.clearFilters !== 'boolean') return false;
  if (v.min !== undefined && (!Number.isInteger(v.min) || Number(v.min) < 1 || Number(v.min) > 10000))
    return false;
  for (const k of ['base', 'other'])
    if (v[k] !== undefined && (typeof v[k] !== 'string' || !/^[A-Z]$/.test(v[k] as string))) return false;
  if (v.clearFilters && v.filter) return false;
  if (v.other !== undefined && (v.action !== 'compare' || !v.base)) return false;
  if (v.action !== 'branch' && (v.patch || v.filter || v.clearFilters || v.min)) return false;
  return v.action !== 'branch' || !!(v.patch || v.filter || v.clearFilters || v.min);
}
const fields: [RegExp, Metric][] = [
  [/建成占比净变化|占比变化|净变化|增长率|shareChange/i, 'shareChange'],
  [/边缘密度|边缘|edge/i, 'edge'],
  [/路口密度|交叉口|路口|junction/i, 'junction'],
  [/路网密度|道路密度|路网|road/i, 'road'],
  [/距国省道|距离|distance/i, 'distance'],
  [/建成占比|基期占比|base/i, 'base'],
];
const fieldOf = (s: string) => fields.find(([r]) => r.test(s))?.[1];
const unsupported = /因果|预测|SQL|脚本|代码|密钥|删除数据/i;
const fail = (): never => {
  throw Error('无法确定完整意图，请明确分组、统计方式、筛选条件或要比较的分支');
};

export function ruleIntent(question: string): Intent | null {
  const q = question
    .trim()
    .replace(/^(?:不要|除了)(?=(?:无路网|没有路网|路网(?:密度)?(?:为零|低于|高于|为0)))/, '排除')
    .replace(/[？?。！!]$/, '')
    .replace(/(?:公里[／/]平方公里|km[／/]km(?:²|2|\^2))/gi, '')
    .replace(/(?:为零的路网|路网密度(?:是|为|等于)零|路网密度(?:为|等于|是)0)/g, '无路网')
    .replace(/不小于|大于等于/g, '≥')
    .replace(/不大于|小于等于|不超过/g, '≤');
  if (!q || unsupported.test(q)) throw Error('当前工作流不支持该指标、年份或因果分析');
  if (
    /或者|但是|不要|别用|别改|不换|不想|不采用|取消中位|不改|不需要|不用|不使用|不要用|除了|不考虑|而非|一律|都改|所有分支/.test(
      q,
    )
  )
    return fail();
  if (
    (q.match(
      /(?:[<>]=?|[≥≤]|高于|低于|大于|小于|至少|最多|不足|超过|不超过|下限|上限)\s*(?:改成|改为|设为|为)?\s*-?\d+/g,
    )?.length || 0) > 1
  )
    return fail();
  if (/方差|众数|随机|分层抽样|显著性/.test(q)) return fail();
  if ((q.match(/-?\d+(?:\.\d+)?/g)?.length ?? 0) > 1 && /低于|高于|下限|上限|阈值/.test(q)) return fail();
  if (fields.filter(([re]) => re.test(q)).length > 1 && /低于|高于|大于|小于|下限|上限|阈值/.test(q))
    return fail();
  if (
    /^(?:对比|比较|对照|看看)(?:一下)?(?:前后|上一版和这一版|两次|两个版本|两条分支|两版)(?:的)?(?:差异|区别|结果|变化)?$/.test(
      q,
    )
  )
    return { action: 'compare' };
  if (/^(?:怎么|为啥|为什么)(?:会)?(?:变了|不同|差这么多|差这么大|不一样)$/.test(q))
    return { action: 'explain' };
  const base = q
    .match(/(?:基于|以|从|分支)\s*([A-Z])(?=\s|[，,。]|分支|上|的|开始|再|做|改|$)/i)?.[1]
    ?.toUpperCase();
  const letter = q.match(/(?:对比|比较|对照)\s*([A-Z])\s*(?:和|与|及|、|对|vs\.?|\/)\s*([A-Z])/i);
  const modifies =
    /改成|改为|设为|设置为|改用|换成|排除|去掉|剔除|过滤掉|恢复全部|取消筛选|中位数|四分位|三分位|自然断点|jenks|标准差|头尾断裂|等距|分位数/i.test(
      q,
    );
  if (letter && modifies) return fail();
  if (!modifies && !letter && /(?:定位|跟踪|追踪).+(?:街道|镇|乡)/.test(q))
    return { action: 'explain', ...(base ? { base } : {}) };
  if (letter) return { action: 'compare', base: letter[1].toUpperCase(), other: letter[2].toUpperCase() };
  if (modifies && /为何|为什么|最高组|最大组/.test(q)) return fail();
  if (!modifies && /解释|说明|为何|为什么/.test(q) && /差异|区别|结果|口径|前后|变化/.test(q))
    return { action: 'explain', ...(base ? { base } : {}) };
  if (/最高组|最大组|排名第一|最高的组/.test(q)) return { action: 'top', ...(base ? { base } : {}) };
  const intent: Intent = { action: 'branch', ...(base ? { base } : {}) };
  const patch: NonNullable<Intent['patch']> = {};
  const methods: [RegExp, BinMethod][] = [
    [/自然断点|fisher.?jenks|jenks/i, 'jenks'],
    [/标准差/, 'stddev'],
    [/头尾断裂|头尾分割|head.?tail/i, 'headtail'],
    [/等距/, 'equal'],
    [/分位数|分位法/, 'quantile'],
  ];
  const selectedMethods = methods.filter(([pattern]) => pattern.test(q));
  if (selectedMethods.length > 1) return fail();
  if (selectedMethods.length) {
    const method = selectedMethods[0][1];
    const rowOnly = /行(?:分组|分级|改|用|采用|按)/.test(q);
    const colOnly = /列(?:分组|分级|改|用|采用|按)/.test(q);
    if (!colOnly || rowOnly) patch.rowBins = { method };
    if (!rowOnly || colOnly) patch.colBins = { method };
  }
  const bins = [...q.matchAll(/(\d+|[一二三四五六七八九十]+)(?:分位|档|等分|组)/g)];
  if (bins.length > 1) return fail();
  if (bins.length) {
    const b = bins[0][1];
    patch.k = Number(b) || '零一二三四五六七八九十'.indexOf(b);
    if (patch.k < 2 || patch.k > 10) return fail();
  }
  const stats = Object.entries(statLabels).filter(
    ([, name]) =>
      q.includes(name) ||
      (name === '均值' && q.includes('平均值')) ||
      (name === '合计' && /总和|求和/.test(q)),
  );
  if (stats.length > 1) return fail();
  if (stats.length) patch.stat = stats[0][0] as Statistic;
  const roles = [
    ...q.matchAll(
      /(行维度|列维度|统计指标|统计值|行|列)\s*(?:改成|改为|设为|设置为|选择|用|为|[:：])?\s*([^，,、；;并]+?)(?=行维度|列维度|统计指标|统计值|[，,、；;并]|$)/g,
    ),
  ];
  for (const r of roles) {
    const f = fieldOf(r[2]);
    if (!f || (f === 'shareChange' && !r[1].startsWith('统计'))) return fail();
    if (r[1].startsWith('行')) patch.row = f as Axis;
    else if (r[1].startsWith('列')) patch.col = f as Axis;
    else patch.metric = f;
  }
  if (/恢复全部|保留全部|取消筛选|清除筛选|去掉筛选/.test(q)) intent.clearFilters = true;
  const f = fieldOf(q);
  const number = q.match(
    /(?:下限|上限|低于|小于|高于|大于|至少|不低于|不高于|超过|不足|阈值|改成|改为|>=|<=|>|<|≥|≤)\s*(?:改成|改为|设为|为|[:：])?\s*(-?\d+(?:\.\d+)?)/,
  );
  const removing = /去掉|排除|剔除|过滤掉/.test(q);
  if (/无路网|没有路网|路网为零|路网为0/.test(q) && removing)
    intent.filter = { field: 'road', op: 'gt', value: 0 };
  else if (number && /小样本|诊断|样本数/.test(q)) intent.min = Number(number[1]);
  else if (number && f && !roles.length) {
    let op: NonNullable<Intent['filter']>['op'];
    if (/下限|不低于|至少|>=|≥/.test(q)) op = 'gte';
    else if (/上限|不高于|<=|≤/.test(q)) op = 'lte';
    else if (/低于|小于|不足|</.test(q)) op = 'lt';
    else if (/高于|大于|超过|>/.test(q)) op = 'gt';
    else return fail();
    if (removing) op = ({ gt: 'lte', gte: 'lt', lt: 'gte', lte: 'gt' } as const)[op];
    intent.filter = { field: f, op, value: Number(number[1]) };
  }
  const rest = q.replace(/(?:去掉|排除|剔除|过滤掉)?无路网|没有路网|路网为零|路网为0/g, '');
  if (/诊断阈值|小样本阈值/.test(rest)) {
    const m = rest.match(/(?:改成|改为|调到|设为|阈值)\s*(\d+(?:\.\d+)?)/);
    if (m) intent.min = Number(m[1]);
  }
  if (
    /排除|去掉|剔除|过滤掉|至少|至多|低于|高于|大于|小于|上限|下限|[<>≥≤]/.test(q) &&
    !intent.filter &&
    !intent.clearFilters &&
    !intent.min
  )
    return fail();
  if (/阈值/.test(q) && !intent.min && !intent.filter) return fail();
  if (
    !roles.length &&
    !intent.filter &&
    /(?:改成|改为|切换到|切换至|统计|指标用|指标换成)/.test(q) &&
    fieldOf(q)
  )
    patch.metric = fieldOf(q);
  if (Object.keys(patch).length) intent.patch = patch;
  if (validIntent(intent)) return intent;
  return null;
}

export function dynamicIntent(q: string, schema: DataField[]): Intent | null {
  if (/SQL|脚本|密钥|删除|预测|因果|或者|并且|同时/.test(q)) return null;
  if (/不能|别用|除了/.test(q)) return null;
  const matched = schema.filter((f) => q.includes(f.label) || q.includes(f.key));
  if (
    !matched.length &&
    /^(?:改成|换成|改用|用)?(?:(?:[二三四五六七八九十]|10|[2-9])(?:分位|档|组)|中位数|均值|平均值|最小值|最大值|合计|求和|有效数|自然断点|标准差|头尾断裂|等距|分位数)(?:，比较同组成员)?[。？]?$/.test(
      q.trim(),
    )
  )
    return ruleIntent(q);
  if (!matched.length && /^(?:对比|比较|解释|最高组|定位最高组)/.test(q)) {
    const intent = ruleIntent(q);
    return intent && intent.action !== 'branch' ? intent : null;
  }
  if (!matched.length && /^(?:取消筛选，恢复全部样本|恢复全部样本)$/.test(q))
    return { action: 'branch', clearFilters: true };
  if (matched.length !== 1) return null;
  const f = matched[0];
  const op = q.match(
    /(不低于|不高于|大于等于|小于等于|不等于|高于|低于|大于|小于|等于|≥|≤|>|<|=)\s*(-?\d+(?:\.\d+)?|[^，,。？?\s]+)/,
  );
  if (op) {
    if (f.type === 'number' && !Number.isFinite(Number(op[2]))) return null;
    if (
      /且|并且|或者|同时/.test(q) ||
      /[<>≥≤]|高于|低于|大于|小于/.test(q.slice((op.index ?? 0) + op[0].length))
    )
      return null;
    const ops: Record<string, NonNullable<Intent['filter']>['op']> = {
      不低于: 'gte',
      不高于: 'lte',
      大于等于: 'gte',
      小于等于: 'lte',
      高于: 'gt',
      低于: 'lt',
      大于: 'gt',
      小于: 'lt',
      等于: 'eq',
      不等于: 'neq',
      '≥': 'gte',
      '≤': 'lte',
      '>': 'gt',
      '<': 'lt',
      '=': 'eq',
    };
    let operator = ops[op[1]];
    if (/不要|排除|去掉|剔除|过滤掉/.test(q)) {
      const inverse = { gt: 'lte', gte: 'lt', lt: 'gte', lte: 'gt', eq: 'neq', neq: 'eq' } as const;
      operator = inverse[operator];
    }
    const value = f.type === 'number' ? Number(op[2]) : op[2];
    const intent: Intent = { action: 'branch', filter: { field: f.key, op: operator, value } };
    if (/中位数|均值/.test(q)) intent.patch = { stat: q.includes('中位数') ? 'median' : 'mean' };
    return validIntent(intent, schema) ? intent : null;
  }
  if (f.type === 'number' && /统计|指标|均值|中位数/.test(q))
    return {
      action: 'branch',
      patch: {
        metric: f.key,
        ...(q.includes('中位数')
          ? { stat: 'median' as const }
          : q.includes('均值')
            ? { stat: 'mean' as const }
            : {}),
      },
    };
  return null;
}

export async function planIntent(
  question: string,
  current: Current,
  mode: 'auto' | 'local' | 'model',
  extra?: DataField[],
): Promise<{ intent: Intent; source: 'rules' | 'semantic' | 'model' }> {
  if (typeof question !== 'string' || !question.trim() || question.length > 500) throw Error('问题长度无效');
  if (!extra?.length && unsupported.test(question)) throw Error('当前工作流不支持该指标、年份或因果分析');
  if (mode !== 'model') {
    try {
      const local = extra?.length ? dynamicIntent(question, extra) : ruleIntent(question);
      if (local) return { intent: local, source: 'rules' };
      const semantic = extra?.length ? null : await semanticIntent(question);
      if (semantic) return { intent: semantic, source: 'semantic' };
      if (mode === 'local') return fail();
    } catch (error) {
      if (mode === 'local') throw error;
    }
  }
  if (!isLLMConfigured() || !process.env.LLM_PLANNER_MODEL?.trim()) throw Error('尚未配置可用的模型');
  try {
    const response = await getLLMClient().chat.completions.create(
      {
        model: process.env.LLM_PLANNER_MODEL.trim(),
        temperature: 0,
        max_tokens: 350,
        ...(/^https:\/\/api\.deepseek\.com(\/|$)/.test(process.env.LLM_BASE_URL || '')
          ? { thinking: { type: 'disabled' }, response_format: { type: 'json_object' as const } }
          : {}),
        messages: [
          {
            role: 'system',
            content:
              '解析工作流请求。返回扁平 JSON 对象，如 {"action":"branch","patch":{"stat":"median","k":4}}，不要加 intent 外层。过滤与改参统一使用 branch。字段值仅用 fields 中的 key。action 为 branch/compare/explain/top。patch 可包含 k(2至10),stat(mean/median/min/max/sum/count),row/col/metric,rowBins/colBins(可选 method 为 quantile/equal/jenks/stddev/headtail，zero 为布尔)，字段必须来自提供的 fields，metric 仅数值字段。filter 包含 field、op(gt/gte/lt/lte/eq/neq)、value，分类字段仅用 eq/neq。clearFilters 为布尔，min 为正整数，base/other 为分支大写字母。歧义或不支持返回空对象。不要执行任何操作。',
          },
          { role: 'user', content: JSON.stringify({ question, current, fields: availableFields(extra) }) },
        ],
      },
      { timeout: 26000, maxRetries: 0 },
    );
    const intent: unknown = JSON.parse(response.choices[0]?.message.content || '{}');
    if (!validIntent(intent, extra)) throw Error('模型返回的意图无效');
    return { intent, source: 'model' };
  } catch (error) {
    if (mode === 'auto') throw Error('云端暂不可用，本地未能确定完整意图。请明确字段与条件。');
    if ((error as { status?: number })?.status === 401) throw Error('模型鉴权失败，请检查模型 API 密钥');
    throw Error('模型解析失败或返回了无效意图，请检查配置或使用本地指令');
  }
}
