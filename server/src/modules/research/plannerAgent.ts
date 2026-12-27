import type { Pool } from 'pg';
import { agentJSON } from './researchAgent';
import { type Plan, type Intent, type Step, type Role, steps, roles, short } from './shared/guide';

type Context = { question: string; answer: string }[];
export type Suggestion = Partial<
  Pick<Intent, 'region' | 'scale' | 'event' | 'point' | 'line' | 'cover' | 'limitation'>
> & {
  steps?: Step[];
  variables?: string[];
  answer?: string;
  hypothesis?: string;
  review?: string;
  data?: { role: Role; tip: string }[];
};

// Only previous cloud turns from this conversation can enter the prompt. The active design is projected separately.
export async function plannerHistory(
  pool: Pool,
  owner: string,
  id: unknown,
  revision: unknown,
): Promise<Context> {
  if (
    typeof id !== 'string' ||
    !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id) ||
    !Number.isSafeInteger(revision)
  )
    throw Error('对话版本无效');
  const { rows } = await pool.query(
    `SELECT ARRAY(
     SELECT jsonb_build_object('question',turns->idx->>'question','answer',turns->idx->'plan'->'design'->>'answer')
     FROM generate_series(0,jsonb_array_length(turns)-1) idx
     WHERE (idx=0 OR idx>=jsonb_array_length(turns)-4) AND turns->idx->'plan'->>'source'='model'
     ORDER BY idx) AS history FROM geocsv_chats
     WHERE owner_id=$1 AND id=$2 AND revision=$3 AND (expires IS NULL OR expires>now())`,
    [owner, id, revision],
  );
  if (!rows[0]) throw Error('对话已更新、过期或不可见，请重新打开');
  return rows[0].history.map((t: Context[number]) => ({
    question: short(t.question, 500),
    answer: short(t.answer, 240),
  }));
}
const system = `你是 GeoCSV 的空间研究规划师。把自然语言转为可审查的设计，回答最新问题。
只返回 JSON {"region":"","scale":"","event":"","point":"","line":"","cover":"","variables":[],"steps":[],"answer":"","hypothesis":"","review":"","data":[{"role":"areas","tip":""}],"limitation":""}。
history 供理解追问。previous 是用户最后确认或编辑的条件，优先于更早记录，当前问题优先。地名、尺度、研究对象仅抽取问题中的原词，未知留空。
若问题比较若干已有数值指标，按提问顺序抽取 2–6 个可逐行对齐的变量原词至 variables，steps 只选 correlation。没有明确空间任务时不假定需要行政区边界，不默认街道或乡镇。首次提问先用通俗语言说明一行代表什么，举例解释一个可选的指标口径，不假定单位。此时不要预判系数方向，不重复下方已解释的统计术语。表格可任选变量对以及 Pearson 或 Spearman。若变量需要先从空间数据计算，variables 留空，使用下列空间步骤。
空间 steps 用 count 点位、rate 每万人、eventMatch 台账、density 线网、first 单期占比、change 两期变化、correlation 相关、lisa 集聚。对需要从不同数据源计算的变量，保留每个变量各自的输入及前置步骤。若已有对齐好的数值表，不要求从原始空间数据重新计算。空间流程按 suppliedDesign 的口径、指标和限制，仅前两个变量配对。不得加入无关的主题或步骤。
用户明确补充的范围、年份、尺度和指标以 suppliedDesign 为准，不能重复追问。若有多份 CSV，可各自映射日期或对象、数值和单位，核对重复、缺失和排除后再按键比较。不可声称已读取或下载真实数据。answer 用一两句中文直接回应最新疑问。首次提问解释为什么推荐这条路径，给出一个具体的判断依据。不要复述已经显示的 goal 和指标公式。使用中文短句，不写分号。hypothesis 给一条可被数据否定的具体假设，以“是否”提问。review 给出针对该假设的一条核验办法，说明何时不能下结论。追问解释时可省略后两项。
suppliedDesign.inputs 记录当前输入，builtin 是内置样本，selected 只表示已在界面选择，missing 表示仍需准备。不能假定文件已验证。
data 仅从 inputs 的 role 中选择最多三项，tip 各给一句具体的数据准备或质量核查方法。只建议查找方向，不指定未经核实的网址、文件、数量、类别编码或可用性。
按区域编码挂接无法判断地块内外，单期不能推断扩张，相关不能推断因果。相关分析仅报告有效单元数、Pearson 系数和 Spearman 系数，不提供相关显著性检验。不得承诺额外计算。批次密度按单元去重，按记录计数保留重复行，不得建议删掉漏配记录。不声称已取数、已运行或已发现结果。只有核心指标无算子时才填 limitation。禁止代码、路径、命令和内部标识。`;

const unsafe =
  /(?:数据|结果|研究)(?:显示|表明|证明)|已(?:经)?(?:计算|匹配|运行|检索|获取|下载|绑定)|呈显著|显著[正负]相关|[rρ]\s*[=＝]\s*[-\d]|https?:\/\/|\x60\x60\x60|<script|eventMatch/i;
const textOk = (v: unknown) => typeof v === 'string' && v.length <= 500 && !unsafe.test(v);
function valid(v: unknown): v is Suggestion {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const a = v as Suggestion;
  return (
    Object.keys(a).every((k) =>
      [
        'steps',
        'variables',
        'region',
        'scale',
        'event',
        'point',
        'line',
        'cover',
        'answer',
        'hypothesis',
        'review',
        'data',
        'limitation',
      ].includes(k),
    ) &&
    (a.variables === undefined ||
      (Array.isArray(a.variables) &&
        a.variables.length <= 6 &&
        a.variables.every((x) => textOk(x) && x.length <= 36))) &&
    Array.isArray(a.steps) &&
    a.steps.length <= Object.keys(steps).length &&
    a.steps.every((s) => typeof s === 'string' && Object.prototype.hasOwnProperty.call(steps, s)) &&
    !!short(a.answer) &&
    textOk(a.answer) &&
    [a.region, a.scale, a.event, a.point, a.line, a.cover, a.hypothesis, a.review, a.limitation].every(
      (x) => x === undefined || textOk(x),
    ) &&
    (a.data === undefined ||
      (Array.isArray(a.data) &&
        a.data.length <= 3 &&
        a.data.every(
          (x) =>
            x &&
            typeof x.role === 'string' &&
            Object.prototype.hasOwnProperty.call(roles, x.role) &&
            textOk(x.tip),
        )))
  );
}
function inputs(draft: Plan, previous: Plan | undefined, selected: Role[]) {
  const old = previous?.design?.intent;
  const next = draft.design?.intent;
  const sameScope =
    previous?.domain === draft.domain &&
    previous.table?.variables.join('|') === draft.table?.variables.join('|') &&
    old &&
    next &&
    (['region', 'period', 'scale', 'point', 'line', 'cover', 'event'] as const).every(
      (k) => old[k] === next[k],
    );
  return draft.roles.map((r) => ({
    role: r.id,
    label: r.label,
    state: r.builtin ? 'builtin' : sameScope && selected.includes(r.id) ? 'selected' : 'missing',
  }));
}
export function suggest(
  question: string,
  draft: Plan,
  previous: Plan | undefined,
  history: Context,
  selected: Role[],
) {
  const d = draft.design!;
  return agentJSON(
    'planner',
    system,
    {
      history,
      previous: previous && {
        intent: previous.design?.intent,
        table: previous.table,
        steps: previous.steps.filter((s) => s.enabled).map((s) => s.id),
        selection: previous.selection,
        year: previous.year,
      },
      suppliedDesign: {
        goal: d.goal,
        table: draft.table,
        metrics: d.metrics,
        blockers: d.blockers,
        inputs: inputs(draft, previous, selected),
        intent: d.intent,
      },
      question,
    },
    valid,
  );
}

export function addGuidance(plan: Plan, suggestion: Suggestion) {
  const d = plan.design;
  if (!d || d.blockers.length || plan.domain !== 'custom') return;
  const tips: Partial<Record<Role, string>> = {};
  for (const hint of suggestion.data || []) {
    if (plan.roles.some((r) => r.id === hint.role)) tips[hint.role] = short(hint.tip, 140);
  }
  d.guidance = { hypothesis: short(suggestion.hypothesis, 140), review: short(suggestion.review, 180), tips };
}
