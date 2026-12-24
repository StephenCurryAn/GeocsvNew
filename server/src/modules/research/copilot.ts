import { aggregate, statLabels } from './shared/grouping';
import { formatNumber } from './shared/numberFormat';
import { randomUUID } from 'node:crypto';
import { validateGraph, type Graph, type Node, type Output, type Row } from './flowEngine';
import { availableFields, type DataField } from './fieldSchema';
import type { Intent, Current } from './copilotIntent';

type Filter = NonNullable<Intent['filter']>;
type Data = Row & { name: string; county: string };
const symbols = { gt: '>', gte: '≥', lt: '<', lte: '≤', eq: '=', neq: '≠' };
const branches = (g: Graph) => g.nodes.filter((s) => s.kind === 'pivot');
const tag = (i: number) => (i < 26 ? String.fromCharCode(65 + i) : String(i + 1));
export function chain(g: Graph, b: Node) {
  const path: Node[] = [];
  let parent = g.nodes.find((s) => s.id === b.parent);
  while (parent?.kind === 'filter') {
    path.unshift(parent);
    const next = parent.parent;
    parent = g.nodes.find((s) => s.id === next);
  }
  return path;
}
const threshold = (g: Graph, n: Node) =>
  g.nodes.find((s) => s.kind === 'diagnosis' && s.parent === n.id)?.params.min as number | undefined;
const dictionaries = (extra?: DataField[]) => ({
  fields: {
    ...Object.fromEntries([['__all', '全部']]),
    ...Object.fromEntries(availableFields(extra).map((f) => [f.key, f.label])),
  },
  units: { ...Object.fromEntries(availableFields(extra).map((f) => [f.key, f.unit || ''])) },
});
const describe = (f: Filter, fields: Record<string, string>, units: Record<string, string>) =>
  'codes' in f
    ? '选区 · ' + f.value + ' 个单元'
    : fields[f.field] + symbols[f.op] + f.value + ' ' + (units[f.field] || '');
const label = (p: Current) =>
  (p.rowBins || p.colBins ? '自选分组' : '零一二三四五六七八九十'[p.k] + '分位') + ' · ' + statLabels[p.stat];
const same = (a: object, b: object) =>
  JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
const key = () => 'ai' + randomUUID().slice(0, 12);
export function contextualize(question: string, graph: Graph, branch: Node, extra?: DataField[]) {
  const { fields } = dictionaries(extra);
  const q = question.trim();
  const match = q.match(
    /^(?:(?:那|再|把它|把阈值|下限|上限|阈值)\s*)*(?:改成|改为|换成|调到|设为|改到|提高到|降到|调整为)\s*(-?\d+(?:\.\d+)?)\s*(?:呢|试试)?[？?。]?$/,
  );
  if (!match) return q;
  const filters = chain(graph, branch);
  if (filters.length > 1) throw Error('这条分支有多个筛选条件，请指明要改动的字段。');
  const f = filters[0]?.params as Filter | undefined;
  if (f && 'codes' in f) throw Error('选区按单元编码保存，请指定要筛选的数值字段。');
  if (!f) throw Error('当前没有筛选条件，请指明要调整的字段及比较方式。');
  if ((q.includes('上限') && f.op.startsWith('g')) || (q.includes('下限') && f.op.startsWith('l')))
    throw Error('请指明筛选字段和新的上限或下限。');
  return fields[f.field] + symbols[f.op] + match[1];
}
export function compile(g: Graph, base: string, previous: string | undefined, intent: Intent) {
  const ps = branches(g);
  const find = (letter: string) => ps.find((_, i) => tag(i) === letter);
  const left = intent.base ? find(intent.base) : ps.find((n) => n.id === base);
  if (!left) throw Error('找不到基准分支，请重新选择。');
  const ref = left;
  if (intent.action !== 'branch') {
    const other = intent.other ? find(intent.other) : undefined;
    if (intent.other && !other) throw Error('找不到要比较的分支。');
    if (intent.action === 'top') return { graph: g, left: ref, right: ref };
    if (other) {
      if (other.id === ref.id) throw Error('请指定两条不同分支。');
      return { graph: g, left: ref, right: other };
    }
    const prior = ps.find((n) => n.id === previous && n !== ref);
    if (prior && !intent.base) return { graph: g, left: prior, right: ref };
    if (intent.action === 'explain') return { graph: g, left: ref, right: ref };
    const right = ps.find((n) => n !== ref);
    if (!right) throw Error('当前只有一条分支，可以先试试更换分位数。');
    return { graph: g, left: ref, right };
  }
  const params = { ...ref.params, ...intent.patch } as Current;
  if ((intent.patch?.k || intent.patch?.row) && !intent.patch?.rowBins) delete params.rowBins;
  if ((intent.patch?.k || intent.patch?.col) && !intent.patch?.colBins) delete params.colBins;
  if (params.row === params.col && params.row !== '__all') throw Error('行列指标必须不同，请明确另一维度。');
  const min = intent.min ?? threshold(g, ref);
  const path = intent.clearFilters ? [] : chain(g, ref).map((n) => n.params as Filter);
  if (intent.filter) {
    const filter = intent.filter;
    const i = path.findIndex((f) => f.field === filter.field && f.op.startsWith(filter.op[0]));
    if (i === -1) path.push(filter);
    else path[i] = filter;
  }
  // Reuse an exact existing experiment without duplicating its subtree.
  const cached = ps.find((n) => {
    const filters = chain(g, n);
    return (
      same(n.params, params) &&
      threshold(g, n) === min &&
      filters.length === path.length &&
      filters.every((f, i) => same(f.params, path[i]))
    );
  });
  if (cached) return { graph: g, left: ref, right: cached };
  const nodes = [...g.nodes];
  let parent = nodes.find((n) => n.kind === 'source')!;
  const y = Math.max(...nodes.map((n) => n.y)) + 265;
  const append = (kind: Node['kind'], p: object) => {
    const child: Node = { kind, params: { ...p }, parent: parent.id, id: key(), x: parent.x + 308, y };
    nodes.push(child);
    return child;
  };
  for (const f of path) {
    const existing = nodes.find((n) => n.kind === 'filter' && n.parent === parent.id && same(f, n.params));
    parent = existing ?? append('filter', f);
  }
  const right = append('pivot', params);
  parent = right;
  if (min !== undefined) append('diagnosis', { min });
  if (nodes.length > 64) throw Error('这次实验会超过 64 个节点。请先保存模板并精简分支。');
  return { graph: validateGraph({ nodes }), left: ref, right };
}
const formatValue = (v: unknown, unit?: string) =>
  typeof v === 'number' ? formatNumber(v, { unit }) : String(v ?? '缺测');
const signed = (n: number, unit?: string, stat?: string) =>
  Number.isFinite(n) ? formatNumber(n, { unit, stat, positiveSign: true }) : '缺测';
export function evidence(
  plan: ReturnType<typeof compile>,
  outputs: Record<string, Output>,
  data: Data[],
  focus: string,
  intent: Intent,
  question = '',
  extra?: DataField[],
) {
  const { fields, units } = dictionaries(extra);
  const { graph, left, right } = plan;
  // Resolve names only within this run. Never guess among same-name towns.
  const named = data.filter((r) => r.name?.length >= 2 && question.includes(r.name));
  const precise = named.filter((r) => r.county && question.includes(r.county + r.name));
  const candidates = precise.length ? precise : named;
  if (candidates.length > 1) throw Error('匹配到多个研究单元，请在地图选定一个，或补全县区名称。');
  if (candidates.length) {
    if (/排除|去掉|剔除|只看|仅看/.test(question) && !intent.filter)
      throw Error('地名仅用于跟踪，暂不支持按名称筛选。');
    focus = candidates[0].code;
  } else if (
    /(?:跟踪|定位|追踪)\s*[^，。？\s]{2,}(?:街道|镇|乡)/.test(question) &&
    !question.includes('当前')
  )
    throw Error('本次数据中没有匹配的研究单元。');
  const rows = new Map(data.map((r) => [r.code, r]));
  const top = intent.action === 'top';
  const code = top ? outputs[right.id]?.cells?.[0]?.codes[0] : focus;
  const unit = code && rows.get(code);
  if (!unit) throw Error(top ? '当前样本为空，没有最高组。' : '当前版本中找不到跟踪单元。');
  const unitCode = unit.code;
  function describeSide(node: Node) {
    const out = outputs[node.id];
    if (!out?.cells) throw Error('请先运行流程，完成对应分支后再追问。');
    const cell = out.cells.find((c) => c.codes.includes(unitCode));
    const params = node.params as Current;
    const min = threshold(graph, node);
    const sample = out.cells.flatMap((c) => c.codes.map((k) => rows.get(k)![params.metric]));
    const overall = sample.length ? sample.reduce((x, y) => x + y, 0) / sample.length : null;
    const failed = chain(graph, node).find((s) => !outputs[s.id]?.codes?.includes(unitCode))?.params as
      | Filter
      | undefined;
    return {
      node: node.id,
      tag: tag(branches(graph).findIndex((n) => n.id === node.id)),
      artifact: out.id,
      label: label(params),
      params,
      filters: chain(graph, node).map((n) => describe(n.params as Filter, fields, units)),
      min,
      flags: min === undefined ? undefined : out.cells.filter((c) => c.codes.length < min).length,
      count: out.count,
      overall,
      exclusion: failed
        ? fields[failed.field] +
          '为 ' +
          formatValue(rows.get(unitCode)![failed.field], units[failed.field]) +
          ' ' +
          units[failed.field] +
          '，未满足 ' +
          describe(failed, fields, units)
        : undefined,
      total: out.cells.length,
      n: cell?.codes.length ?? 0,
      value: cell?.value ?? null,
      cell: cell?.id,
      metric: fields[params.metric],
      unit: params.stat === 'count' ? '个' : units[params.metric],
    };
  }
  const a = describeSide(left),
    b = describeSide(right);
  const members = (s: typeof a) => new Set(outputs[s.node].cells?.find((c) => c.id === s.cell)?.codes);
  const l = members(a),
    r = members(b);
  const added = [...r].filter((x) => !l.has(x)),
    removed = [...l].filter((x) => !r.has(x));
  const comparable =
    left.id !== right.id && a.params.metric === b.params.metric && a.value !== null && b.value !== null;
  const diff = comparable ? Number((b.value! - a.value!).toFixed(6)) : null;
  const answer: string[] = [];
  if (left.id === right.id) {
    if (intent.action === 'branch') answer.push('条件与当前分支一致，已复用该结果。');
    if (top) answer.push('按组统计值降序，最高格以 ' + unit.name + ' 为代表。');
    answer.push(
      b.value === null
        ? unit.name + ' 未入样。'
        : unit.name +
            '所在组的' +
            b.metric +
            statLabels[b.params.stat] +
            '为 ' +
            signed(b.value, b.unit, b.params.stat) +
            ' ' +
            b.unit +
            '，共 ' +
            b.n +
            ' 个样本。',
    );
  } else {
    if (a.params.row !== b.params.row || a.params.col !== b.params.col)
      answer.push(
        '分组维度由' +
          fields[a.params.row] +
          ' × ' +
          fields[a.params.col] +
          '改为' +
          fields[b.params.row] +
          ' × ' +
          fields[b.params.col] +
          '。',
      );
    if (a.count !== b.count)
      answer.push('入样单元从 ' + a.count + ' 个变为 ' + b.count + ' 个，分位切点随当前分组设置计算。');
    if (
      a.params.metric === b.params.metric &&
      a.overall !== null &&
      b.overall !== null &&
      (a.count !== b.count ||
        (a.overall !== b.overall && JSON.stringify(a.filters) !== JSON.stringify(b.filters)))
    )
      answer.push(
        '按单元等权计算，入样单元的' +
          a.metric +
          '均值从 ' +
          signed(a.overall, a.unit, 'mean') +
          ' 变为 ' +
          signed(b.overall, b.unit, 'mean') +
          ' ' +
          b.unit +
          '。',
      );
    if (!b.count || !a.count) answer.push('有一侧没有符合条件的样本，无法计算组间差值。');
    else if (!a.n || !b.n)
      answer.push(
        unit.name +
          '在 ' +
          (!a.n && !b.n ? '两条' : !a.n ? a.tag : b.tag) +
          ' 分支未入样，缺失值不按零计算。',
      );
    else if (!comparable) answer.push('两侧统计指标不同，仅分别展示，不能直接相减。');
    else {
      answer.push(
        unit.name +
          '所在组的' +
          b.metric +
          '从 ' +
          signed(a.value!, a.unit, a.params.stat) +
          ' 变为 ' +
          signed(b.value!, b.unit, b.params.stat) +
          ' ' +
          b.unit +
          '，差值 ' +
          signed(diff!, b.unit, b.params.stat) +
          ' ' +
          b.unit +
          '。',
      );
      if (added.length || removed.length) {
        const list = (codes: string[]) =>
          codes
            .slice(0, 3)
            .map((c) => rows.get(c)?.name)
            .join('、') + (codes.length > 3 ? '等 ' + codes.length + ' 个单元' : '');
        if (added.length) answer.push('新增同组成员有' + list(added) + '。');
        if (removed.length) answer.push('移出同组的有' + list(removed) + '。');
        if (a.params.stat !== b.params.stat) {
          // Fix the new membership and vary just the summary function.
          const xs = [...r].map((id) => rows.get(id)![b.params.metric]).sort((x, y) => x - y);
          const mid = aggregate(xs, a.params.stat);
          answer.push(
            '若新组仍用' +
              statLabels[a.params.stat] +
              '，结果为 ' +
              signed(mid, b.unit, a.params.stat) +
              ' ' +
              b.unit +
              '。再切换统计方式，差值为 ' +
              signed(b.value! - mid, b.unit, b.params.stat) +
              ' ' +
              b.unit +
              '。',
          );
        }
        answer.push(
          unit.name +
            '自身的' +
            b.metric +
            '仍为 ' +
            signed(unit[b.params.metric], b.unit) +
            ' ' +
            b.unit +
            '。',
        );
      } else if (a.params.stat !== b.params.stat) answer.push('组员相同，差异仅来自汇总方式。');
      else answer.push('跟踪单元的同组成员和汇总方式均未改变。');
    }
  }
  if (b.exclusion || a.exclusion) answer.push(unit.name + '的' + (b.exclusion || a.exclusion) + '。');
  if (a.min !== b.min)
    answer.push(
      '预警格数从 ' +
        (a.flags ?? '未设置') +
        ' 变为 ' +
        (b.flags ?? '未设置') +
        '，诊断阈值不参与分组。' +
        (b.min && b.flags
          ? '请复核以' +
            outputs[right.id]
              .cells!.filter((c) => c.codes.length < b.min!)
              .slice(0, 4)
              .map((c) => rows.get(c.codes[0])?.name + '（n=' + c.codes.length + '）')
              .join('、') +
            '为代表的格子。'
          : ''),
    );
  const small = (left.id === right.id ? [b] : [a, b]).filter((s) => s.n && s.min && s.n < s.min);
  if (small.length)
    answer.push(small.map((s) => s.tag + ' 组 n=' + s.n).join('、') + '，低于样本阈值，不宜外推。');
  return { focus: unit.code, name: unit.name, a, b, diff, added, removed, answer: answer.join('') };
}
