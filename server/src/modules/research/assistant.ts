import { Router } from 'express';
import { getLLMClient, isLLMConfigured } from '../../integrations/llm/client';
import { researchLocalAccess } from './access';

const dimensions = ['base', 'edge', 'road', 'junction', 'distance'] as const;
const metrics = [...dimensions, 'shareChange'] as const;
const actions = ['top', 'compare', 'track', 'explain'] as const;
type Dimension = (typeof dimensions)[number];
type Metric = (typeof metrics)[number];
type Action = (typeof actions)[number];
export type ResearchPatch = {
  k?: 3 | 4;
  stat?: 'mean' | 'median';
  row?: Dimension;
  col?: Dimension;
  metric?: Metric;
  action?: Action;
};
type Current = { k: 3 | 4; stat: 'mean' | 'median'; row: Dimension; col: Dimension; metric: Metric };
const record = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === 'object' && !Array.isArray(x);
const has = (a: readonly string[], v: unknown) => typeof v === 'string' && a.includes(v);

export function validPatch(x: unknown): x is ResearchPatch {
  if (!record(x) || !Object.keys(x).length) return false;
  return Object.entries(x).every(([k, v]) => {
    switch (k) {
      case 'k':
        return v === 3 || v === 4;
      case 'stat':
        return has(['mean', 'median'], v);
      case 'row':
      case 'col':
        return has(dimensions, v);
      case 'metric':
        return has(metrics, v);
      case 'action':
        return has(actions, v);
      default:
        return false;
    }
  });
}
export function validCurrent(x: unknown): x is Current {
  return (
    record(x) &&
    Object.keys(x).length === 5 &&
    validPatch(x) &&
    (x.k === 3 || x.k === 4) &&
    has(['mean', 'median'], x.stat) &&
    has(dimensions, x.row) &&
    has(dimensions, x.col) &&
    has(metrics, x.metric)
  );
}

const aliases: [RegExp, Metric][] = [
  [/净变化|占比变化|增长|change/i, 'shareChange'],
  [/边缘密度|\bedge\b/i, 'edge'],
  [/路口|交叉口|junction/i, 'junction'],
  [/路网|道路密度|\broad\b/i, 'road'],
  [/距离|邻近|distance/i, 'distance'],
  [/建成占比|基期|\bbase\b/i, 'base'],
];
// Recognize explicit, common commands without making a model request.
export function rulePatch(question: string): ResearchPatch | null {
  const q = question.trim();
  const patch: ResearchPatch = {};
  if (/四分位|四档|4档|[四4]个?等频|quartile/i.test(q)) patch.k = 4;
  else if (/三分位|三档|3档|[三3]个?等频|tertile/i.test(q)) patch.k = 3;
  if (/中位数|median/i.test(q)) patch.stat = 'median';
  else if (/均值|平均值|mean/i.test(q)) patch.stat = 'mean';
  // Resolve each role within its own clause, stopping before the next role.
  const parts = q.split(/[，,、；;。\n]|并且|并|同时|以及|和/);
  for (const part of parts) {
    const rolePattern =
      /(行(?:维度|字段)?|列(?:维度|字段)?|统计(?:值|字段|指标)|metric|row|col)\s*(?:改成|改为|设为|设置为|选择|为|用|是|[:：=])?\s*/gi;
    const matches = [...part.matchAll(rolePattern)];
    for (let i = 0; i < matches.length; i++) {
      const m = matches[i];
      const segment = part.slice((m.index ?? 0) + m[0].length, matches[i + 1]?.index ?? part.length);
      const field = aliases.find(([re]) => re.test(segment))?.[1];
      if (!field) continue;
      if (/^(行|row)/i.test(m[1]) && field !== 'shareChange') patch.row = field;
      else if (/^(列|col)/i.test(m[1]) && field !== 'shareChange') patch.col = field;
      else if (/^(统计|metric)/i.test(m[1])) patch.metric = field;
    }
  }
  if (/最高组|最大组|变化最大|排名第一|\btop\b/i.test(q)) patch.action = 'top';
  else if (/对比|比较|对照|compare/i.test(q)) patch.action = 'compare';
  else if (/跟踪当前|定位当前|跟踪所选|定位所选|定位柳山镇|track current/i.test(q)) patch.action = 'track';
  else if (/解释|口径|样本量|explain/i.test(q)) patch.action = 'explain';
  if (!patch.metric && !patch.row && !patch.col) {
    const field = aliases.find(([re]) => re.test(q))?.[1];
    if (field && /统计值|指标|改成|改为|选择|metric/i.test(q)) patch.metric = field;
  }
  return Object.keys(patch).length ? patch : null;
}

export function createResearchAssistantRouter() {
  const router = Router();
  router.post('/research/plan', researchLocalAccess, async (req, res) => {
    const { question, current } = req.body ?? {};
    if (typeof question !== 'string' || !question.trim() || question.length > 500 || !validCurrent(current)) {
      res.status(400).json({ error: '问题或当前视图参数无效' });
      return;
    }
    // Keep the endpoint scoped to this view, even when a model is available.
    if (/SQL|代码|脚本|密码|密钥|执行命令|下载|删除|预测|因果|回归|人口|征地|遥感影像/i.test(question)) {
      res.status(422).json({ error: '当前助手仅支持城市形态透视参数和视图操作' });
      return;
    }
    const relevant =
      /城市|形态|透视|分组|分箱|等频|街镇|建成|路网|路口|边缘|距离|base|edge|road|junction|distance|metric|四分位|三分位|[34]档|三档|四档|quartile|tertile|中位数|均值|平均值|median|mean|最高组|最大组|变化最大|排名第一|\btop\b|对比|比较|对照|compare|柳山镇|跟踪|定位|track|解释|口径|样本量|explain/i.test(
        question,
      );
    if (!relevant) {
      res.status(422).json({ error: '当前助手仅支持城市形态透视参数和视图操作' });
      return;
    }
    if (
      /定位|跟踪|track/i.test(question) &&
      !/定位当前|跟踪当前|定位所选|跟踪所选|定位柳山镇|track current/i.test(question)
    ) {
      res.status(422).json({ error: '请先在地图选择街镇，再跟踪当前街镇' });
      return;
    }
    const direct = rulePatch(question);
    if (direct) {
      res.json({ patch: direct, source: 'rules', message: '已生成待确认的参数建议' });
      return;
    }
    const model = process.env.LLM_PLANNER_MODEL?.trim();
    if (relevant && model && isLLMConfigured()) {
      try {
        const response = await getLLMClient().chat.completions.create(
          {
            model,
            temperature: 0,
            max_tokens: 200,
            messages: [
              {
                role: 'system',
                content:
                  '为城市形态透视视图提出参数修改。仅返回 JSON 对象，字段可选：k(3或4),stat(mean或median),row和col(base/edge/road/junction/distance),metric(同前或shareChange),action(top/compare/track/explain)。不执行操作，不生成数值或解释。无法处理返回空对象。',
              },
              { role: 'user', content: JSON.stringify({ question, current }) },
            ],
          },
          { timeout: 8000, maxRetries: 0 },
        );
        const patch: unknown = JSON.parse(response.choices[0]?.message.content ?? '{}');
        if (validPatch(patch)) {
          res.json({ patch, source: 'model', message: '请确认参数后应用' });
          return;
        }
      } catch (error) {
        const auth = (error as { status?: number })?.status === 401;
        res
          .status(503)
          .json({
            error: auth
              ? '模型鉴权失败。可先使用分位数、均值或中位数等快捷指令。'
              : '模型暂不可用，请尝试本地快捷指令。',
          });
        return;
      }
    }
    res.status(422).json({ error: '暂不支持该请求，请指定分档、统计方式、指标或对比操作' });
  });
  return router;
}
