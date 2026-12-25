import { api, type Definition } from '../regions/data';
import { Modal } from '../regions/Setup';
import { roles, steps } from '../regions/data';
import type { Region } from '../regions/data';
import { memo, useState, useRef, type CSSProperties } from 'react';
import {
  ReactFlow,
  Handle,
  Position,
  Background,
  BackgroundVariant,
  type Node,
  type NodeProps,
  type ReactFlowInstance,
  MarkerType,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Minus, Maximize, Undo2, Redo2, LayoutGrid, Play } from 'lucide-react';
import { type DataField, type Pack } from '../pivot';
import {
  layout,
  allowed,
  names,
  params,
  tag,
  type Step,
  type Output,
  type Outputs,
  type Graph,
} from './model';

import { hue } from './theme';
type Detail = {
  summary: string;
  step: Step;
  branch: string;
  out?: Output;
  from?: Output;
  shade: string;
  selected: boolean;
  title: string;
  focus: Pack['rows'][number];

  size: number;
  hasOld: boolean;
  run: () => void;
  locked: boolean;
};
type DiagramNode = Node<Detail, 'operator'>;
const Operator = memo(function Operator({ data: d }: NodeProps<DiagramNode>) {
  const { step: n, out } = d;
  return (
    <article
      data-id={n.id}
      style={{ '--color': d.shade } as CSSProperties}
      className={'wf-node ' + (d.selected ? 'wf-chosen ' : '') + (out ? 'done' : 'dirty')}
    >
      {n.kind !== 'source' && <Handle type="target" position={Position.Left} isConnectable={!d.locked} />}
      <div>
        <i title={out ? '已完成' : d.hasOld ? '需重算' : '待运行'} />
        <b>
          {d.branch} {n.kind === 'source' ? '输入数据' : names[n.kind]}
        </b>
        <small>n={out?.count ?? '—'}</small>
      </div>
      <div>
        <span title={n.kind === 'source' ? d.title : d.summary}>
          {n.kind === 'source' ? d.title : d.summary}
        </span>
        <button
          className="nodrag nopan"
          disabled={d.locked}
          title="仅运行此节点"
          onClick={(e) => {
            e.stopPropagation();
            d.run();
          }}
        >
          <Play />
        </button>
      </div>
      {n.kind !== 'diagnosis' && <Handle type="source" position={Position.Right} isConnectable={!d.locked} />}
    </article>
  );
});
const nodeTypes = { operator: Operator };
type Props = {
  region?: Region;
  measure?: Definition;
  runId: string;
  g: Graph;
  outputs: Outputs;
  pastOutputs: Outputs;
  selected: string;
  pack: Pack;
  title: string;
  focus: Pack['rows'][number];
  locked: boolean;
  select: (id: string) => void;
  change: (g: Graph, fit?: boolean) => void;
  run: (id: string) => void;
  notice: (s: string) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  fork: () => void;
  insert: () => void;
  newPivot: () => void;
  schema?: DataField[];
  fit: number;
};
export function Canvas({
  region,
  measure,
  runId,
  g,
  outputs,
  pastOutputs,
  selected,
  pack,
  focus,
  title,
  locked,
  select,
  change,
  run,
  notice,
  undo,
  redo,
  canUndo,
  canRedo,
  fork,
  insert,
  newPivot,
  schema,
  fit,
}: Props) {
  const instance = useRef<ReactFlowInstance<DiagramNode> | null>(null);
  const [moving, move] = useState<{ id: string; x: number; y: number }>();

  const [lineage, trace] = useState(false);
  const [showSource, expand] = useState(false);
  const n = g.nodes.find((n) => n.id === selected)!;
  const nodes: DiagramNode[] = g.nodes.map((s) => ({
    id: s.id,
    type: 'operator',
    position: {
      x: moving?.id === s.id ? moving.x : s.x * 0.79,
      y: moving?.id === s.id ? moving.y : s.y * 0.39,
    },
    width: 192,
    height: 62,
    data: {
      summary: params(s, schema),
      step: s,
      branch: tag(s, g),
      out: outputs[s.id],
      from: outputs[s.parent || ''],
      shade: hue(s, g),
      selected: s.id === selected,
      title,
      focus,

      size: pack.rows.length,
      hasOld: !!pastOutputs[s.id],
      run: () => run(s.id),
      locked,
    },
  }));
  const edges = g.nodes
    .filter((s) => s.parent)
    .map((s) => {
      const parent = g.nodes.find((x) => x.id === s.parent)!;
      const color = hue(s.kind === 'diagnosis' ? parent : s, g),
        dim = !outputs[s.parent!];
      return {
        id: s.id + '-edge',
        source: s.parent!,
        target: s.id,
        type: 'default',
        animated: !dim && !outputs[s.id],
        style: { stroke: dim ? 'var(--muted)' : color, strokeWidth: 2.2, opacity: dim ? 0.48 : 0.85 },
        markerEnd: { type: MarkerType.ArrowClosed, color, width: 16, height: 16 },
      };
    });
  function connect(parentId: string | null, childId: string | null) {
    const parent = g.nodes.find((n) => n.id === parentId),
      child = g.nodes.find((n) => n.id === childId);
    if (!parent || !child || !allowed(g, child, parent)) {
      notice('连接无效，请检查输入类型或循环依赖');
      return;
    }
    change({ nodes: g.nodes.map((s) => (s === child ? { ...s, parent: parent.id } : s)) });
    select(child.id);
  }

  return (
    <div className="wf-canvas">
      {lineage ? (
        <Lineage fields={schema ?? []} title={title} />
      ) : (measure || region) && showSource ? (
        <ToolGraph plan={measure ?? region!.plan} runId={runId} />
      ) : (
        <>
          <ReactFlow<DiagramNode>
            key={fit}
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onInit={(v) => {
              instance.current = v;
            }}
            onNodeClick={(_, s) => select(s.id)}
            onNodeDragStart={(_, s) => select(s.id)}
            onNodeDrag={(_, s) => move({ id: s.id, ...s.position })}
            onNodeDragStop={(_, s) => {
              move(undefined);
              change({
                nodes: g.nodes.map((v) =>
                  v.id === s.id ? { ...v, x: s.position.x / 0.79, y: s.position.y / 0.39 } : v,
                ),
              });
            }}
            onConnect={(c) => connect(c.source, c.target)}
            nodesDraggable={!locked}
            nodesConnectable={!locked}
            elementsSelectable={false}
            deleteKeyCode={null}
            snapToGrid
            snapGrid={[12, 12]}
            fitView
            fitViewOptions={{ padding: 0.2, maxZoom: 1.14 }}
            minZoom={0.16}
            maxZoom={1.65}
            onlyRenderVisibleElements={false}
          >
            <Background variant={BackgroundVariant.Dots} gap={20} size={1.15} color="var(--wf-dot)" />
          </ReactFlow>
          <div className="wf-tray wf-tools">
            <button title="撤销" onClick={undo} disabled={locked || !canUndo}>
              <Undo2 />
            </button>
            <button title="重做" onClick={redo} disabled={locked || !canRedo}>
              <Redo2 />
            </button>
            <i />
            <button
              onClick={insert}
              disabled={locked || n.kind === 'diagnosis'}
              title="在透视前插入筛选，或从指标新增筛选"
            >
              筛选
            </button>
            <button onClick={newPivot} disabled={locked}>
              透视
            </button>
            <button onClick={fork} disabled={locked || !['pivot', 'diagnosis'].includes(n.kind)}>
              复制分支
            </button>
            <i />
            <button title="自动排布" onClick={() => change(layout(g), true)} disabled={locked}>
              <LayoutGrid />
            </button>
          </div>
          <div className="wf-tray wf-viewport">
            <button title="缩小画布" onClick={() => instance.current?.zoomOut()}>
              <Minus />
            </button>
            <button title="放大画布" onClick={() => instance.current?.zoomIn()}>
              ＋
            </button>
            <button
              title="适应画布"
              onClick={() => instance.current?.fitView({ padding: 0.12, maxZoom: 1.14, duration: 260 })}
            >
              <Maximize />
            </button>
          </div>
        </>
      )}
      {!showSource && schema?.some((f) => f.origin) && (
        <button
          className="rg-source-toggle"
          style={{ right: lineage ? 24 : 158 }}
          onClick={() => trace(!lineage)}
        >
          {lineage ? '返回分析分支' : '指标来源'}
        </button>
      )}
      {!lineage && (region || measure) && (
        <button className="rg-source-toggle" onClick={() => expand(!showSource)}>
          {showSource ? '返回分析分支' : '展开输入流程'}
        </button>
      )}
    </div>
  );
}

function Lineage({ fields, title }: { fields: DataField[]; title: string }) {
  const nodes: Node[] = [];
  const edges: { id: string; source: string; target: string; markerEnd: { type: MarkerType } }[] = [];
  const columns = new Map<string, number>();
  const levels = new Map<number, number>();
  const connect = (source: string, target: string) =>
    edges.push({ id: source + '-' + target, source, target, markerEnd: { type: MarkerType.ArrowClosed } });
  function node(id: string, level: number, heading: string, detail: string) {
    const index = levels.get(level) ?? 0;
    levels.set(level, index + 1);
    columns.set(id, level);
    nodes.push({
      id,
      position: { x: level * 280, y: index * 112 },
      data: {
        label: (
          <div style={{ textAlign: 'left', overflowWrap: 'anywhere' }}>
            <small>{heading}</small>
            <div>{detail}</div>
          </div>
        ),
      },
      style: {
        border: '1px solid var(--border)',
        width: 212,
        background: 'var(--panel)',
        color: 'var(--ink)',
        borderRadius: 6,
        fontSize: 13,
        padding: 12,
      },
    });
  }
  node('base', 0, 'v1 · 研究单元', title);
  const sources = new Map<string, string>();
  const fieldNodes = new Map<string, string>();
  for (const f of fields) {
    const o = f.origin;
    if (!o) {
      fieldNodes.set(f.key, 'base');
      continue;
    }
    const id = o.kind === 'lisa' ? 'study' + o.study : f.key;
    fieldNodes.set(f.key, id);
    if (columns.has(id)) continue;
    const label = (k: string) => fields.find((t) => t.key === k)?.label ?? k;
    const upstream = new Set(o.inputs?.map((k) => fieldNodes.get(k) ?? 'base') ?? ['base']);
    const ref = o.kind === 'join' ? o.from : o.digest;
    if (ref) {
      if (!sources.has(ref)) {
        const source = 'src' + ref;
        node(
          source,
          0,
          o.kind === 'join' ? '关联研究' : o.kind === 'events' ? '业务事件表' : 'CSV 属性表',
          o.title ?? '外部表格',
        );
        sources.set(ref, source);
      }
      upstream.add(sources.get(ref)!);
    }
    const depth = Math.max(...Array.from(upstream, (k) => columns.get(k) ?? 0)) + 1;
    const detail =
      o.expression?.replace(/\[([^\]]+)\]/g, (_, k) => label(k)) ??
      o.category ??
      (o.options
        ? [
            o.title,
            o.options.contiguity,
            o.options.permutations,
            o.correction?.toUpperCase(),
            'α ' + o.alpha,
          ].join(' · ')
        : o.code
          ? '按 ' + o.code + ' 关联'
          : '编码与几何校验');
    node(id, depth, 'v' + o.version + ' · ' + (o.kind === 'lisa' ? 'Moran / LISA' : f.label), detail);
    for (const k of upstream) connect(k, id);
  }
  for (const n of nodes) n.position.y -= (levels.get(columns.get(n.id)!)! - 1) * 56;
  return (
    <ReactFlow
      nodes={nodes.map((n) => ({ ...n, sourcePosition: Position.Right, targetPosition: Position.Left }))}
      edges={edges}
      fitView
      nodesConnectable={false}
      nodesDraggable={false}
      deleteKeyCode={null}
    >
      <Background gap={20} size={1.15} color="var(--wf-dot)" />
    </ReactFlow>
  );
}
function ToolGraph({ plan, runId }: { plan: Definition; runId: string }) {
  const labels: Record<string, string> = {
    ...steps,
    matched: '空间连接',
    count: plan.parameters.deduplicate ? '按编号计数' : '逐行计数',
    joined: '关联人口',
    rate: '每 ' + plan.parameters.per + ' 人点位数',
  };
  const [selected, choose] = useState<string[]>([]);
  const [modal, open] = useState(false),
    [name, rename] = useState(''),
    [state, notice] = useState(''),
    [busy, wait] = useState(false);
  const origin = useRef<{ x: number; y: number }>();
  const graph = useRef<Pick<ReactFlowInstance, 'getNodes' | 'screenToFlowPosition'>>();
  const needed = new Set(selected);
  const mode = selected.includes('rate') || selected.includes('joined') ? 'rate' : 'count';
  if (plan.mode !== 'spatial' && selected.length) needed.add(mode);
  for (const node of [...plan.steps].reverse())
    if (needed.has(node.id)) Object.values(node.inputs).forEach((k) => needed.add(k));
  const positions: Record<string, number[]> = {
    areas: [0, 128],
    points: [0, 252],
    matched: [192, 252],
    count: [386, 252],
    population: [386, 128],
    joined: [580, 252],
    rate: [774, 252],
    lines: [0, 0],
    targets: [0, 220],
    firstGrid: [0, 344],
    lastGrid: [0, 442],
    clip: [202, 0],
    length: [404, 0],
    density: [606, 0],
    nearest: [202, 195],
    first: [202, 327],
    last: [202, 442],
    change: [404, 379],
  };
  const nodes = [...plan.inputs, ...plan.steps.map((s) => s.id)].map((id) => ({
    id,

    position: { x: positions[id][0], y: positions[id][1] },
    data: { label: roles[id] || labels[id] },
    sourcePosition: Position.Right,
    targetPosition: Position.Left,
    style: {
      background: needed.has(id) ? 'var(--pale)' : 'var(--panel)',
      color: 'var(--ink)',
      border:
        (selected.includes(id) ? '2px' : '1px') +
        ' solid ' +
        (needed.has(id) ? 'var(--accent)' : 'var(--border)'),
      borderRadius: 5,
      padding: '15px 7px',
    },
  }));
  const edges = plan.steps.flatMap((n) =>
    Object.values(n.inputs).map((source) => ({
      id: n.id + '-' + source,
      source,
      target: n.id,
      markerEnd: { type: MarkerType.ArrowClosed },
      style: { stroke: needed.has(n.id) ? 'var(--accent)' : '#899eae', strokeWidth: 1.6 },
    })),
  );
  async function save() {
    wait(true);
    try {
      const t = await api<{ version: number }>('/tools', { runId, name, steps: selected, mode });
      notice('已保存 v' + t.version + ' · 开始页可重新绑定');
      open(false);
    } catch (e) {
      notice((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        fitView
        fitViewOptions={{ padding: 0.25, maxZoom: 1.18 }}
        nodesConnectable={false}
        nodesDraggable={false}
        deleteKeyCode={null}
        selectionOnDrag
        panOnDrag={[1, 2]}
        onNodeClick={(_, n) => {
          if (labels[n.id]) {
            notice('');
            choose((ids) => (ids.includes(n.id) ? ids.filter((k) => k !== n.id) : [...ids, n.id]));
          }
        }}
        onInit={(instance) => {
          graph.current = instance;
        }}
        onPointerDownCapture={(e) => {
          origin.current = { x: e.clientX, y: e.clientY };
        }}
        onSelectionStart={() => notice('')}
        onSelectionEnd={(e) => {
          const instance = graph.current;
          if (!instance || !origin.current) return;
          const a = instance.screenToFlowPosition(origin.current);
          const b = instance.screenToFlowPosition({ x: e.clientX, y: e.clientY });
          const ids = instance
            .getNodes()
            .filter((n) => {
              if (!labels[n.id]) return false;
              const x = n.position.x + (n.measured?.width ?? 150) / 2,
                y = n.position.y + (n.measured?.height ?? 50) / 2;
              return (
                x >= Math.min(a.x, b.x) &&
                x <= Math.max(a.x, b.x) &&
                y >= Math.min(a.y, b.y) &&
                y <= Math.max(a.y, b.y)
              );
            })
            .map((n) => n.id);
          choose(ids);
          origin.current = undefined;
        }}
      >
        <Background gap={20} />
      </ReactFlow>
      <div className="wf-tray wf-tools">
        <button onClick={() => choose([])} disabled={!selected.length}>
          清除
        </button>
        <button
          disabled={!selected.length}
          onClick={() => {
            notice('');
            rename(
              plan.mode !== 'spatial'
                ? mode === 'rate'
                  ? '按人口标准化点位数'
                  : '按区域统计点位'
                : selected.map((id) => labels[id]).join(' · '),
            );
            open(true);
          }}
        >
          封装所选步骤 {selected.length || ''}
        </button>
        <span>{state || (!selected.length ? '点选或框选算子' : '已包含上游依赖')}</span>
      </div>
      {modal && (
        <Modal title="保存复合工具" close={() => open(false)}>
          <main>
            <label>
              工具名称
              <input value={name} onChange={(e) => rename(e.target.value)} />
            </label>
            <p>
              输入{' '}
              {plan.inputs
                .filter((id) => needed.has(id))
                .map((id) => roles[id])
                .join(' + ')}
            </p>
            <p>
              计算{' '}
              {plan.steps
                .filter((s) => needed.has(s.id))
                .map((s) => labels[s.id])
                .join('、')}
            </p>
            {state && <p role="alert">{state}</p>}
          </main>
          <footer>
            <button onClick={() => open(false)}>取消</button>
            <button className="rg-action" disabled={busy || !name.trim()} onClick={save}>
              保存新版本
            </button>
          </footer>
        </Modal>
      )}
    </>
  );
}
