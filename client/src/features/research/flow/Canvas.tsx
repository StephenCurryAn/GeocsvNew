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
  prepare: () => void;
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
  prepare,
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
      {region && showSource ? (
        <Sources region={region} prepare={prepare} />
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
      {region && (
        <button className="rg-source-toggle" onClick={() => expand(!showSource)}>
          {showSource ? '返回分析分支' : '展开输入流程'}
        </button>
      )}
    </div>
  );
}

function Sources({ region, prepare }: { region: Region; prepare: () => void }) {
  const { plan, config: c } = region;
  const labels: Record<string, string> = {
    areas: '区域边界',
    points: '点位记录',
    population: '人口表',
    matched: '空间连接',
    count: c.point.id ? '编号去重计数' : '按行计数',
    joined: '关联人口',
    rate: '每 ' + c.per + ' 人点位数',
  };
  const positions: Record<string, number[]> = {
    areas: [0, 0],
    points: [0, 114],
    population: [390, 0],
    matched: [195, 114],
    count: [390, 114],
    joined: [585, 114],
    rate: [780, 114],
  };
  const nodes = [...plan.inputs, ...plan.steps.map((s) => s.id)].map((id) => ({
    id,
    data: { label: labels[id] },
    position: { x: positions[id][0], y: positions[id][1] },
    sourcePosition: Position.Right,
    targetPosition: Position.Left,
    style: {
      border: '1px solid var(--accent)',
      borderRadius: 8,
      color: 'var(--ink)',
      background: 'var(--panel)',
      padding: '14px',
    },
  }));
  const edges = plan.steps.flatMap((s) =>
    Object.entries(s.inputs).map(([port, source]) => ({
      id: s.id + port,
      source,
      target: s.id,
      style: { stroke: 'var(--accent)', strokeWidth: 2 },
      markerEnd: { type: MarkerType.ArrowClosed, color: 'var(--accent)' },
    })),
  );
  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      fitView
      fitViewOptions={{ padding: 0.16 }}
      nodesConnectable={false}
      nodesDraggable={false}
      onNodeClick={prepare}
    >
      <Background gap={20} />
    </ReactFlow>
  );
}
