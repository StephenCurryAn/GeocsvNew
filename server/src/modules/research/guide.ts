import {
  describe,
  readIntent,
  short,
  roles as roleNames,
  steps as stepNames,
  requiredRoles,
  type Role,
  type Step,
  type Intent,
  type Plan as GuidePlan,
} from './shared/guide';
export type { Plan as GuidePlan } from './shared/guide';
import { Router } from 'express';
import { guideBase } from './guideBase';
import type { Pool } from 'pg';
import { randomUUID } from 'node:crypto';
import { getLLMClient, isLLMConfigured } from '../../integrations/llm/client';
import { semanticAvailable } from './copilotSemantic';
import { execFile } from 'node:child_process';
import path from 'node:path';

type Domain = GuidePlan['domain'];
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
  if (steps.has('change')) steps.delete('first');
  if (steps.has('scaleCompare')) steps.delete('correlation');
  if (steps.has('rate')) steps.add('count');
  if (steps.has('eventMatch')) steps.add('audit');
  steps.delete('join');
  if (
    Number(steps.has('count') || steps.has('eventMatch')) +
      Number(steps.has('density')) +
      Number(steps.has('change') || steps.has('first')) >
    1
  )
    steps.add('join');
  const roles = requiredRoles([...steps]);
  const options = domain === 'chicago' ? alternatives : [];
  const selection = options.length
    ? /巷道|alley/i.test(question) && !/街道|street|合计|全部/i.test(question)
      ? ['alley']
      : /合计|全部|总计/i.test(question)
        ? ['both']
        : /巷道|alley/i.test(question)
          ? ['street', 'alley']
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
      steps: (['eventMatch', 'audit', 'rollup', 'scaleCompare'] as Step[]).map((id) => ({
        id,
        label: id === 'eventMatch' ? '县镇村名称规范化与批次匹配' : stepNames[id],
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

export function inferIntent(q: string, prior?: Intent, ai?: Partial<Intent>): Intent {
  const i = readIntent(prior);
  const region = q
    .replace(/^.*?(?:研究|分析|了解|知道|探讨|换成|换到|改成|改为|比较|看|以)/, '')
    .match(/(?:^|在|对|，|\s)([\u4e00-\u9fa5]{2,7}?(?:市|省|自治区|城市群))(?!(?:区划|政))/)?.[1];
  const places = [
    '南京',
    '苏州',
    '潍坊',
    '杭州',
    '上海',
    '北京',
    '深圳',
    '广州',
    '成都',
    '武汉',
    '重庆',
    '天津',
    '西安',
    '长沙',
    '合肥',
    '无锡',
    '济南',
    '青岛',
    '宁波',
    '郑州',
  ];
  const place = places.filter((x) => q.includes(x)).sort((a, b) => q.lastIndexOf(b) - q.lastIndexOf(a))[0];
  const years = q.match(/(?:19|20)\d{2}/g);
  const named = (v: unknown) => {
    const name = short(v);
    return name && q.includes(name) ? name : '';
  };
  i.region = place
    ? place + '市'
    : named(ai?.region) || (region && !/城市$/.test(region) ? region : '') || i.region;
  i.scale =
    q
      .match(/街道(?:乡镇)?|街镇|乡镇|区县|县区|区级|县级|地级市|村居|村级|社区|网格|格网|市级/g)
      ?.slice(-1)[0] ||
    named(ai?.scale) ||
    i.scale;
  i.period = years
    ? [...new Set(years)].join('–') + ' 年'
    : q.match(/近[一二三四五六七八九十\d]+年|去年|今年/)?.[0] || i.period;
  if (/征地|土地征收|征收批次/.test(q)) i.event = '征地';
  else i.event = q.match(/企业登记|行政处罚/)?.[0] || named(ai?.event) || i.event;
  i.line = q.match(/河网|河流|路网|道路|水系/)?.[0] || named(ai?.line) || i.line;
  i.point = /学校|教育/.test(q)
    ? '教育设施'
    : /医疗|医院/.test(q)
      ? '医疗设施'
      : q.match(/公园|公交站|投诉|药店|充电桩/)?.[0] || named(ai?.point) || i.point;
  i.cover = /建成|建设用地|开发强度|城镇扩张/.test(q)
    ? '建成区'
    : q.match(/绿地|耕地|林地|水体/)?.[0] || named(ai?.cover) || i.cover;
  if (prior?.cover && prior.cover !== i.cover) i.targetClass = '';
  const category = q.match(
    /(?:建成(?:区|类)?|目标类(?:别)?|类别|分类)(?:的)?(?:编码|代码|值)?\s*(?:为|是|用|取|=|：|:)\s*(-?\d{1,3})(?!\d)/,
  );
  if (category) i.targetClass = category[1];
  if (
    /征地(?:总)?面积|征收面积|面积总量|改[为成用]面积/.test(q) &&
    !/不(?:用|看|要|按)(?:征地)?(?:总)?面积/.test(q)
  )
    i.measure = 'area';
  else if (/按记录|记录数|不去重|逐条|按行/.test(q)) i.measure = 'records';
  else if (/批次数|批次总量|不标准化|不用密度/.test(q)) i.measure = 'total';
  else if (/不看面积|不用面积|批次密度|按批|去重|改用密度/.test(q)) i.measure = 'batch';
  else if (/按面积汇总|按面积统计|^按面积[呢？?]?$/.test(q)) i.measure = 'area';
  if (/人口/.test(q))
    i.populationPair = (/匹配|关系|相关|关联|分布/.test(q) || asksAboutLink(q)) && !/标准化/.test(q);
  if (/每万|人均/.test(q)) i.populationPair = false;
  if (/改[为成用]|只看|不做|不需要|按批|改用批次/.test(q) && !i.limitation.startsWith('自动挂接'))
    i.limitation = '';
  if (/没有(?:区域|街道|区划|单元)?编码|只有地名|只有街道名称/.test(q))
    i.limitation =
      '自动挂接需要统一的区域编码。请先通过地名与区划对照表补齐编码，核对重名和区划变更，再运行。';
  else if (/已有编码|补齐编码|有区域编码|有街道编码/.test(q)) i.limitation = '';
  else if (/建成区(?:内外|内部|外部|边缘|内还是)|(?:是否|有多少).{0,10}(?:落入|位于|落在)建成区/.test(q))
    i.limitation =
      '按区域编码挂接无法判断征地地块位于建成区内还是区外。需要带几何的征地地块和同期建成区边界，逐地块叠加。当前流程仅支持按单元比较。';
  else if (/因果|回归|预测|可达性|出行时间|地块叠加|缓冲区/.test(q) && !/不做|不需要/.test(q))
    i.limitation =
      '当前流程不支持所需的因果推断、回归预测或空间可达性与叠加建模。可改为按单元描述分布或探索相关。';
  else if (ai?.limitation && !prior && i.measure !== 'area') i.limitation = short(ai.limitation, 120);
  return i;
}

function asksAboutLink(text: string) {
  return /有关(?:吗|么|[？?]|$)|有无联系|是否有联系/.test(text);
}

type Suggestion = Partial<Intent> & { steps?: Step[]; answer?: string };
export function ruleGuide(question: string, previous?: GuidePlan, suggestion?: Suggestion): GuidePlan {
  const answer = short(suggestion?.answer, 300);
  const unsafe =
    /已计算|结果显示|数据显示|相关显著|显著正相关|显著负相关|eventMatch/.test(answer) ||
    (/地块落|落入建成区|落在建成区/.test(answer) && !/不能|无法|不代表/.test(answer));
  if (
    previous?.design &&
    previous.roles.some((r) => r.id === 'firstGrid') &&
    /(?:没有|缺少|拿不到|不提供)(?:分类|土地覆被|建成区)?(?:栅格|影像)|只有.{0,12}占比表/.test(question)
  ) {
    const change = previous.roles.some((r) => r.id === 'lastGrid');
    const metric = change ? '两期占比之差（百分点）' : '分类占比（%）';
    return {
      ...previous,
      source: 'rules',
      design: {
        ...previous.design,
        answer:
          '下面的自动计算路径需要分类栅格。若已有按区域汇总的' +
          metric +
          '，可以在工作台通过「研究数据 → 追加指标 → 关联 CSV」按唯一区域编码加入该列，再选择配对指标。' +
          (change ? '只有一年占比时，请改用单期比较。' : '请核对占比的分母、年份和边界版本。'),
      },
    };
  }
  // Explanations must not toggle a method just because its name appears in a question.
  if (
    previous?.design &&
    /为什么|为何|什么意思|有什么区别|怎么理解|解释一下|如何计算|怎么算|哪里找|哪里下载|数据来源|需要哪些数据/.test(
      question,
    ) &&
    !/改为|换成|增加|去掉|改成/.test(question)
  ) {
    const d = previous.design;
    const local = /来源|数据|下载/.test(question)
      ? '可以按下方数据清单准备文件。先确定边界与研究年份，再核对每项数据的字段、覆盖范围和来源。'
      : /去重|记录|批次/.test(question)
        ? '同一批次可能有多条明细。按批次在单元内只计一次，按记录则保留所有命中行。跨单元的同一批次仍会分别关联。'
        : /单期|两期|扩张/.test(question)
          ? '单期回答哪里占比高，两期才能回答哪里增长快。两期占比之差以百分点表示。'
          : /相关|因果/.test(question)
            ? 'Pearson 描述线性关系，Spearman 比较排序的一致性。两者都只使用两个变量都有值的单元，不能据此推断因果。'
            : d.metrics.map((m) => m.name + '按“' + m.formula + '”计算。').join('') || d.goal;
    return {
      ...previous,
      source: suggestion ? 'model' : 'rules',
      design: { ...d, answer: unsafe ? local : answer || local },
    };
  }
  const i = inferIntent(question, previous?.design?.intent, suggestion);
  const chicago = /芝加哥|chicago/i.test(question) && /坑洞|pothole/i.test(question);
  const weifang =
    /潍坊|weifang/i.test(question) && /征地|征收批次/i.test(question) && !/建成|覆被|征地面积/.test(question);
  const domain: Domain = chicago
    ? 'chicago'
    : weifang
      ? 'weifang'
      : previous && i.region === previous.design?.intent.region && !/建成|覆被|征地面积/.test(question)
        ? previous.domain
        : 'custom';
  const steps = new Set<Step>(
    previous?.domain === domain ? previous.steps.filter((s) => s.enabled).map((s) => s.id) : [],
  );
  const q = question;
  const event = /台账|征地|土地征收|征收批次|企业登记|行政处罚|事件表/i.test(q);
  const point = /点位|设施|医院|医疗|学校|教育|投诉|坑洞|POI|每万人|公园|药店|充电桩|公交站/i.test(q);
  const line = /路网|道路|线网|河网|河流|水系/i.test(q);
  const grid = /覆被|栅格|建成|建设用地|开发强度|绿地|耕地|水体|林地|土地利用|城镇扩张/i.test(q);
  const years = new Set(q.match(/(?:19|20)\d{2}/g) ?? []);
  const asksForChange = /两期|二期|变化|扩张|增量|增长|新增/.test(q);
  // A one-year restriction on the ledger alone says nothing about the two raster dates.
  const onlyOneYear =
    (grid || !event) &&
    years.size <= 1 &&
    !asksForChange &&
    /(?:只|仅)(?:有|用|看|使用|分析|考虑|保留|想看)\s*(?:(?:19|20)\d{2}|今年|去年)/.test(q);
  const single = onlyOneYear || /单期|一期|现状|只看占比|不要变化|不看变化/.test(q);
  const change = !single && (asksForChange || years.size >= 2);
  const suggested = Array.isArray(suggestion?.steps)
    ? suggestion.steps.filter((s) => stepKeys.includes(s))
    : [];
  // The model can identify new subjects. Never let it drop a known source or override an edited plan on a follow-up.
  if (!previous || /增加|加上|补充|加入|再加/.test(q)) {
    for (const id of suggested) {
      if (
        (id === 'count' && (point || (!event && !grid && !line))) ||
        (id === 'eventMatch' && (event || (!grid && !line && !point))) ||
        (id === 'density' && (line || (!event && !grid && !point))) ||
        (id === 'first' && (grid || (!event && !line && !point))) ||
        (id === 'change' && !single && change) ||
        (id === 'rate' && /人口|人均|万人/.test(q)) ||
        (id === 'lisa' && /集聚|热点|冷点|自相关|LISA|Moran|集群/i.test(q)) ||
        (id === 'correlation' &&
          /对比|联系|关系|相关|关联|影响|协同|耦合|是否.*越|是否.*高/.test(q.replace(/自相关/g, '')))
      )
        steps.add(id);
    }
  }
  if (event) steps.add('eventMatch');
  if (/上卷|双尺度|跨尺度|上级区域/.test(q)) {
    steps.add('rollup');
    steps.add('scaleCompare');
  }
  if (point) steps.add('count');
  if (/万人|人口标准化|人均/.test(q) || (/人口/.test(q) && steps.has('count'))) steps.add('rate');
  if (line) steps.add('density');
  if (grid || ((single || change) && (steps.has('first') || steps.has('change')))) {
    if (single) {
      // Do not silently select either end of the old range on a path switch.
      if (steps.has('change') && !years.size && i.period.includes('–')) i.period = '';
      steps.delete('change');
    }
    steps.add(change || steps.has('change') ? 'change' : 'first');
  }
  if (/集聚|热点|冷点|自相关|LISA|Moran/i.test(q)) steps.add('lisa');
  if (
    /相关|关系|关联|对照|影响|耦合|协同|是否.*越/.test(q.replace(/自相关/g, '')) ||
    asksAboutLink(q) ||
    i.populationPair
  )
    steps.add('correlation');
  if (
    previous?.design?.intent.populationPair &&
    !i.populationPair &&
    !steps.has('density') &&
    !steps.has('first') &&
    !steps.has('change')
  )
    steps.delete('correlation');
  if (
    previous?.domain === 'custom' &&
    previous.design?.intent.limitation.startsWith('这是本地语义') &&
    (line || event || point || grid)
  )
    i.limitation = '';
  const remove = (re: RegExp, ...ids: Step[]) => {
    if (re.test(q)) for (const id of ids) steps.delete(id);
  };
  remove(/(?:取消|去掉|不做|不要|不看|移除).{0,3}(?:集聚|热点|自相关|LISA|Moran)/i, 'lisa');
  remove(/(?:取消|去掉|不做|不要|不看|移除).{0,3}相关/, 'correlation');
  remove(/(?:取消|去掉|不做|不要|移除).{0,3}(?:双尺度|上卷)/, 'scaleCompare', 'rollup');
  remove(/(?:取消|去掉|不做|不要|移除).{0,3}(?:路网|线网|河网)/, 'density');
  remove(/(?:取消|去掉|不做|不要|移除).{0,3}人口/, 'rate');
  const p = makePlan(q, domain, [...steps], suggestion ? 'model' : 'rules');
  if (previous && previous.domain === domain) {
    if (!/巷道|街道|合计|全部/.test(q)) p.selection = previous.selection;
    if (domain === 'weifang' && !/20\d\d/.test(q)) p.year = previous.year;
    if (domain === 'custom') p.title = previous.title;
    if (
      domain === 'chicago' &&
      !/热点|自相关|集聚|LISA/i.test(q) &&
      !previous.steps.some((s) => s.id === 'lisa' && s.enabled)
    )
      p.steps = p.steps.filter((s) => s.id !== 'lisa');
  }
  if (domain === 'chicago' && /不做|取消|去掉/.test(q) && !steps.has('lisa'))
    p.steps = p.steps.filter((s) => s.id !== 'lisa');
  if (domain === 'custom' && steps.has('eventMatch') && steps.has('count') && !/事件点位/.test(q))
    i.limitation = '事件表与点位统计暂需分开运行，请按同一边界分别计算，再在工作台合并指标。';
  p.design = describe(p, i, unsafe ? '' : answer);
  if (
    domain === 'custom' &&
    p.design.metrics.length &&
    (!previous ||
      previous.design?.intent.region !== i.region ||
      previous.design?.metrics.map((m) => m.name).join() !== p.design.metrics.map((m) => m.name).join())
  )
    p.title = [i.region, p.design.metrics.map((m) => m.name).join('与')]
      .filter(Boolean)
      .join(' · ')
      .slice(0, 80);
  return p;
}
function validateShape(raw: unknown): GuidePlan {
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
      steps: p.steps.map((s) => ({
        id: s.id,
        label: s.id === 'eventMatch' ? '县镇村名称规范化与批次匹配' : stepNames[s.id],
        enabled: s.enabled,
      })),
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
    (enabled.has('first') && (!roles.has('firstGrid') || enabled.has('change'))) ||
    (enabled.has('change') && (!roles.has('firstGrid') || !roles.has('lastGrid')))
  )
    throw Error('计算步骤缺少必要的数据角色');
  if (!['count', 'density', 'first', 'change', 'eventMatch'].some((k) => enabled.has(k as Step)))
    throw Error('请至少选择一项可计算的数据来源');
  if (p.domain === 'custom') {
    const required = requiredRoles([...enabled]);
    const merged =
      ['count', 'density', 'first', 'change', 'eventMatch'].filter((id) => enabled.has(id as Step)).length >
      1;
    if (
      merged !== enabled.has('join') ||
      enabled.has('eventMatch') !== enabled.has('audit') ||
      roles.size !== required.length ||
      required.some((id) => !roles.has(id))
    )
      throw Error('请核对合并、审计步骤和输入数据的依赖');
    if (enabled.has('scaleCompare') && enabled.has('correlation'))
      throw Error('请选择单尺度或双尺度相关分析');
  }
  if (p.domain === 'chicago' && [...enabled].some((s) => !['count', 'lisa', 'correlation'].includes(s)))
    throw Error('芝加哥示例不支持该步骤，请使用自定义研究');
  return {
    title: str(p.title, 80) || '研究方案',
    domain: p.domain,
    roles: p.roles.map((r) => ({ id: r.id, label: roleNames[r.id], builtin: p.domain !== 'custom' })),
    steps: stepKeys.flatMap((id) => (enabled.has(id) ? [{ id, label: stepNames[id], enabled: true }] : [])),
    alternatives: allowed,
    selection: [...new Set(p.selection)],
    source: ['model', 'bge', 'rules', 'template'].includes(p.source) ? p.source : 'rules',
    note: str(p.note, 300),
  };
}

export function validateGuide(raw: unknown, draft = false): GuidePlan {
  const p = validateShape(raw);
  const d = (raw as GuidePlan).design;
  p.design = describe(p, readIntent(d?.intent), short(d?.answer, 300));
  if (!draft && p.design.blockers.length) throw Error(p.design.blockers.join(' '));
  return p;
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
export async function planGuide(question: string, previous?: GuidePlan): Promise<GuidePlan> {
  const fallback = ruleGuide(question, previous);
  if (fallback.domain !== 'custom' && !previous) return fallback;
  const model = process.env.LLM_PLANNER_MODEL?.trim();
  if (model && isLLMConfigured()) {
    try {
      const response = await getLLMClient().chat.completions.create(
        {
          model,
          temperature: 0,
          max_tokens: 720,
          ...(/^https:\/\/api\.deepseek\.com(\/|$)/.test(process.env.LLM_BASE_URL || '')
            ? { thinking: { type: 'disabled' }, response_format: { type: 'json_object' as const } }
            : {}),
          messages: [
            {
              role: 'system',
              content:
                '你是 GeoCSV 空间研究规划师。只返回 JSON {"region":"","scale":"","event":"","point":"","line":"","cover":"","steps":[],"answer":"","limitation":""}。根据上一版方案回答最新追问，保留未改条件。只抽取问题中明确的地名、尺度和对象短语，未知留空。steps 选 count 点位、rate 每万人、eventMatch 业务台账、density 线网、first 单期分类占比、change 两期变化、correlation 相关、lisa 集聚。征地与建成区关系必须含 eventMatch、first 或 change、correlation。answer 优先回答追问。只用一两句中文说明研究假设或解释最新调整，勿重复目标、公式和限制。以 suppliedDesign 中的指标和口径为准，只有前两项配对计算相关。勿输出步骤英文名。事件只按区域编码挂接，不能判断地块落在建成区内外，单期不能推断扩张，行政单元相关不能说明因果。说明研究思路和可检验假设，区分建议和已知条件，不声称已运行、不虚构数据或结果、不指定未经核实的来源或类别编码。仅在所求核心指标无对应算子时填写 limitation 解释限制，缺少文件或年份不算能力限制。禁止输出代码、路径或指令。',
            },
            {
              role: 'user',
              content: JSON.stringify({
                suppliedDesign: {
                  goal: fallback.design?.goal,
                  metrics: fallback.design?.metrics,
                  blockers: fallback.design?.blockers,
                },
                previous: previous && {
                  title: previous.title,
                  intent: previous.design?.intent,
                  steps: previous.steps.map((s) => s.id),
                  answer: previous.design?.answer,
                },
                question,
              }),
            },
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
      if (
        Array.isArray(value?.steps) &&
        value.steps.every((s: Step) => stepKeys.includes(s)) &&
        short(value.answer)
      )
        return ruleGuide(question, previous, value);
    } catch {
      /* Preserve a usable local plan when the provider is unavailable. */
    }
  }
  if (!previous && fallback.domain === 'custom' && !fallback.steps.length) {
    const step = await semantic(question);
    if (step) {
      const p = makePlan(question, 'custom', [], 'bge');
      p.design = describe(
        p,
        readIntent({
          limitation: '这是本地语义推测，可能需要「' + stepNames[step] + '」。请补充具体研究对象后再运行。',
        }),
      );
      return p;
    }
  }
  return fallback;
}

export function createGuideRouter(pool: Pool) {
  const r = Router();
  let ready: Promise<unknown> | undefined;
  const init = () =>
    (ready ??= pool
      .query(
        'CREATE TABLE IF NOT EXISTS geocsv_guide_templates(id uuid PRIMARY KEY, name text NOT NULL, plan jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()); ALTER TABLE geocsv_guide_templates ADD COLUMN IF NOT EXISTS owner_id uuid',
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
      const prior = req.body?.previous;
      let previous: GuidePlan | undefined;
      if (prior) {
        if (
          prior.domain === 'custom' &&
          Array.isArray(prior.steps) &&
          prior.steps.every((s: { id: Step }) => ['lisa', 'correlation'].includes(s?.id))
        ) {
          previous = makePlan(
            str(prior.title),
            'custom',
            prior.steps.map((s: { id: Step }) => s.id),
            'rules',
          );
          previous.design = describe(previous, readIntent(prior.design?.intent));
        } else previous = validateGuide(prior, true);
      }
      res.json(await planGuide(question, previous));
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
            'SELECT id,name,plan,created_at FROM geocsv_guide_templates WHERE owner_id=$1 ORDER BY created_at DESC LIMIT 50',
            [res.locals.owner],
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
              steps: (['eventMatch', 'audit', 'rollup', 'scaleCompare'] as Step[]).map((id) => ({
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
      generic.design = describe(
        generic,
        readIntent(
          plan.domain === 'custom'
            ? { ...plan.design?.intent, region: '', scale: '', period: '', targetClass: '' }
            : undefined,
        ),
      );
      await init();
      res
        .status(201)
        .json(
          (
            await pool.query(
              'INSERT INTO geocsv_guide_templates(id,name,plan,owner_id) VALUES($1,$2,$3,$4) RETURNING id,name,plan,created_at',
              [randomUUID(), name, generic, res.locals.owner],
            )
          ).rows[0],
        );
    } catch (e) {
      res.status(400).json({ error: (e as Error).message });
    }
  });
  return r;
}
