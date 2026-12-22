import { getLLMClient, isLLMConfigured } from '../../integrations/llm/client';
import { metrics, type Metric, type Axis } from './flowEngine';
import { semanticIntent } from './copilotSemantic';

export type Intent = {
  action: 'branch' | 'compare' | 'explain' | 'top';
  patch?: { k?: 3 | 4; stat?: 'mean' | 'median'; row?: Axis; col?: Axis; metric?: Metric };
  filter?: { field: Metric; op: 'gt' | 'gte' | 'lt' | 'lte'; value: number };
  clearFilters?: boolean;
  min?: number;
  base?: string;
  other?: string;
};
export type Current = { k: 3 | 4; stat: 'mean' | 'median'; row: Axis; col: Axis; metric: Metric };
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const member = (v: unknown, list: readonly string[]) => typeof v === 'string' && list.includes(v);
const axis = (v: unknown) =>
  member(
    v,
    metrics.filter((m) => m !== 'shareChange'),
  );
const keys = (v: Record<string, unknown>, allowed: string[]) =>
  Object.keys(v).every((k) => allowed.includes(k));
export function validIntent(v: unknown): v is Intent {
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
      !keys(p, ['k', 'stat', 'row', 'col', 'metric']) ||
      (p.k !== undefined && p.k !== 3 && p.k !== 4) ||
      (p.stat !== undefined && !member(p.stat, ['mean', 'median'])) ||
      (p.row !== undefined && !axis(p.row)) ||
      (p.col !== undefined && !axis(p.col)) ||
      (p.metric !== undefined && !member(p.metric, metrics)) ||
      (p.row && p.row === p.col)
    )
      return false;
  }
  if (v.filter !== undefined) {
    const f = v.filter;
    if (
      !record(f) ||
      !keys(f, ['field', 'op', 'value']) ||
      !member(f.field, metrics) ||
      !member(f.op, ['gt', 'gte', 'lt', 'lte']) ||
      typeof f.value !== 'number' ||
      !Number.isFinite(f.value)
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
const unsupported =
  /人口|经济|GDP|因果|预测|回归|征地|年份|年度|201\d|202\d|SQL|脚本|代码|密钥|下载|删除数据|相关系数/i;
const fail = (): never => {
  throw Error('无法确定完整意图，请明确分组、统计方式、筛选条件或要比较的分支');
};

export function ruleIntent(question: string): Intent | null {
  const q = question
    .trim()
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
  if (
    /(?:五|六|七|八|九|十|[5-9])(?:分位|等分|档|组)|方差|众数|最大值|标准差|总和|汇总求和|随机|分层抽样|显著性|夜光|房价|人均|水体|农田|耕地|森林|收入|学校|医院/.test(
      q,
    )
  )
    return fail();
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
  const modifies = /改成|改为|设为|设置为|排除|去掉|剔除|过滤掉|恢复全部|取消筛选|中位数|四分位|三分位/.test(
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
  if (/^(?:按|切成|分成|分|改成|换成|用)?[34]组$/.test(q)) patch.k = q.includes('4') ? 4 : 3;
  if (/三分位|三档|3档/.test(q) && /四分位|四档|4档/.test(q)) return fail();
  if (/三分位|三档|3档/.test(q)) patch.k = 3;
  if (/四分位|四档|4档/.test(q)) patch.k = 4;
  if (/中位数/.test(q) && /均值|平均值/.test(q)) return fail();
  if (/中位数/.test(q)) patch.stat = 'median';
  if (/均值|平均值/.test(q)) patch.stat = 'mean';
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

export async function planIntent(
  question: string,
  current: Current,
  mode: 'auto' | 'local' | 'model',
): Promise<{ intent: Intent; source: 'rules' | 'semantic' | 'model' }> {
  if (typeof question !== 'string' || !question.trim() || question.length > 500) throw Error('问题长度无效');
  if (unsupported.test(question)) throw Error('当前工作流不支持该指标、年份或因果分析');
  if (mode !== 'model') {
    const local = ruleIntent(question);
    if (local) return { intent: local, source: 'rules' };
    const semantic = await semanticIntent(question);
    if (semantic) return { intent: semantic, source: 'semantic' };
    if (mode === 'local') return fail();
  }
  if (!isLLMConfigured() || !process.env.LLM_PLANNER_MODEL?.trim()) throw Error('尚未配置可用的模型');
  try {
    const response = await getLLMClient().chat.completions.create(
      {
        model: process.env.LLM_PLANNER_MODEL.trim(),
        temperature: 0,
        max_tokens: 350,
        messages: [
          {
            role: 'system',
            content:
              '解析城市形态工作流请求，返回 JSON Intent。action 为 branch/compare/explain/top。可选 patch 为 k(3/4),stat(mean/median),row/col/metric(base/edge/road/junction/distance/shareChange，行列不可用 shareChange)，filter 为 field、op(gt/gte/lt/lte)、value，clearFilters 为布尔，min 为正整数，base/other 为分支大写字母。歧义或不支持返回空对象。不要执行任何操作。',
          },
          { role: 'user', content: JSON.stringify({ question, current }) },
        ],
      },
      { timeout: 12000, maxRetries: 0 },
    );
    const intent: unknown = JSON.parse(response.choices[0]?.message.content || '{}');
    if (!validIntent(intent)) throw Error('模型返回的意图无效');
    return { intent, source: 'model' };
  } catch (error) {
    if ((error as { status?: number })?.status === 401) throw Error('模型鉴权失败，请检查模型 API 密钥');
    throw Error('模型解析失败或返回了无效意图，请检查配置或使用本地指令');
  }
}
