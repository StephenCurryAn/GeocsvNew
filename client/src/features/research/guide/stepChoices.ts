import { steps, type Plan, type Step } from './guideData.ts';

// Derive the editor from this plan's active inputs and the subjects the user can re-enable.
// This is independent of display order, and never offers an unrelated input just because we can process it.
export function stepChoices(plan: Plan, initialRoles = plan.roles) {
  if (plan.table) return [];
  const active = new Set(plan.steps.filter((s) => s.enabled).map((s) => s.id));
  const available = new Set(active);
  const fixed = new Set<Step>();
  for (const id of Object.keys(plan.paused ?? {}) as Step[])
    if (['count', 'eventMatch', 'first', 'change', 'density'].includes(id)) available.add(id);
  const has = (id: Step) => active.has(id);
  const roles = new Set([...plan.roles, ...initialRoles].map((r) => r.id));
  const intent = plan.design?.intent;
  const metrics = plan.design?.metrics ?? [];
  if (plan.domain === 'weifang') for (const id of active) fixed.add(id);
  else {
    if (roles.has('points')) available.add('count');
    if (roles.has('eventTable')) available.add('eventMatch');
    if (roles.has('lines')) available.add('density');
    if (roles.has('firstGrid')) {
      available.add('change');
      available.add('first');
    }
    if (has('count') && plan.domain === 'custom') available.add('rate');
    if (has('eventMatch') && intent?.measure !== 'area') {
      available.add('rollup');
      if (!has('density') && !has('change') && !has('first') && intent?.measure === 'batch')
        available.add('scaleCompare');
    }
    if (metrics.some((m) => m.field) && !has('scaleCompare')) available.add('lisa');
    if (metrics.filter((m) => m.field).length > 1 && !has('scaleCompare')) available.add('correlation');
    if (plan.domain === 'chicago') {
      fixed.add('count');
      if (plan.selection.includes('both') || plan.selection.length >= 2) available.add('correlation');
    }
    fixed.add('audit');
    fixed.add('join');
    const sources = [has('count'), has('eventMatch'), has('density'), has('first') || has('change')].filter(
      Boolean,
    ).length;
    if (sources === 1)
      for (const id of ['count', 'eventMatch', 'density', 'first', 'change'] as const)
        if (has(id)) fixed.add(id);
  }
  return (Object.keys(steps) as Step[])
    .filter((id) => available.has(id))
    .map((id) => ({
      id,
      enabled: has(id),
      fixed: fixed.has(id),
      label: plan.steps.find((s) => s.id === id)?.label ?? steps[id],
    }));
}

export const comparisons = {
  pearson: {
    title: '看数值变化',
    name: 'Pearson 线性相关',
    help: '一个指标增加时，另一个是否大致按固定幅度升降？',
    example: '图上的点落在一条上升直线上，Pearson 系数 r 为 1。偏离很远的个别点可能显著改变这个数。',
  },
  spearman: {
    title: '看排序变化',
    name: 'Spearman 秩相关',
    help: '把两项指标分别从小到大排序，顺序是否相近？',
    example: '两列的增幅不同，但从小到大的顺序完全一致，Spearman 系数 ρ 仍为 1。并列时取平均名次。',
  },
};
export function explainStep(plan: Plan, id: Step) {
  const d = plan.design,
    i = d?.intent;
  const unit = i?.scale || '区域',
    event = i?.event || '事件',
    line = i?.line || '线路',
    point = i?.point || '点位',
    cover = i?.cover || '目标类别';
  const [first, second] = d?.metrics.map((m) => m.name) ?? [];
  const x = first || '第一个指标',
    y = second || '第二个指标';
  const info = (title: string, meaning: string, input: string, example: string, output: string) => ({
    title,
    meaning,
    input,
    example,
    output,
  });
  switch (id) {
    case 'count':
      return info(
        '数一数每个区域有多少' + (plan.domain === 'chicago' ? '投诉' : point),
        '用坐标找到每个点所在的区域，再分区计数。',
        '区域边界和点位坐标',
        '同一区域内有 8 个有效点，就计为 8。落在边界线上或区域外的点需单独核对。',
        '各区域的数量与密度',
      );
    case 'rate':
      return info(
        '按人口多少公平比较',
        '把数量换算为每一万人对应多少个，减少人口规模不同带来的影响。',
        '增加同一时期、按区域编码记录的人口表',
        '某地有 5 万人和 10 个点位，相当于每万人 2 个。人口缺失或为零时不能直接相除。',
        '每万人的' + point + '数',
      );
    case 'eventMatch':
      return plan.domain === 'weifang'
        ? info(
            '把征地批次对应到街镇与村居',
            '统一县、镇、村的地名写法，再把台账中的记录与当地边界对应起来。',
            '内置台账、街镇和村居数据',
            '同一村可能有两种写法。统一名称后再匹配，无法确定的记录留给人工核对。',
            '每个区域匹配到的征地批次和记录数',
          )
        : info(
            '把' + event + '记录分到各个' + unit,
            '“挂接”就是用表格和地图上相同的区域编号找到对应关系。',
            '含事件编号、区域编码的表格和带编码的区域边界',
            '同一批次在 A 区有 3 行明细，按批去重计 1 批，按记录计 3 条。编号匹配不能判断地块内外。',
            '各区域的去重数量和匹配行数',
          );
    case 'audit':
      return info(
        '检查有哪些记录没对上',
        '“漏配”指表里有记录，却没有找到对应区域。计算时自动核对。',
        '上一步的匹配记录，不用再上传文件',
        '100 行里有 7 行未匹配，需检查是否集中在同一个区域。没有匹配到不能当作没有发生。',
        '匹配与漏配情况',
      );
    case 'rollup':
      return info(
        '合并到上一级，重复的只算一次',
        '“上卷”就是从小区域汇总到大区域。“事件键”是区分每次事件的唯一编号。',
        '增加上级边界、上下两级编码和事件编号',
        '同一件事涉及两个村，两个村都属于同一乡镇。在乡镇一级只计 1 次。',
        '上级区域的去重数量',
      );
    case 'density':
      return info(
        '比较各区域的' + line + '疏密',
        '只保留区域内的线段，把总长度除以区域面积，便于比较大小不同的区域。',
        '区域边界和' + line + '的线状地图数据',
        '区域内共有 12 公里线路，面积为 4 平方公里，每平方公里就有 3 公里线路。',
        line + '密度，单位为 km/km²',
      );
    case 'first':
      return info(
        '看某一年的' + cover + '占比',
        '把分类地图看作一张方格纸，统计有效格子中有多少属于' + cover + '。每个小格叫作像元。',
        '一期分类地图和图例中的目标类别编码',
        '100 个有效格子有 30 个属于目标类别，占比为 30%。只有一期，无法判断增减。',
        '各区域的占比。切换到这里会替换两期变化',
      );
    case 'change':
      return info(
        '比较两期的' + cover + '增减',
        '先分别算两个时期的占比，再用后一期减前一期。',
        '两期分类地图，范围、网格和类别含义应一致',
        '占比从 30% 到 36%，增加了 6 个百分点。负值表示减少。',
        '占比变化，单位为百分点。替换单期计算',
      );
    case 'join':
      return info(
        '把同一地区的结果放到一起',
        '按相同的区域编码对齐各项指标，避免把不同地区的数据放在一起比较。',
        '前面算出的指标，不用额外上传',
        'A 区的' + x + '只与 A 区的' + y + '配对。名称相似但编码或边界不同，需要先核对。',
        '每个区域一行的指标表',
      );
    case 'correlation':
      return info(
        '看两个指标是否一起变化',
        first && second
          ? '比较' + x + '和' + y + '。一个变大时，另一个通常也变大，还是变小？'
          : '需要两项可配对的数值指标。',
        '同一批区域中都有数值的两列数据',
        'Pearson 看变化是否接近直线，Spearman 看排名是否一致。例如两个指标都从低到高排列，即使增幅不同，排名也可能完全一致。',
        '有效样本数和两个系数。越接近 1 越同向，越接近 −1 越反向，接近 0 也不能排除其他关系。不能推断因果',
      );
    case 'scaleCompare':
      return info(
        '换个区域大小，检查结论会不会变',
        '先比较所有能分到大区域的事件，再只用能分到小区域的同一批事件，检查漏配和区域大小的影响。',
        '上下级边界上含义和单位一致的数值列，以及去重后的事件',
        '有 100 批能定位到乡镇，其中 80 批能定位到村。用这 80 批分别按村和乡镇比较，就是同源对照。',
        '小区域、上级全量和上级同源三组相关系数',
      );
    case 'lisa':
      return info(
        '找出连片的高值区和低值区',
        'Moran 看整张地图上相邻区域是否相似，LISA 标出具体哪些地方出现聚集或反差。',
        '相邻区域的边界与' + (plan.domain === 'chicago' ? '所选投诉数量' : x),
        '某地数值高，周边也普遍高，才可能是高值聚集区。单个数值高不等于热点。',
        '整体集聚程度与局部分类。共边或共点算相邻，随机打乱 9,999 次作比较，并用 BH 校正减少多次检验带来的误报',
      );
  }
}
