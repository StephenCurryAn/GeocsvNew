import type { Pool } from 'pg';
import { agentJSON } from './researchAgent';
import { type Plan, type Intent, type Step, type Role, steps, roles, short } from './shared/guide';

type Context = { question: string; answer: string }[];
export type Suggestion = Partial<
  Pick<Intent, 'region' | 'scale' | 'event' | 'point' | 'line' | 'cover' | 'limitation'>
> & {
  steps?: Step[];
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
只返回 JSON {"region":"","scale":"","event":"","point":"","line":"","cover":"","steps":[],"answer":"","hypothesis":"","review":"","data":[{"role":"areas","tip":""}],"limitation":""}。
history 供理解追问。previous 是用户最后确认或编辑的条件，优先于更早记录，当前问题优先。地名、尺度、研究对象仅抽取问题中的原词，未知留空。
steps 用 count 点位、rate 每万人、eventMatch 台账、density 线网、first 单期占比、change 两期变化、correlation 相关、lisa 集聚。征地与建成区需同时保留台账、分类栅格、相关。以 suppliedDesign 的口径、指标和限制为准，仅前两个变量配对。
answer 用一两句中文直接回应最新疑问。首次提问解释为什么推荐这条路径，给出一个具体的判断依据。不要复述已经显示的 goal 和指标公式。使用中文短句，不写分号。hypothesis 给一条可被数据否定的具体假设，以“是否”提问。review 给出针对该假设的一条核验办法，说明何时不能下结论。追问解释时可省略后两项。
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
        steps: previous.steps.filter((s) => s.enabled).map((s) => s.id),
        selection: previous.selection,
        year: previous.year,
      },
      suppliedDesign: {
        goal: d.goal,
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
