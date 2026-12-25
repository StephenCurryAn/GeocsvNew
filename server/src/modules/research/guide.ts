import { Router } from 'express';
import { guideBase } from './guideBase';
import type { Pool } from 'pg';
import { randomUUID } from 'node:crypto';
import { getLLMClient, isLLMConfigured } from '../../integrations/llm/client';
import { semanticAvailable } from './copilotSemantic';
import { execFile } from 'node:child_process';
import path from 'node:path';

const roleNames = {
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
const stepNames = {
  count: '点位归属与分类计数',
  rate: '人口标准化',
  density: '线网裁剪与密度',
  change: '分类占比与变化',
  join: '按空间单元合并指标',
  lisa: 'Moran / LISA 集聚检验',
  correlation: 'Pearson / Spearman 相关探索',
  eventMatch: '县镇村名称规范化与批次匹配',
  rollup: '按事件键上卷去重',
  audit: '匹配质量与漏配偏态审计',
  scaleCompare: '全量与同源双尺度相关对照',
} as const;
type Role = keyof typeof roleNames;
type Step = keyof typeof stepNames;
type Domain = 'chicago' | 'weifang' | 'custom';
export type GuidePlan = {
  title: string;
  domain: Domain;
  roles: { id: Role; label: string; builtin: boolean }[];
  steps: { id: Step; label: string; enabled: boolean }[];
  alternatives: { id: string; label: string; n?: number }[];
  selection: string[];
  year?: number;
  source: 'model' | 'bge' | 'rules' | 'template';
  note: string;
};

const str = (x: unknown, n = 160) => (typeof x === 'string' ? x.trim().slice(0, n) : '');
const roleKeys = Object.keys(roleNames) as Role[];
const stepKeys = Object.keys(stepNames) as Step[];
const domainKeys: Domain[] = ['chicago', 'weifang', 'custom'];
const scales = [
  { id: 'town', label: '街镇全量' },
  { id: 'matched', label: '街镇同源' },
  { id: 'village', label: '村居同源' },
];
const alternatives = [
  { id: 'street', label: '街道坑洞', n: 6453 },
  { id: 'alley', label: '巷道坑洞', n: 637 },
  { id: 'both', label: '街道与巷道合计', n: 7090 },
];
function makePlan(
  question: string,
  domain: Domain,
  requested: Step[],
  source: GuidePlan['source'],
): GuidePlan {
  const steps = new Set<Step>(
    domain === 'chicago' ? requested.filter((x) => x === 'correlation') : requested,
  );
  if (steps.has('rollup') || steps.has('scaleCompare')) steps.add('eventMatch');
  if (steps.has('scaleCompare')) steps.add('rollup');
  if (steps.has('eventMatch')) {
    steps.delete('count');
    steps.delete('rate');
  } else {
    steps.delete('scaleCompare');
    steps.delete('rollup');
    steps.delete('audit');
  }
  if (domain === 'chicago') {
    steps.add('count');
    steps.add('lisa');
  }
  if (!steps.size) steps.add('count');
  if (steps.has('rate')) steps.add('count');
  if (steps.has('eventMatch')) steps.add('audit');
  if (steps.has('correlation') || steps.has('lisa')) {
    if (![...steps].some((x) => ['count', 'density', 'change', 'eventMatch'].includes(x))) steps.add('count');
  }
  if (
    Number(steps.has('count') || steps.has('eventMatch')) +
      Number(steps.has('density')) +
      Number(steps.has('change')) >
    1
  )
    steps.add('join');
  const roles: Role[] = ['areas'];
  if (steps.has('count')) roles.push('points');
  if (steps.has('eventMatch')) roles.push('eventTable');
  if (steps.has('rollup')) roles.push('parentAreas');
  if (steps.has('rate')) roles.push('population');
  if (steps.has('density')) roles.push('lines');
  if (steps.has('change')) roles.push('firstGrid', 'lastGrid');
  const options = domain === 'chicago' ? alternatives : [];
  const selection = options.length
    ? /巷道|alley/i.test(question) && !/街道|street|合计|全部/i.test(question)
      ? ['alley']
      : /合计|全部|总计/i.test(question)
        ? ['both']
        : ['street']
    : [];
  if (domain === 'weifang') {
    return {
      title: '潍坊 · 形态与征地双尺度研究',
      domain,
      roles: (['ledger', 'townUnits', 'villageUnits'] as Role[]).map((id) => ({
        id,
        label: roleNames[id],
        builtin: true,
      })),
      steps: (['eventMatch', 'rollup', 'audit', 'scaleCompare'] as Step[]).map((id) => ({
        id,
        label: stepNames[id],
        enabled: true,
      })),
      alternatives: scales,
      selection: ['town', 'matched', 'village'],
      year: Number(question.match(/201[6-9]|202[0-6]/)?.[0] || 2020),
      source,
      note: '使用已有形态快照与 wf.csv 批次台账。按年度匹配、去重上卷并比较全量与同源样本。',
    };
  }
  return {
    title: domain === 'chicago' ? '芝加哥 · 坑洞空间集聚' : str(question, 60) || '自定义研究',
    domain,
    roles: roles.map((id) => ({ id, label: roleNames[id], builtin: domain !== 'custom' })),
    steps: stepKeys
      .filter((id) => steps.has(id))
      .map((id) => ({ id, label: id === 'eventMatch' ? '事件表按编码挂接' : stepNames[id], enabled: true })),
    alternatives: options,
    selection,
    source,
    note:
      domain === 'chicago'
        ? '2024 年 1 月 311 样本。街道与巷道口径分别计算；未归属记录不计入社区。'
        : '请核对坐标系、编码、指标单位与时间范围。所需数据由你绑定。',
  };
}
export function ruleGuide(question: string): GuidePlan {
  const chicago = /芝加哥|chicago/i.test(question) && /坑洞|pothole/i.test(question);
  const weifang = /潍坊|weifang/i.test(question) && /征地|征收批次|征地批次/i.test(question);
  const domain: Domain = chicago ? 'chicago' : weifang ? 'weifang' : 'custom';
  const steps: Step[] = [];
  if (/台账|征地|批次|企业登记|行政处罚|事件表/i.test(question)) steps.push('eventMatch');
  if (/上卷|双尺度|跨尺度|上级区域/i.test(question)) steps.push('rollup', 'scaleCompare');
  if (/点位|设施|医院|医疗|学校|教育|事件|投诉|坑洞|POI|数量|人口|每万人/i.test(question))
    steps.push('count');
  if (/每万人|万人|人口标准化|人均/i.test(question)) steps.push('rate');
  if (/路网|道路|线网|河网|河流/i.test(question)) steps.push('density');
  if (/覆被|栅格|建成|绿地|土地利用/i.test(question)) steps.push('change');
  if (/集聚|热点|冷点|自相关|LISA|Moran/i.test(question)) steps.push('lisa');
  if (/相关|关系|关联|相关性|对照/i.test(question)) steps.push('correlation');
  return makePlan(question, domain, steps, 'rules');
}
export function validateGuide(raw: unknown): GuidePlan {
  if (!raw || typeof raw !== 'object') throw Error('研究方案无效');
  const p = raw as GuidePlan;
  if (
    !domainKeys.includes(p.domain) ||
    !Array.isArray(p.roles) ||
    !Array.isArray(p.steps) ||
    !Array.isArray(p.selection) ||
    !Array.isArray(p.alternatives) ||
    p.roles.length > roleKeys.length ||
    p.steps.length > stepKeys.length ||
    p.roles.some((r) => !r || !roleKeys.includes(r.id)) ||
    p.steps.some((s) => !s || !stepKeys.includes(s.id) || typeof s.enabled !== 'boolean') ||
    new Set(p.roles.map((r) => r.id)).size !== p.roles.length ||
    new Set(p.steps.map((s) => s.id)).size !== p.steps.length ||
    !p.roles.some((r) => r.id === (p.domain === 'weifang' ? 'townUnits' : 'areas')) ||
    !p.steps.some((s) => s.enabled)
  )
    throw Error('研究方案的角色或步骤无效');
  const allowed = p.domain === 'chicago' ? alternatives : p.domain === 'weifang' ? scales : [];
  if (p.selection.some((id) => !allowed.some((a) => a.id === id)) || (allowed.length && !p.selection.length))
    throw Error('请选择有效口径');
  if (p.domain === 'weifang') {
    if (
      !p.roles.some((r) => r.id === 'ledger') ||
      !p.roles.some((r) => r.id === 'villageUnits') ||
      p.steps.some((s) => !['eventMatch', 'rollup', 'audit', 'scaleCompare'].includes(s.id)) ||
      !Number.isInteger(p.year) ||
      (p.year ?? 0) < 2016 ||
      (p.year ?? 0) > 2026
    )
      throw Error('潍坊方案需指定 2016–2026 年及完整数据角色');
    return {
      ...p,
      year: p.year,
      title: str(p.title, 80) || '潍坊研究',
      roles: p.roles.map((r) => ({ id: r.id, label: roleNames[r.id], builtin: true })),
      steps: p.steps.map((s) => ({ id: s.id, label: stepNames[s.id], enabled: s.enabled })),
      alternatives: scales,
      selection: [...new Set(p.selection)],
      note: str(p.note, 300),
    };
  }
  const enabled = new Set(p.steps.filter((s) => s.enabled).map((s) => s.id));

  const roles = new Set(p.roles.map((r) => r.id));
  if (enabled.has('eventMatch') && enabled.has('count')) throw Error('事件表与点位计数请分开执行');
  if (
    (enabled.has('eventMatch') && !roles.has('eventTable')) ||
    (enabled.has('rollup') && (!enabled.has('eventMatch') || !roles.has('parentAreas'))) ||
    (enabled.has('scaleCompare') && !enabled.has('rollup'))
  )
    throw Error('事件方案缺少必要的数据角色');
  if (
    (enabled.has('count') && !roles.has('points')) ||
    (enabled.has('rate') && (!enabled.has('count') || !roles.has('population'))) ||
    (enabled.has('density') && !roles.has('lines')) ||
    (enabled.has('change') && (!roles.has('firstGrid') || !roles.has('lastGrid')))
  )
    throw Error('计算步骤缺少必要的数据角色');
  if (!['count', 'density', 'change', 'eventMatch'].some((k) => enabled.has(k as Step)))
    throw Error('请至少选择一项可计算的数据来源');
  if (p.domain === 'chicago' && [...enabled].some((s) => !['count', 'lisa', 'correlation'].includes(s)))
    throw Error('芝加哥示例不支持该步骤，请使用自定义研究');
  return {
    title: str(p.title, 80) || '研究方案',
    domain: p.domain,
    roles: p.roles.map((r) => ({ id: r.id, label: roleNames[r.id], builtin: p.domain !== 'custom' })),
    steps: p.steps.map((s) => ({ id: s.id, label: stepNames[s.id], enabled: s.enabled })),
    alternatives: allowed,
    selection: [...new Set(p.selection)],
    source: ['model', 'bge', 'rules', 'template'].includes(p.source) ? p.source : 'rules',
    note: str(p.note, 300),
  };
}

async function semantic(question: string): Promise<Step | null> {
  if (!semanticAvailable()) return null;
  return new Promise((resolve) => {
    const python = process.env.MORPH_PYTHON || 'python';
    const child = execFile(
      python,
      ['-B', path.resolve(process.cwd(), '../scripts/guide_semantic.py')],
      { timeout: 12000, windowsHide: true, maxBuffer: 4096, env: { ...process.env, PYTHONUTF8: '1' } },
      (err, stdout) => {
        if (err) return resolve(null);
        try {
          const v = JSON.parse(stdout);
          resolve(stepKeys.includes(v.step) && v.score >= 0.78 && v.margin >= 0.055 ? v.step : null);
        } catch {
          resolve(null);
        }
      },
    );
    child.stdin?.end(JSON.stringify({ question }));
  });
}
export async function planGuide(question: string): Promise<GuidePlan> {
  const fallback = ruleGuide(question);
  const model = process.env.LLM_PLANNER_MODEL?.trim();
  if (model && isLLMConfigured()) {
    try {
      const response = await getLLMClient().chat.completions.create(
        {
          model,
          temperature: 0,
          max_tokens: 350,
          ...(/^https:\/\/api\.deepseek\.com(\/|$)/.test(process.env.LLM_BASE_URL || '')
            ? { thinking: { type: 'disabled' }, response_format: { type: 'json_object' as const } }
            : {}),
          messages: [
            {
              role: 'system',
              content:
                '你是空间研究规划器。只返回 JSON，格式 {"domain":"chicago|weifang|custom","steps":["count","rate","density","change","join","lisa","correlation"]}。count 是点位落面计数，density 仅用于线网密度，rate 用于按人口标准化，设施密度用 count。仅选择问题明确要求的步骤。只有明确提到芝加哥或潍坊时才选对应域。不要生成代码、数值或文件路径。',
            },
            { role: 'user', content: question },
          ],
        },
        { timeout: 26000, maxRetries: 0 },
      );
      const value = JSON.parse(
        (response.choices[0]?.message.content || '').replace(
          /^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/g,
          '',
        ),
      );
      const domain = fallback.domain;
      const steps = Array.isArray(value.steps) ? value.steps.filter((s: Step) => stepKeys.includes(s)) : [];
      if (steps.length) {
        if (fallback.steps.some((s) => s.id === 'eventMatch')) {
          for (const s of fallback.steps)
            if (['eventMatch', 'rollup', 'scaleCompare'].includes(s.id)) steps.push(s.id);
        }
        for (const s of fallback.steps) if (['correlation', 'rate', 'lisa'].includes(s.id)) steps.push(s.id);
        return validateGuide(makePlan(question, domain, steps, 'model'));
      }
    } catch {
      /* Preserve a usable local plan when the provider is unavailable. */
    }
  }
  if (
    fallback.domain === 'custom' &&
    !/点位|设施|医院|医疗|学校|教育|事件|投诉|坑洞|POI|数量|人口|万人|路网|道路|线网|河网|河流|覆被|栅格|建成|绿地|集聚|热点|自相关|LISA|Moran|相关|关系|关联/i.test(
      question,
    )
  ) {
    const step = await semantic(question);
    if (step) return makePlan(question, 'custom', [step], 'bge');
  }
  return fallback;
}

export function createGuideRouter(pool: Pool) {
  const r = Router();
  let ready: Promise<unknown> | undefined;
  const init = () =>
    (ready ??= pool
      .query(
        'CREATE TABLE IF NOT EXISTS geocsv_guide_templates(id uuid PRIMARY KEY, name text NOT NULL, plan jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now())',
      )
      .catch((e) => {
        ready = undefined;
        throw e;
      }));
  r.post('/base', ...guideBase(pool));
  r.post('/plan', async (req, res) => {
    try {
      const question = str(req.body?.question, 501);
      if (!question || question.length > 500) throw Error('请输入不超过 500 字的研究问题');
      res.json(await planGuide(question));
    } catch (e) {
      res.status(400).json({ error: (e as Error).message });
    }
  });
  r.post('/confirm', (req, res) => {
    try {
      res.json(validateGuide(req.body?.plan));
    } catch (e) {
      res.status(400).json({ error: (e as Error).message });
    }
  });
  r.get('/templates', async (_req, res) => {
    try {
      await init();
      res.json(
        (
          await pool.query(
            'SELECT id,name,plan,created_at FROM geocsv_guide_templates ORDER BY created_at DESC LIMIT 50',
          )
        ).rows,
      );
    } catch (e) {
      res.status(400).json({ error: (e as Error).message });
    }
  });
  r.post('/templates', async (req, res) => {
    try {
      const name = str(req.body?.name, 80);
      if (!name) throw Error('请输入模板名称');
      const plan = validateGuide(req.body?.plan);
      // Reusable templates bind fresh data rather than silently retaining city-specific inputs.
      const generic: GuidePlan =
        plan.domain === 'weifang'
          ? {
              title: name,
              domain: 'custom',
              source: 'template',
              selection: [],
              alternatives: [],
              roles: (['areas', 'parentAreas', 'eventTable'] as Role[]).map((id) => ({
                id,
                label: roleNames[id],
                builtin: false,
              })),
              steps: (['eventMatch', 'rollup', 'audit', 'scaleCompare'] as Step[]).map((id) => ({
                id,
                label: id === 'eventMatch' ? '事件表按编码挂接' : stepNames[id],
                enabled: true,
              })),
              note: '绑定子级与上级边界及含事件键、子级编码、上级编码的事件表。潍坊专属地名别名不会迁移。',
            }
          : {
              ...plan,
              title: name,
              domain: 'custom',
              roles: plan.roles.map((x) => ({ ...x, builtin: false })),
              alternatives: [],
              selection: [],
              source: 'template',
              note: '请重新绑定本次研究的数据角色。',
            };
      await init();
      res
        .status(201)
        .json(
          (
            await pool.query(
              'INSERT INTO geocsv_guide_templates(id,name,plan) VALUES($1,$2,$3) RETURNING id,name,plan,created_at',
              [randomUUID(), name, generic],
            )
          ).rows[0],
        );
    } catch (e) {
      res.status(400).json({ error: (e as Error).message });
    }
  });
  return r;
}
