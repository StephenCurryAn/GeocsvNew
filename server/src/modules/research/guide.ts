import { editsScope, refineVariables, tableScope } from './tableScope';
import {
  describe,
  readIntent,
  short,
  roles as roleNames,
  steps as stepNames,
  requiredRoles,
  hasObservationTable,
  tableFromQuestion,
  tablePlan,
  pairOptions,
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
import { agentInfo, agentMode, AgentError, type AgentMode } from './researchAgent';
import { addGuidance, plannerHistory, suggest, type Suggestion } from './plannerAgent';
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
    !(previous.table && editsScope(question)) &&
    /为什么|为何|什么意思|有什么区别|怎么理解|解释一下|如何计算|怎么算|哪里找|哪里下载|数据来源|需要哪些数据/.test(
      question,
    ) &&
    !/改为|换成|增加|去掉|改成/.test(question)
  ) {
    const d = previous.design;
    const local =
      previous.table && /来源|数据|下载/.test(question)
        ? '请把' +
          previous.table.variables.join('、') +
          '按同一天或同一地点放在一行，另用一列标明日期或地点。每个指标用同一种单位，缺失值保留空白。'
        : /来源|数据|下载/.test(question)
          ? '可以按下方数据清单准备文件。先确定边界与研究年份，再核对每项数据的字段、覆盖范围和来源。'
          : /去重|记录|批次/.test(question)
            ? '同一批次可能有多条明细。按批次在单元内只计一次，按记录则保留所有命中行。跨单元的同一批次仍会分别关联。'
            : /单期|两期|扩张/.test(question)
              ? '单期回答哪里占比高，两期才能回答哪里增长快。两期占比之差以百分点表示。'
              : /相关|因果|[Pp]earson|[Ss]pearman/.test(question)
                ? 'Pearson 描述线性关系，Spearman 比较排序的一致性。两者都只使用两个变量都有值的单元，不能据此推断因果。'
                : d.metrics.map((m) => m.name + '按“' + m.formula + '”计算。').join('') || d.goal;
    return {
      ...previous,
      source: suggestion ? 'model' : 'rules',
      design: { ...d, answer: unsafe ? local : answer || local },
    };
  }
  const q = question;
  const event = /台账|征地|土地征收|征收批次|企业登记|行政处罚|事件表/i.test(q);
  const point = /点位|设施|医院|医疗|学校|教育|投诉|坑洞|POI|每万人|公园|药店|充电桩|公交站/i.test(q);
  const line = /路网|道路|线网|河网|河流|水系/i.test(q);
  const grid = /覆被|栅格|建成|建设用地|开发强度|绿地|耕地|水体|林地|土地利用|城镇扩张/i.test(q);
  const spatialInput = event || point || line || grid || /双尺度|上卷/.test(q);
  // A new research question starts a new topic. Scope-only edits and new inputs extend the current plan.
  const fresh =
    previous &&
    spatialInput &&
    !/增加|加上|加入|补充|再加|继续|也看|改用|还是|按记录/.test(q) &&
    (/换个问题|换个课题|重新研究|重新分析|我想(?:了解|研究|知道|分析)/.test(q) ||
      (previous.table && !/已有|表格|数值列/.test(q)));
  if (fresh) previous = undefined;
  const i = inferIntent(question, previous?.design?.intent, suggestion);
  const columns =
    !spatialInput || hasObservationTable(question)
      ? tableFromQuestion(question, i.region, suggestion?.variables)
      : undefined;
  const table = columns ?? (!spatialInput ? previous?.table : undefined);
  if (table) {
    const same = previous?.table?.variables.join('|') === table.variables.join('|');
    const scope = tableScope(question, i, previous?.table ? previous.design?.intent : undefined);
    let t = same && previous?.table ? previous.table : table;
    if (previous?.table && !columns) {
      const names = [...t.variables];
      const replace = q.match(
        /(?:把|将)?([^，。？！,?]+?)(?:换成|替换为|改为|改成|改用)([^，。？！,?]{1,24})[。！]?$/,
      );
      const add = q.match(
        /^(?:再)?(?:加上|加|增加|加入|补充)(?:一个指标|一项指标|指标)?[ ：:]*([^，。？！,?]{1,24})[。！]?$/,
      );
      if (replace) {
        const at = names.findIndex((v) => replace[1].trim().endsWith(v));
        if (at >= 0 && !names.includes(replace[2].trim())) names[at] = replace[2].trim();
      } else if (
        add &&
        names.length < 6 &&
        !names.includes(add[1].trim()) &&
        !/方法|分析|相关|年份|数据|按天|比较/.test(add[1])
      ) {
        const extra = add[1].trim();
        if (extra) names.push(extra);
      }
      if (names.length > t.variables.length)
        t = {
          ...t,
          pairs: [
            ...t.pairs,
            ...pairOptions(names)
              .filter((p) => p.right === names[names.length - 1])
              .map((p) => p.id),
          ],
        };
      t = { ...t, variables: names };
    }
    if (previous?.table && !columns) t = refineVariables(t, question);
    const p = tablePlan(t, scope, suggestion ? 'model' : 'rules', unsafe ? '' : answer);
    if (
      same &&
      previous &&
      scope.region === previous.design?.intent.region &&
      previous.table?.variables.join('|') === t.variables.join('|')
    )
      p.title = previous.title;
    return p;
  }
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
    previous?.domain === domain && !previous.table
      ? previous.steps.filter((s) => s.enabled).map((s) => s.id)
      : [],
  );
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
        (id === 'count' && (point || (!!i.point && q.includes(i.point)))) ||
        (id === 'eventMatch' && (event || (!!i.event && q.includes(i.event)))) ||
        (id === 'density' && (line || (!!i.line && q.includes(i.line)))) ||
        (id === 'first' && (grid || (!!i.cover && q.includes(i.cover)))) ||
        (id === 'change' && !single && change && (grid || (!!i.cover && q.includes(i.cover)))) ||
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
  remove(/(?:取消|去掉|不做|不要|移除).{0,3}(?:路网|线网|河网|道路|河流|水系)/, 'density');
  remove(
    /(?:取消|去掉|不做|不要|不看|移除).{0,3}(?:台账|征地|事件表)/,
    'eventMatch',
    'rollup',
    'scaleCompare',
    'audit',
  );
  remove(/(?:取消|去掉|不做|不要|不看|移除).{0,3}(?:建成区|绿地|栅格|覆被)/, 'first', 'change');
  remove(/(?:取消|去掉|不做|不要|移除).{0,3}人口/, 'rate');
  const p = makePlan(q, domain, [...steps], suggestion ? 'model' : 'rules');
  if (previous && previous.domain === domain && !previous.table) {
    if (!/巷道|街道|合计|全部/.test(q)) p.selection = previous.selection;
    if (domain === 'weifang' && !/20\d\d/.test(q)) p.year = previous.year;
    if (domain === 'custom') {
      p.title = previous.title;
      p.paused = previous.paused;
    }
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
  if (p.table !== undefined) {
    const { variables, pairs, methods } = p.table ?? {};
    const unique = (arr: unknown, n: number): arr is string[] =>
      Array.isArray(arr) &&
      arr.length <= n &&
      new Set(arr).size === arr.length &&
      arr.every((x) => typeof x === 'string');
    if (
      p.domain !== 'custom' ||
      !unique(variables, 6) ||
      variables.length < 2 ||
      variables.some((v) => !short(v) || short(v) !== v) ||
      !unique(pairs, 15) ||
      pairs.some((id) => !pairOptions(variables).some((opt) => opt.id === id)) ||
      !unique(methods, 2) ||
      methods.some((m) => !['pearson', 'spearman'].includes(m)) ||
      !Array.isArray(p.roles) ||
      p.roles.length !== 1 ||
      p.roles[0]?.id !== 'observations' ||
      !Array.isArray(p.steps) ||
      p.steps.length !== 1 ||
      p.steps[0]?.id !== 'correlation' ||
      p.steps[0]?.enabled !== true
    )
      throw Error('请核对表格指标、比较组合与方法');
    const next = tablePlan(
      { variables, pairs, methods },
      readIntent(p.design?.intent),
      p.source === 'model' ? 'model' : 'rules',
    );
    return { ...next, title: str(p.title, 80) || next.title };
  }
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
  // Suspended choices are UI preferences only; the execution plan never depends on them.
  const paused = (raw as GuidePlan).paused;
  if (draft && paused && !p.table && p.domain === 'custom') {
    p.paused = {};
    for (const k of stepKeys) {
      const ids = paused[k];
      if (Array.isArray(ids) && !p.steps.some((s) => s.id === k))
        p.paused[k] = stepKeys.filter((id) => ids.includes(id));
    }
  }
  p.design = describe(p, p.table ? p.design!.intent : readIntent(d?.intent), short(d?.answer, 300));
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
export async function planGuide(
  question: string,
  previous?: GuidePlan,
  mode: AgentMode = 'auto',
  history: Awaited<ReturnType<typeof plannerHistory>> = [],
  selected: Role[] = [],
): Promise<GuidePlan> {
  const fallback = ruleGuide(question, previous);
  const info = agentInfo();
  if (mode !== 'local' && (info.configured || mode === 'model')) {
    try {
      const proposal = await suggest(question, fallback, previous, history, selected);
      // The model supplies semantics. The same dependency compiler handles every mode.
      const p = ruleGuide(question, previous, proposal);
      if (p.source === 'model') {
        if (p.domain !== 'custom' && p.design && proposal.answer)
          p.design.answer = short(proposal.answer, 300);
        addGuidance(p, proposal);
        p.agent = { provider: info.provider, model: info.model, context: history.length };
      }
      return p;
    } catch (error) {
      const reason = error instanceof AgentError ? error.message : '模型建议无法验证';
      if (mode === 'model') throw Error(reason + '，可切换自动或仅本地模式');
      fallback.agent = { fallback: reason };
    }
  }
  if (
    !previous &&
    fallback.domain === 'custom' &&
    !fallback.steps.length &&
    !/^(?:你好|您好|hello|hi|嗨)[！!。\s]*$/i.test(question)
  ) {
    const step = await semantic(question);
    if (step) {
      const p = makePlan(question, 'custom', [], 'bge');
      p.agent = fallback.agent;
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
  r.get('/agent', (_req, res) => res.json(agentInfo()));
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
          !prior.table &&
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
      const mode = agentMode(req.body.mode);
      const context = req.body.context;
      const history =
        previous && context && mode !== 'local' && agentInfo().configured
          ? await plannerHistory(pool, res.locals.owner, context.id, context.revision)
          : [];
      const selected = previous?.roles
        .filter((r) => Array.isArray(req.body.selected) && req.body.selected.includes(r.id))
        .map((r) => r.id);
      res.json(await planGuide(question, previous, mode, history, selected));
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
            ? { ...plan.design?.intent, region: '', scale: '', period: '', uncertain: [], targetClass: '' }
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
