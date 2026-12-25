import { groupAxis, groupValue, eventStats, statLabels, validBins } from './shared/grouping';
import { availableFields, type DataField } from './fieldSchema';
import { randomUUID } from 'node:crypto';
export type Metric = string;
export type Axis = Exclude<Metric, 'shareChange'>;
export type Kind = 'source' | 'filter' | 'pivot' | 'diagnosis';
export type Node = {
  id: string;
  kind: Kind;
  x: number;
  y: number;
  parent?: string;
  params: Record<string, any>;
};
export type Graph = { nodes: Node[] };
export type Row = { code: string; [key: string]: any };
export type Output = {
  id: string;
  upstream?: string;
  count: number;
  codes?: string[];
  cells?: { id: string; value: number; codes: string[] }[];
  flags?: string[];

  createdAt: string;
};
export type Entry = {
  id: string;
  node: string;
  kind: Kind;
  count: number;
  createdAt: string;
  artifact: string;
};
const obj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const keys = (v: object, allowed: string[]) => Object.keys(v).every((k) => allowed.includes(k));
const finite = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

function fail(message: string): never {
  throw Error(message);
}
export function validateGraph(raw: unknown, extra?: DataField[]): Graph {
  const schema = availableFields(extra);
  const field = (v: unknown) => schema.find((f) => f.key === v);
  const metric = (v: unknown) =>
    !!field(v) || (extra === undefined && typeof v === 'string' && /^extra_[a-f0-9]{16}$/.test(v));
  if (
    !obj(raw) ||
    !keys(raw, ['nodes']) ||
    !Array.isArray(raw.nodes) ||
    !raw.nodes.length ||
    raw.nodes.length > 64
  )
    fail('工作流须包含 1 至 64 个节点');
  const nodes: Node[] = raw.nodes;
  const map = new Map<string, Node>();
  for (const n of nodes) {
    if (
      !obj(n) ||
      !keys(n, ['id', 'kind', 'x', 'y', 'parent', 'params']) ||
      typeof n.id !== 'string' ||
      !/^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(n.id) ||
      map.has(n.id) ||
      !finite(n.x) ||
      !finite(n.y) ||
      Math.abs(n.x) > 100000 ||
      Math.abs(n.y) > 100000 ||
      !obj(n.params)
    )
      fail('节点格式或编号无效');
    if (n.id in Object.prototype || n.id === 'prototype') fail('节点编号为保留名称');
    const p = n.params;
    if (n.kind === 'source') {
      if (n.parent !== undefined || Object.keys(p).length) fail('数据源节点不能有上游或参数');
    } else if (n.kind === 'filter') {
      if (p.codes !== undefined) {
        if (
          !keys(p, ['codes', 'field', 'op', 'value']) ||
          p.field !== '__selection' ||
          p.op !== 'eq' ||
          p.value !== p.codes?.length ||
          !Array.isArray(p.codes) ||
          !p.codes.length ||
          p.codes.length > 20000 ||
          p.codes.some((v: unknown) => typeof v !== 'string' || v.length > 500) ||
          new Set(p.codes).size !== p.codes.length
        )
          fail('选区编号无效');
      } else if (
        !keys(p, ['field', 'op', 'value']) ||
        !metric(p.field) ||
        !['gt', 'gte', 'lt', 'lte', 'eq', 'neq'].includes(p.op) ||
        (field(p.field)?.type === 'category' ||
        (!field(p.field) && extra === undefined && typeof p.value === 'string')
          ? !['eq', 'neq'].includes(p.op) || typeof p.value !== 'string' || p.value.length > 500
          : !finite(p.value))
      )
        fail('筛选参数无效');
    } else if (n.kind === 'pivot') {
      if (
        !keys(p, ['row', 'col', 'metric', 'k', 'stat', 'rowBins', 'colBins']) ||
        (!metric(p.row) && p.row !== '__all') ||
        (!metric(p.col) && p.col !== '__all') ||
        (p.row === p.col && p.row !== '__all') ||
        (p.rowBins !== undefined && !validBins(p.rowBins)) ||
        (p.colBins !== undefined && !validBins(p.colBins)) ||
        !metric(p.metric) ||
        field(p.metric)?.type === 'category' ||
        !Number.isInteger(p.k) ||
        p.k < 2 ||
        p.k > 10 ||
        typeof p.stat !== 'string' ||
        !Object.prototype.hasOwnProperty.call(statLabels, p.stat)
      )
        fail('透视参数无效');
    } else if (n.kind === 'diagnosis') {
      if (!keys(p, ['min']) || !Number.isInteger(p.min) || p.min < 1 || p.min > 10000) fail('样本阈值无效');
    } else fail('未知节点类型');
    map.set(n.id, n);
  }
  if (nodes.filter((n) => n.kind === 'source').length !== 1) fail('工作流须包含一个数据源');
  for (const n of nodes) {
    if (n.kind === 'source') continue;
    const p = map.get(n.parent || '');
    if (!p || (n.kind === 'diagnosis' ? p.kind !== 'pivot' : !['source', 'filter'].includes(p.kind)))
      fail('上游节点类型不匹配');
    const seen = new Set([n.id]);
    let cursor: Node | undefined = p;
    while (cursor) {
      if (seen.has(cursor.id)) fail('工作流存在循环');
      seen.add(cursor.id);
      cursor = map.get(cursor.parent || '');
    }
  }
  return {
    nodes: nodes.map((n) => ({
      id: n.id,
      kind: n.kind,
      x: n.x,
      y: n.y,
      ...(n.parent ? { parent: n.parent } : {}),
      params: { ...n.params },
    })),
  };
}
export function computeNode(n: Node, rows: Row[], parent?: Output): Output {
  const createdAt = new Date().toISOString(),
    id = randomUUID();
  if (n.kind === 'source') return { id, createdAt, count: rows.length, codes: rows.map((r) => r.code) };
  const input = new Set(parent?.codes || []);
  const selected = rows.filter((r) => input.has(r.code));
  if (n.kind === 'filter') {
    if (n.params.codes) {
      const set = new Set(n.params.codes);
      const codes = selected.filter((r) => set.has(r.code)).map((r) => r.code);
      return { id, createdAt, count: codes.length, codes };
    }
    const { field, op, value } = n.params;
    const codes = selected
      .filter((r) =>
        r[field] == null
          ? false
          : op === 'eq'
            ? r[field] != null && String(r[field]) === String(value)
            : op === 'neq'
              ? r[field] != null && String(r[field]) !== String(value)
              : op === 'gt'
                ? r[field as Metric] > value
                : op === 'gte'
                  ? r[field as Metric] >= value
                  : op === 'lt'
                    ? r[field as Metric] < value
                    : r[field as Metric] <= value,
      )
      .map((r) => r.code);
    return { id, createdAt, count: codes.length, codes };
  }
  if (n.kind === 'pivot') {
    const p = n.params,
      y = groupAxis(
        selected.map((r) => r[p.row]),
        p.row,
        p.k,
        p.rowBins,
      ).idx,
      x = groupAxis(
        selected.map((r) => r[p.col]),
        p.col,
        p.k,
        p.colBins,
      ).idx;
    if (eventStats.includes(p.stat) && selected.length && !Array.isArray(selected[0]['ids_' + p.metric]))
      fail('请选择事件关联指标');
    const groups = new Map<string, Row[]>();
    for (const r of selected) {
      const yi = y(r[p.row as Metric]),
        xi = x(r[p.col as Metric]);
      if (yi < 0 || xi < 0 || !Number.isFinite(r[p.metric as Metric])) continue;
      const key = yi + '-' + xi;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(r);
    }
    const cells = [...groups]
      .map(([id, items]) => {
        items.sort((a, b) => b[p.metric as Metric] - a[p.metric as Metric] || a.code.localeCompare(b.code));
        const value = groupValue(items, selected, p.metric, p.stat);
        return { id, value, codes: items.map((r) => r.code) };
      })
      .filter((c) => Number.isFinite(c.value))
      .sort((a, b) => b.value - a.value);
    return { id, createdAt, count: selected.length, cells };
  }
  const cells = parent?.cells || [];
  return {
    id,
    createdAt,
    count: cells.reduce((a, c) => a + c.codes.length, 0),
    flags: cells.filter((c) => c.codes.length < n.params.min).map((c) => c.id),
  };
}
export function invalidate(graph: Graph, outputs: Record<string, Output>, roots: string[]) {
  const dirty = new Set(roots);
  let changed = true;
  while (changed) {
    changed = false;
    for (const n of graph.nodes)
      if (n.parent && dirty.has(n.parent) && !dirty.has(n.id)) {
        dirty.add(n.id);
        changed = true;
      }
  }
  const ids = new Set(graph.nodes.map((n) => n.id));
  return Object.fromEntries(Object.entries(outputs).filter(([id]) => ids.has(id) && !dirty.has(id)));
}
export function changedNodes(old: Graph | null, next: Graph) {
  const prev = new Map(old?.nodes.map((n) => [n.id, n]) || []);
  return next.nodes
    .filter((n) => {
      const p = prev.get(n.id);
      return (
        !p ||
        p.kind !== n.kind ||
        p.parent !== n.parent ||
        JSON.stringify(Object.entries(p.params).sort()) !== JSON.stringify(Object.entries(n.params).sort())
      );
    })
    .map((n) => n.id);
}
export function executeGraph(
  graph: Graph,
  outputs: Record<string, Output>,
  rows: Row[],
  target: string,
  mode: 'step' | 'downstream' | 'all',
) {
  const map = new Map(graph.nodes.map((n) => [n.id, n]));
  if (mode === 'all' ? target !== 'all' : !map.has(target)) fail('目标节点不存在');
  let result = { ...outputs };
  if (mode !== 'all') result = invalidate(graph, result, [target]);
  const executed: string[] = [],
    entries: Entry[] = [];
  const run = (n: Node) => {
    if (n.parent && !result[n.parent]) fail('请先运行上游节点 · ' + n.parent);
    const out = computeNode(n, rows, n.parent ? result[n.parent] : undefined);
    if (n.parent) out.upstream = result[n.parent].id;
    result[n.id] = out;
    executed.push(n.id);
    entries.unshift({
      id: randomUUID(),
      node: n.id,
      kind: n.kind,
      count: out.count,
      createdAt: out.createdAt,
      artifact: out.id,
    });
  };
  if (mode === 'step') run(map.get(target)!);
  else {
    const wanted = new Set<string>(mode === 'all' ? graph.nodes.map((n) => n.id) : [target]);
    if (mode === 'downstream') {
      let change = true;
      while (change) {
        change = false;
        for (const n of graph.nodes)
          if (n.parent && wanted.has(n.parent) && !wanted.has(n.id)) {
            wanted.add(n.id);
            change = true;
          }
      }
    }
    while (true) {
      const pending = graph.nodes.filter((n) => wanted.has(n.id) && !result[n.id]);
      if (!pending.length) break;
      const ready = pending.find((n) => !n.parent || !!result[n.parent]);
      if (!ready) fail('请先运行上游节点');
      run(ready);
    }
  }
  return { outputs: result, executed, entries };
}
