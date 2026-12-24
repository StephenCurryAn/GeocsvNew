import {
  binMethods,
  statLabels,
  fieldInfo,
  type DataField,
  initial,
  type Metric,
  type Plan,
} from '../pivot.ts';
export type Kind = 'source' | 'filter' | 'pivot' | 'diagnosis';
export type Predicate = {
  codes?: string[];
  field: Metric;
  op: 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq';
  value: number | string;
};
export type Step = { id: string; x: number; y: number; parent?: string } & (
  | { kind: 'source'; params: Record<string, never> }
  | { kind: 'pivot'; params: Plan }
  | { kind: 'filter'; params: Predicate }
  | { kind: 'diagnosis'; params: { min: number } }
);
export type Graph = { nodes: Step[] };
export type Cell = { id: string; value: number; codes: string[] };
export type Output = {
  id: string;
  upstream?: string;
  count: number;
  codes?: string[];
  cells?: Cell[];
  flags?: string[];
  createdAt: string;
};
export type Outputs = Record<string, Output>;
export type Entry = {
  id: string;
  node: string;
  kind: Kind;
  count: number;
  createdAt: string;
  artifact: string;
};
export type Document = {
  graph: Graph | null;
  revision: number;
  outputs: Outputs;
  history: Entry[];
  executed?: string[];
};
export type Template = { id: string; name: string; graph: Graph; createdAt: string };
export type Branch = Step & { kind: 'pivot' };
export const names = { source: '输入数据', filter: '样本筛选', pivot: '交叉透视', diagnosis: '样本诊断' };
export const ops = { gt: '>', gte: '≥', lt: '<', lte: '≤', eq: '=', neq: '≠' };
export const statName = (p: Plan) => statLabels[p.stat];
export const quant = (k: number) =>
  ['', '', '二', '三', '四', '五', '六', '七', '八', '九', '十'][k] + '分位';
export function groupSummary(p: Plan, schema: DataField[] = []) {
  if (
    [p.row, p.col].every(
      (k) => String(k) === '__all' || schema.find((f) => f.key === k)?.type === 'category',
    ) &&
    [p.row, p.col].some((k) => String(k) !== '__all')
  )
    return '按类别';
  if (String(p.row) === '__all' && String(p.col) === '__all') return '全部';
  const a = p.rowBins?.method ?? 'quantile',
    b = p.colBins?.method ?? 'quantile';
  if (a === 'manual' || b === 'manual') return '自定义';
  if (a !== b) return p.k + ' 档混合';
  return a === 'quantile' ? quant(p.k) : p.k + ' 档' + binMethods[a];
}
export const params = (step: Step, schema?: DataField[]) => {
  switch (step.kind) {
    case 'source':
      return '空间统计单元';
    case 'filter':
      if (step.params.codes) return '选区 · ' + step.params.codes.length + ' 个单元';
      return (
        fieldInfo(step.params.field, schema)[0] +
        ' ' +
        ops[step.params.op] +
        ' ' +
        step.params.value +
        ' ' +
        fieldInfo(step.params.field, schema)[1]
      );
    case 'diagnosis':
      return '小样本阈值 n < ' + step.params.min;
    case 'pivot':
      return groupSummary(step.params, schema) + ' · ' + statName(step.params);
  }
};
export const id = () => 'n' + crypto.randomUUID().slice(0, 8);
export const num = (index: number) => (index < 26 ? String.fromCharCode(65 + index) : String(index + 1));
export const branches = (g: Graph) => g.nodes.filter((n): n is Branch => n.kind === 'pivot');
export function tag(n: Step, g: Graph) {
  const p = branches(g).findIndex((s) => s.id === (n.kind === 'diagnosis' ? n.parent : n.id));
  return p < 0 ? '' : num(p);
}
export function textOf(n: Step, g: Graph) {
  return [tag(n, g), names[n.kind], n.kind === 'source' ? '' : params(n)].filter(Boolean).join(' · ');
}
export function descend(g: Graph, target: string) {
  const set = new Set([target]);
  for (let i = 0; i < g.nodes.length; i++) {
    const count = set.size;
    for (const n of g.nodes) if (n.parent && set.has(n.parent)) set.add(n.id);
    if (set.size === count) break;
  }
  return set;
}
export function allowed(g: Graph, target: Step, parent: Step) {
  return (
    target.kind !== 'source' &&
    (target.kind === 'diagnosis' ? parent.kind === 'pivot' : ['source', 'filter'].includes(parent.kind)) &&
    !descend(g, target.id).has(parent.id)
  );
}
const signature = (n: Step) => JSON.stringify([n.kind, n.parent, Object.entries(n.params).sort()]);
// JSONB may return object keys in a different order from an execution response.
export function sameGraph(a: Graph | null, b: Graph) {
  return (
    !!a &&
    a.nodes.length === b.nodes.length &&
    a.nodes.every((s, i) => {
      const t = b.nodes[i];
      return s.id === t.id && s.x === t.x && s.y === t.y && signature(s) === signature(t);
    })
  );
}
export function validOutputs(g: Graph, doc: Document): Outputs {
  const old = new Map(doc.graph?.nodes.map((n) => [n.id, n]) || []);

  const invalid = new Set<string>();
  for (const n of g.nodes) {
    const prev = old.get(n.id);
    if (!prev || !doc.outputs[n.id] || signature(n) !== signature(prev))
      for (const key of descend(g, n.id)) invalid.add(key);
  }
  return Object.fromEntries(g.nodes.filter((n) => !invalid.has(n.id)).map((n) => [n.id, doc.outputs[n.id]]));
}
export function layout(g: Graph): Graph {
  const pos = new Map<string, { x: number; y: number }>();
  let cursor = 0;
  function place(n: Step, d: number): number {
    const children = g.nodes.filter((c) => c.parent === n.id);
    const spots = children.map((c) => place(c, d + 1));
    const y = spots.length ? (spots[0] + spots[spots.length - 1]) / 2 : cursor++ * 265;
    pos.set(n.id, { x: d * 308, y });
    return y;
  }
  place(g.nodes.find((n) => n.kind === 'source')!, 0);
  return { nodes: g.nodes.map((n) => ({ ...n, ...pos.get(n.id) })) };
}
export function preset(p: Plan = initial, mode: 'sensitivity' | 'median' | 'roads' = 'sensitivity'): Graph {
  const second: Plan = { ...p };
  if (mode === 'median') second.stat = p.stat === 'mean' ? 'median' : 'mean';
  if (mode === 'sensitivity') second.k = p.k === 3 ? 4 : 3;
  const nodes: Step[] = [{ id: 'source', kind: 'source', x: 0, y: 0, params: {} }];
  if (mode === 'roads')
    nodes.push({
      id: 'roads',
      parent: 'source',
      kind: 'filter',
      x: 0,
      y: 0,
      params: { field: 'road', op: 'gt', value: 0 },
    });
  for (const [i, plan] of [p, second].entries()) {
    const key = 'pivot' + i;
    nodes.push(
      {
        id: key,
        kind: 'pivot',
        parent: i && mode === 'roads' ? 'roads' : 'source',
        params: plan,
        x: 0,
        y: 0,
      },
      { id: 'check' + i, kind: 'diagnosis', parent: key, params: { min: 3 }, x: 0, y: 0 },
    );
  }
  return layout({ nodes });
}
export function fork(g: Graph, n: Branch): [Graph, string] {
  const key = id();
  const copies: Step[] = [
    { ...n, id: key },
    ...g.nodes.filter((s) => s.parent === n.id).map((s) => ({ ...s, id: id(), parent: key })),
  ];
  return [layout({ nodes: [...g.nodes, ...copies] }), key];
}
export function remove(g: Graph, n: Step): Graph {
  const drop = descend(g, n.id);
  return layout({
    nodes: g.nodes
      .filter((s) => (n.kind === 'filter' ? s.id !== n.id : !drop.has(s.id)))
      .map((s) => (s.parent === n.id ? { ...s, parent: n.parent } : s)),
  });
}
export function add(g: Graph, n: Step, kind: 'pivot' | 'filter' | 'diagnosis'): [Graph, string] {
  const key = id(),
    base = { id: key, x: 0, y: 0, parent: n.id };
  if (kind === 'diagnosis')
    return [layout({ nodes: [...g.nodes, { ...base, kind, params: { min: 3 } }] }), key];
  if (kind === 'pivot') return [layout({ nodes: [...g.nodes, { ...base, kind, params: initial }] }), key];
  const insert = n.kind === 'pivot' || n.kind === 'filter';
  const f: Step = {
    ...base,
    kind,
    parent: insert ? n.parent : n.id,
    params: { field: 'road', op: 'gt', value: 0 },
  };
  return [
    layout({ nodes: [...g.nodes.map((s) => (s === n && insert ? { ...s, parent: key } : s)), f] }),
    key,
  ];
}
export const getCell = (out: Output | undefined, code: string) =>
  out?.cells?.find((c) => c.codes.includes(code));
export function compare(a: Cell | undefined, b: Cell | undefined) {
  const l = new Set(a?.codes),
    r = new Set(b?.codes);
  return {
    same: [...l].filter((k) => r.has(k)),
    left: [...l].filter((k) => !r.has(k)),
    right: [...r].filter((k) => !l.has(k)),
  };
}
export function download(name: string, payload: unknown) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
  a.download = name + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}
export async function request<T>(suffix: string, body?: unknown, method = body ? 'POST' : 'GET'): Promise<T> {
  const r = await fetch('/api/research/flows/' + suffix, {
    method,
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json();
  if (!r.ok) throw Error(data.error || '工作流服务暂不可用');
  return data;
}
