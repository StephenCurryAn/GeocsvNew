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
        <button title="放大画布" onClick={() => instance.current?.zoomIn()}></button>
        <button
          title="适应画布"
          onClick={() => instance.current?.fitView({ padding: 0.12, maxZoom: 1.14, duration: 260 })}
        >
          <Maximize />
        </button>
      </div>
    </div>
  );
}
