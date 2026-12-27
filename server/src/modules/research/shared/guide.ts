export const roles = {
  observations: '指标数据表',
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
  eventMatch: '事件表按编码挂接',
  audit: '核查命中记录与漏配',
  rollup: '按事件键上卷去重',
  density: '线网裁剪与密度',
  first: '单期分类占比',
  change: '两期分类占比与变化',
  join: '按空间单元合并指标',
  correlation: 'Pearson / Spearman 相关探索',
  scaleCompare: '全量与同源双尺度相关对照',
  lisa: 'Moran / LISA 集聚检验',
} as const;
export type Role = keyof typeof roles;
export type Step = keyof typeof steps;
export type ScopeKey = 'region' | 'scale' | 'period';
export type Intent = {
  uncertain?: ScopeKey[];
  region: string;
  scale: string;
  period: string;
  event: string;
  point: string;
  line: string;
  cover: string;
  measure: 'batch' | 'records' | 'area' | 'total';
  populationPair: boolean;
  targetClass: string;
  limitation: string;
};
export type AgentMode = 'auto' | 'local' | 'model';
export type AgentInfo = { configured: boolean; provider?: string; model?: string };
export type Design = {
  guidance?: { hypothesis: string; review: string; tips: Partial<Record<Role, string>> };
  intent: Intent;
  goal: string;
  answer: string;
  paths: { title: string; detail: string; action?: 'first' | 'change' | 'count' | 'rate' | 'lisa' }[];
  metrics: { name: string; formula: string; unit: string; field: string }[];
  questions: string[];
  cautions: string[];
  blockers: string[];
};

export type Plan = {
  table?: TableStudy;
  paused?: Partial<Record<Step, Step[]>>;
  design?: Design;
  agent?: { provider?: string; model?: string; fallback?: string; context?: number; edited?: boolean };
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
export function requiredRoles(ids: Step[]): Role[] {
  const r: Role[] = ['areas'];
  if (ids.includes('count') || ids.includes('rate')) r.push('points');
  if (ids.includes('eventMatch')) r.push('eventTable');
  if (ids.includes('rollup')) r.push('parentAreas');
  if (ids.includes('rate')) r.push('population');
  if (ids.includes('density')) r.push('lines');
  if (ids.includes('first')) r.push('firstGrid');
  if (ids.includes('change')) r.push('firstGrid', 'lastGrid');
  return r;
}
export const short = (v: unknown, n = 36) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
export function readIntent(raw?: Partial<Intent>): Intent {
  return {
    uncertain: (['region', 'scale', 'period'] as const).filter(
      (k) => !short(raw?.[k]) && Array.isArray(raw?.uncertain) && raw.uncertain.includes(k),
    ),
    region: short(raw?.region),
    scale: short(raw?.scale),
    period: short(raw?.period),
    event: short(raw?.event),
    point: short(raw?.point),
    line: short(raw?.line),
    cover: short(raw?.cover),
    measure:
      raw?.measure === 'records' || raw?.measure === 'area' || raw?.measure === 'total'
        ? raw.measure
        : 'batch',
    targetClass: short(raw?.targetClass, 10),
    populationPair: raw?.populationPair === true,
    limitation: short(raw?.limitation, 120),
  };
}

export function describe(plan: Plan, i: Intent, answer = ''): Design {
  if (plan.table) return describeTable(plan.table, i, answer);
  const has = (id: Step) => plan.steps.some((s) => s.enabled && s.id === id);
  const grid = has('first') || has('change'),
    change = has('change');
  const event = i.event || '事件',
    point = i.point || '点位',
    line = i.line || '线网',
    cover = i.cover || '目标类别';
  const metrics: Design['metrics'] = [],
    paths: Design['paths'] = [],
    questions: string[] = [],
    cautions: string[] = [],
    blockers: string[] = [];
  const add = (name: string, formula: string, unit: string, field: string) =>
    metrics.push({ name, formula, unit, field });
  let goal = '';
  if (plan.domain === 'chicago') {
    i = { ...i, region: '芝加哥', scale: '社区', period: '2024 年 1 月' };
    goal = '按社区统计 311 坑洞投诉，比较街道和巷道口径下的空间分布。';
    answer = has('lisa')
      ? '分别检验所选口径的集聚特征。选择街道和巷道两个口径，运行后可对照两张图上的高值集聚区。'
      : '按所选口径统计投诉，启用集聚检验后可查看热点。';
    if (plan.selection.includes('street') || plan.selection.includes('both'))
      add('街道坑洞投诉', '社区内街道坑洞投诉记录数', '条', '街道坑洞投诉');
    if (plan.selection.includes('alley') || plan.selection.includes('both'))
      add('巷道坑洞投诉', '社区内巷道坑洞投诉记录数', '条', '巷道坑洞投诉');
    if (plan.selection.includes('both'))
      add('全部坑洞投诉', '街道与巷道投诉记录数之和', '条', '全部坑洞投诉');
    paths.push(
      { title: '分口径比较', detail: '分别选择街道与巷道，运行后可双屏核对热点。' },
      { title: '合计统计', detail: '将两类投诉相加，观察整体分布。' },
    );
    if (has('correlation') && !plan.selection.includes('both') && plan.selection.length < 2)
      blockers.push('相关分析需要同时选择街道和巷道，或取消相关步骤。');
  } else if (plan.domain === 'weifang') {
    i = { ...i, region: '潍坊市', scale: '街镇与村居', period: plan.year + ' 年' };
    answer = '先检查征地台账的地名匹配质量，再比较全量与同源样本。可以调整台账年度与参与对照的尺度。';
    goal = '比较路网密度与征地批次密度在街镇、村居尺度上的相关性，检查漏配对结果的影响。';
    add('路网密度', '区内道路线长 ÷ 单元面积', 'km/km²', 'road');
    add('征地批次密度', '单元内去重批次数 ÷ 单元面积 × 100', '批/100 km²', 'density');
    paths.push(
      { title: '街镇全量', detail: '保留可定位至街镇的批次。' },
      { title: '同源对照', detail: '仅用村居命中的批次，按街镇上卷去重后对照村居结果。' },
    );
    cautions.push('两项密度共用面积分母，需用原始计数复核。形态快照与台账年度可能不同。');
  } else {
    if (grid) {
      add(
        cover + (change ? '占比变化' : '占比'),
        change ? '末期占比 − 基期占比' : cover + '有效像元数 ÷ 全部有效像元数 × 100',
        change ? '百分点' : '%',
        change ? '分类占比变化' : '基期分类占比',
      );
      paths.push(
        {
          title: '单期现状',
          detail:
            '用一期分类栅格刻画各单元的' +
            cover +
            '占比。' +
            (has('eventMatch') ? '对照同期或后续台账，考察区位差异。' : ''),
          action: change ? 'first' : undefined,
        },
        {
          title: '两期变化',
          detail:
            '用同口径的两期栅格计算占比增减。' +
            (has('eventMatch')
              ? '对照区间内的台账，考察变化与' + event + '活动的关系。'
              : '区分存量与增量。'),
          action: change ? undefined : 'change',
        },
      );
      if (!i.targetClass) questions.push('请核对分类图例，哪个编码代表' + cover + '？');
      else cautions.push('将按类别编码 ' + i.targetClass + ' 统计，请绑定栅格后核对。');
      if (i.cover === '建成区')
        cautions.push('土地覆被中的建成类是代理指标，需核实它与官方建成区边界的差异。');
    }

    if (has('eventMatch')) {
      if (i.measure === 'area') {
        add(event + '总面积', '按单元分摊后汇总面积', '公顷', '');
        blockers.push(
          '暂不支持直接汇总台账面积。跨单元批次不能重复计入整批面积。请先按地块分摊并按区域汇总，在工作台用属性挂接，或改用批次密度。',
        );
      } else if (i.measure === 'records')
        add(event + '命中记录数', '单元内有事件键且编码匹配的行数，保留重复行', '条', '命中记录');
      else if (i.measure === 'total') add(event + '批次数', '单元内不同事件键的数量', '批', '单元事件关联');
      else add(event + '批次密度', '单元内去重批次数 ÷ 单元面积 × 100', '批/100 km²', '事件关联密度');
      cautions.push(
        '同批跨单元会分别关联，不能直接相加为全市批次。按记录统计会保留重复行。检查空键、漏配及其区域分布，避免把漏配当作零事件。',
      );
      if (i.measure === 'batch')
        questions.push('台账是一行一批还是一批多行？默认按单元内批次去重，也可按记录计数。');
    }
    if (has('density')) add(line + '密度', '单元内线长 ÷ 单元面积', 'km/km²', '线网密度');
    if (has('count')) {
      if (has('rate') && i.populationPair) {
        add('人口规模', '按区域编码匹配常住人口', '人', '人口');
        add(point + '数量', '单元内有效点位数', '个', '点位数');
      } else if (has('rate'))
        add('每万人' + point + '数', '单元内点位数 ÷ 常住人口 × 10,000', '个/万人', '每万人点位数');
      else add(point + '密度', '单元内点位数 ÷ 单元面积 × 100', '个/100 km²', '每百平方公里点位数');
      if (i.populationPair && has('rate'))
        paths.push({ title: '供需匹配', detail: '比较人口规模与设施数量，同步生成每万人点位数。' });
      if (!grid)
        paths.push(
          {
            title: '空间供给',
            detail: '按区域面积比较点位分布。',
            action: has('rate') ? 'count' : undefined,
          },
          {
            title: '人口标准化',
            detail: '补充同年人口表，比较每万人的设施数。',
            action: !has('rate') || i.populationPair ? 'rate' : undefined,
          },
        );
    }
    if (!paths.length && metrics.length)
      paths.push(
        { title: '区域比较', detail: '按统一边界汇总并比较指标分布。' },
        {
          title: '空间集聚',
          detail: '用相邻关系检验高值或低值是否集中。',
          action: has('lisa') ? undefined : 'lisa',
        },
      );
    if (has('scaleCompare')) {
      metrics.length = 0;
      add('边界对照指标', '选取两级边界中含义和单位一致的数值字段', '依字段', '');
      add('事件关联密度', '单元内去重事件数 ÷ 单元面积 × 100', '次/100 km²', '事件关联密度');
      if (grid || has('density') || i.measure !== 'batch')
        blockers.push(
          '双尺度对照只支持两级边界已有的数值字段与去重事件密度。请先把指标写入边界或取消双尺度。',
        );
    }
    const pair = has('correlation') || has('scaleCompare');
    const names = metrics.map((m) => m.name);
    goal =
      '在' +
      (i.region || '研究区') +
      '，按' +
      (i.scale || '街道或乡镇（建议）') +
      (pair && names.length >= 2
        ? '比较' + names[0] + '与' + names[1] + '，检验两者是否相关。'
        : '分析' + (names.join('、') || '待确认指标') + '的空间分布。');
    if (!i.region || !i.scale || !i.period || (change && !i.period.includes('–')))
      questions.unshift(
        [
          !i.region ? '研究地区' : null,
          !i.scale ? '统计尺度' : null,
          !i.period || (change && !i.period.includes('–')) ? (change ? '起止年份' : '统计年份') : null,
        ]
          .filter(Boolean)
          .join('、') + '如何确定？',
      );
    if (i.limitation) blockers.push(i.limitation);
    if (!metrics.length) blockers.push('请告诉我具体想比较哪些指标，以及你手头的数据是一张表还是地图。');
    else if (pair && metrics.length < 2)
      blockers.push('相关分析缺少第二个可计算变量，请补充另一项指标或取消相关分析。');
    if (pair && metrics.length > 2) cautions.push('本次只检验 X 与 Y，其余指标可在工作台另选配对。');
    if (pair && metrics.length >= 2)
      cautions.push(
        metrics.slice(0, 2).some((m) => m.unit.includes('km²'))
          ? '相关不代表因果。检查面积等共同分母的影响，用原始计数、分组或不同尺度复核。'
          : '相关不代表因果。请检查极端值、样本量和统计尺度对结果的影响。',
      );
  }
  if (!answer && !blockers.length && plan.domain === 'custom') {
    if (grid && has('eventMatch') && has('correlation')) {
      answer = change
        ? '可以检验占比增长较快的单元，是否也有更多' +
          event +
          '活动。需要同一套边界、两期分类图以及这段时间的台账。'
        : '建议先做单期比较，看看' +
          cover +
          '占比较高的单元，' +
          event +
          '活动是否更集中。如果关注扩张，需要再加一期分类栅格。';
    } else if (has('rate') && i.populationPair)
      answer =
        '先比较人口多的地方是否有更多设施，再用每万人设施数检查供给差异。供给数量不能说明出行是否方便。';
    else if (has('count'))
      answer = '先检查各单元的点位分布。如果关注人均服务水平，需要同年人口和相同的区域编码。';
    else if (has('eventMatch'))
      answer = '先按编码把台账匹配到统计单元，检查漏配，再决定能否比较不同地区的事件强度。';
  }
  return { intent: i, goal, answer: short(answer, 300), metrics, paths, questions, cautions, blockers };
}

// The variable names come from this question. Only validated calculations are selectable.
export type TableStudy = {
  variables: string[];
  pairs: string[];
  methods: ('pearson' | 'spearman')[];
};

export function pairOptions(names: string[]) {
  return names.flatMap((left, i) =>
    names.slice(i + 1).map((right, j) => ({ id: i + '-' + (i + j + 1), left, right })),
  );
}
export function hasObservationTable(question: string) {
  return /(?:已有|已准备好|有一张|有一份).{0,10}(?:数据表|指标表|表格|CSV)|(?:CSV|表格|数据表|指标表)\s*(?:中|里)|两列|数值列/i.test(
    question,
  );
}

export function tableFromQuestion(
  question: string,
  region: string,
  proposed?: string[],
): TableStudy | undefined {
  const q = question.trim().replace(/[？?。！!]+$/, '');
  if (
    !/关系|相关|关联|有无联系|有关|影响|联系|一起变化|随.*变化/.test(q) ||
    /自相关|因果|回归|预测|空间集聚|缓冲区|可达性/.test(q)
  )
    return;
  // Local fallback parses a coordinated list, without a city or subject vocabulary.
  const subject = q
    .replace(/^.*(?:知道|研究|分析|比较|探讨|了解|请问|看看|看一下|看下|帮我看|请帮我|能否分析)/, '')
    .replace(
      /^(?:(?:我)?(?:已有|已准备好|有一张|有一份))?(?:CSV|表格|数据表|指标表)\s*(?:中|里)?的?[，,：:\s]*/i,
      '',
    )
    .replace(/^(?:在|关于|对)?/, '')
    .replace(/^(?:[\u4e00-\u9fa5]{2,8}?(?:市|省|自治区|城市群))的?/, '')
    .replace(
      /^(?:(?:19|20)\d\d年|近[一二三四五六七八九十\d]+年|按[日月年天]|每天|每日|逐日|每月|逐月|按天统计|的|，|\s)+/,
      '',
    )
    .split(
      /之间|有没|有无|是否|有没有|有什|什么关系|的关系|的相关|的关联|相关性|有关|关联性|存在|关系如何|相关吗|有联系/,
    )[0]
    .replace(/(?:两者|三者|的)$/, '');
  const split = subject
    .split(/以及|、|和|与|及|跟|(?<!相)对|，|,/)
    .map((x) => x.trim())
    .filter(Boolean);
  const extracted = proposed?.map((x) => short(x)).filter((x) => x && q.includes(x));
  const values = extracted && extracted.length >= 2 && extracted.length >= split.length ? extracted : split;
  const variables = [...new Set(values)];
  if (
    variables.length < 2 ||
    variables.length > 6 ||
    variables.some(
      (v) =>
        !v ||
        v.length > 24 ||
        v === region ||
        /你好|您好|如何|哪些|怎么|关系|相关|^[的与和]|[？?！!]/.test(v),
    )
  )
    return;
  return { variables, pairs: pairOptions(variables).map((p) => p.id), methods: ['pearson', 'spearman'] };
}
export function tablePlan(table: TableStudy, scope: Intent, source: Plan['source'], answer = ''): Plan {
  const { region, period, scale } = scope;
  const intent = readIntent({ region, period, scale, uncertain: scope.uncertain });
  const p: Plan = {
    domain: 'custom',
    source,
    table,
    title: [region, table.variables.join('、') + '的关系'].filter(Boolean).join(' · ').slice(0, 80),
    roles: [{ id: 'observations', label: roles.observations, builtin: false }],
    selection: [],
    alternatives: [],
    steps: [{ id: 'correlation', enabled: true, label: steps.correlation }],
    note: '对齐与统计在浏览器内完成。日期不会自动转换时区，地区名称不会自动筛选观测对象。',
  };
  p.design = describe(p, intent, answer);
  return p;
}
function describeTable(t: TableStudy, intent: Intent, answer: string): Design {
  const { variables, pairs, methods } = t;
  const chosen = pairOptions(variables).filter((p) => pairs.includes(p.id));
  const names = variables.join('、');
  const questions: string[] = [];
  if (!intent.region)
    questions.push(
      intent.uncertain?.includes('region')
        ? '范围有待核实，请更正研究范围。'
        : '还未指定地区，可按所选数据比较。',
    );
  if (!intent.scale)
    questions.push(
      intent.uncertain?.includes('scale')
        ? '统计尺度尚未确定，请确认每行代表什么。'
        : '未指定尺度。你希望按天、按月，还是按地区比较？',
    );
  if (!intent.period)
    questions.push(
      intent.uncertain?.includes('period')
        ? '时段尚未确定，请确认后再按年份筛选。'
        : '未指定时段。准备分析哪个时间段？',
    );
  const blockers: string[] = [];
  if (intent.uncertain?.length) blockers.push('有条件仍不确定，请先在「修改条件」中确认或明确清空。');
  if (!chosen.length) blockers.push('请至少勾选一组要比较的指标。');
  if (!methods.length) blockers.push('请至少勾选一种比较方法。');
  const example = chosen[0];
  const used = new Set(chosen.flatMap((p) => [p.left, p.right]));
  return {
    intent,
    goal:
      chosen.length > 1
        ? '分成 ' + chosen.length + ' 组，分别看两个指标是一起升降、反向变化，还是没有明显规律。'
        : example
          ? '先看' + example.left + '较高时，' + example.right + '通常也更高、反而更低，还是没有明显规律。'
          : '从下方选择你关心的两项指标。',
    answer:
      short(answer, 300) ||
      '可以把' + names + '分别导入或放在同一张表里。先核对每列的单位，再按同一时间或对象配对。',
    paths: [],
    metrics: variables
      .filter((v) => used.has(v))
      .map((name) => ({ name, formula: '表中对应的数值列', field: name, unit: '按原表' })),
    questions,
    cautions: ['每组只比较两项都有有效数值的行。一起变化不代表因果，季节或长期趋势也可能影响结果。'],
    blockers,
  };
}
