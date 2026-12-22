import { memo, useMemo, useState, useRef, type CSSProperties } from 'react';
import {
  ReactFlow,
  Handle,
  Position,
  Background,
  BackgroundVariant,
  MiniMap,
  type Node,
  type NodeProps,
  type ReactFlowInstance,
  MarkerType,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  Check,
  Filter,
  Plus,
  Minus,
  Maximize,
  Undo2,
  Redo2,
  LayoutGrid,
  ChevronRight,
  Play,
  ArrowUpRight,
  Clock3,
  Split,
  Layers3,
} from 'lucide-react';
import { fields, signed, type Pack } from '../pivot';
import {
  layout,
  getCell,
  allowed,
  names,
  params,
  tag,
  branches,
  type Step,
  type Output,
  type Outputs,
  type Graph,
} from './model';

import { glyph, hue } from './theme';
type Detail = {
  step: Step;
  branch: string;
  out?: Output;
  from?: Output;
  shade: string;
  selected: boolean;
  title: string;
  focus: Pack['rows'][number];
  shape: string;
  size: number;
  hasOld: boolean;
  run: () => void;
  locked: boolean;
};
type DiagramNode = Node<Detail, 'operator'>;
function sampleShape(pack: Pack) {
  const paths: number[][][] = [];
  let x = 180,
    y = 90,
    X = -180,
    Y = -90;
  for (const { geometry: g } of pack.features) {
    for (const poly of g.type === 'Polygon' ? [g.coordinates] : g.coordinates) {
      const ring = poly[0];
      if (!ring?.length) continue;
      const shape = ring.filter((_, i) => i % Math.max(1, Math.floor(ring.length / 36)) === 0);
      paths.push(shape);
      for (const pt of shape) {
        x = Math.min(x, pt[0]);
        y = Math.min(y, pt[1]);
        X = Math.max(X, pt[0]);
        Y = Math.max(Y, pt[1]);
      }
    }
  }
  const w = X - x || 1,
    h = Y - y || 1;
  return paths
    .map(
      (pts) =>
        pts
          .map(
            ([lng, lat], i) =>
              (i ? 'L' : 'M') + (((lng - x) * 60) / w).toFixed(1) + ' ' + (((Y - lat) * 52) / h).toFixed(1),
          )
          .join('') + 'Z',
    )
    .join('');
}
function Mini({ step, out, from, shape, size, focus }: Detail) {
  if (step.kind === 'source')
    return (
      <svg className="wf-shape" viewBox="-1 -1 62 54">
        <path d={shape} fill="currentColor" stroke="var(--panel)" strokeWidth=".32" />
      </svg>
    );
  if (step.kind === 'pivot') {
    const cells = out?.cells || [],
      k = step.params.k;
    const max = Math.max(0.01, ...cells.map((c) => Math.abs(c.value)));
    const indices = (dim: number) =>
      cells.length
        ? [...new Set(cells.map((c) => c.id.split('-')[dim]))].sort()
        : Array.from({ length: k }, (_, i) => String(i + 1));
    const rows = indices(0),
      cols = indices(1);
    const tracked = getCell(out, focus.code);
    return (
      <svg className="wf-shape" viewBox="0 0 60 53">
        {Array.from({ length: rows.length * cols.length }, (_, i) => {
          const x = i % cols.length,
            y = Math.floor(i / cols.length),
            cell = cells.find((c) => c.id === rows[y] + '-' + cols[x]);
          return (
            <rect
              key={i}
              x={(x * 60) / cols.length}
              y={(y * 53) / rows.length}
              width={60 / cols.length - 2}
              height={53 / rows.length - 2}
              rx={2}
              fill={cell && cell.value < 0 ? '#ff9140' : 'currentColor'}
              stroke={cell && cell === tracked ? 'var(--ink)' : 'none'}
              strokeWidth={1.5}
              fillOpacity={cell ? 0.2 + (0.8 * Math.abs(cell.value)) / max : 0.09}
            />
          );
        })}
      </svg>
    );
  }
  const n = step.kind === 'diagnosis' ? out?.flags?.length : out?.count;
  const total = step.kind === 'diagnosis' ? from?.cells?.length : (from?.count ?? size);
  return (
    <svg className="wf-shape" viewBox="0 0 60 54">
      <circle cx={30} cy={27} r={21} fill="none" stroke="currentColor" strokeWidth="6" opacity=".14" />
      <circle
        transform="rotate(-90 30 27)"
        cx="30"
        cy="27"
        r="21"
        fill="none"
        pathLength="100"
        stroke="currentColor"
        strokeWidth="6"
        strokeLinecap="round"
        strokeDasharray={((n || 0) * 100) / (total || 1) + ' 100'}
      />
      <text x={30} y={32} fill="currentColor" fontWeight={700} fontSize={14} textAnchor="middle">
        {n ?? '–'}
      </text>
    </svg>
  );
}
const Operator = memo(function Operator({ data: d }: NodeProps<DiagramNode>) {
  const { step: n, branch, out, shade, selected } = d,
    Icon = glyph[n.kind],
    cell = getCell(out, d.focus.code);
  const headline = n.kind === 'source' ? d.title + ' · 指标' : n.kind === 'pivot' ? params(n) : names[n.kind];
  return (
    <article
      className={'wf-node ' + (selected ? 'wf-chosen ' : '') + (out ? 'done' : 'dirty')}
      data-id={n.id}
      style={{ '--color': shade } as CSSProperties}
    >
      {n.kind !== 'source' && <Handle type="target" position={Position.Left} isConnectable={!d.locked} />}
      <header title={headline}>
        <i>
          <Icon />
        </i>
        <strong>{headline}</strong>
        {branch && <em>{branch}</em>}
      </header>
      <div className="wf-node-data">
        <Mini {...d} />
        <div>
          <small>
            {n.kind === 'source' ? '研究单元' : n.kind === 'pivot' ? fields[n.params.metric][0] : params(n)}
          </small>
          <b>
            {n.kind === 'source'
              ? (out?.count ?? d.size)
              : n.kind === 'pivot' && cell
                ? signed(cell.value, n.params.metric)
                : n.kind === 'diagnosis' && out
                  ? out.flags?.length
                  : n.kind === 'filter' && out
                    ? out.count
                    : '—'}
          </b>
          <span>
            {n.kind === 'pivot'
              ? cell
                ? d.focus.name + '组 · n=' + cell.codes.length
                : out
                  ? d.focus.name + '未入样'
                  : d.focus.name + '所在组'
              : n.kind === 'source'
                ? '个单元 · 6 项指标'
                : n.kind === 'diagnosis'
                  ? '个小样本格'
                  : '个保留单元'}
          </span>
        </div>
      </div>
      <footer>
        <span>
          {out ? <Check /> : <Clock3 />}
          {out ? '已完成' : d.hasOld ? '需重算' : '待运行'}
        </span>
        <button
          className="nodrag nopan"
          disabled={d.locked}
          onClick={(e) => {
            e.stopPropagation();
            d.run();
          }}
          title="仅运行此节点"
          aria-label={'单步运行 ' + headline + ' ' + branch}
        >
          <Play />
        </button>
      </footer>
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
  compare: () => void;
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
  compare,
  fit,
}: Props) {
  const instance = useRef<ReactFlowInstance<DiagramNode> | null>(null);
  const [moving, move] = useState<{ id: string; x: number; y: number }>();
  const shape = useMemo(() => sampleShape(pack), [pack]);
  const n = g.nodes.find((n) => n.id === selected)!;
  const nodes: DiagramNode[] = g.nodes.map((s) => ({
    id: s.id,
    type: 'operator',
    position: { x: moving?.id === s.id ? moving.x : s.x, y: moving?.id === s.id ? moving.y : s.y },
    width: 229,
    height: 174,
    data: {
      step: s,
      branch: tag(s, g),
      out: outputs[s.id],
      from: outputs[s.parent || ''],
      shade: hue(s, g),
      selected: s.id === selected,
      title,
      focus,
      shape,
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
  const count = branches(g).length;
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
            nodes: g.nodes.map((v) => (v.id === s.id ? { ...v, x: s.position.x, y: s.position.y } : v)),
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
        fitViewOptions={{ padding: 0.11, maxZoom: 1.14 }}
        minZoom={0.16}
        maxZoom={1.65}
        onlyRenderVisibleElements={false}
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1.15} color="var(--wf-dot)" />
        <MiniMap
          pannable
          zoomable
          nodeColor={(s) => (s as DiagramNode).data.shade}
          maskColor="var(--wf-mask)"
          nodeBorderRadius={6}
          position="bottom-right"
          ariaLabel="画布导航"
        />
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
          <Filter />
          筛选
        </button>
        <button onClick={newPivot} disabled={locked}>
          <Plus />
          透视
        </button>
        <button onClick={fork} disabled={locked || !['pivot', 'diagnosis'].includes(n.kind)}>
          <Split />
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
          <Plus />
        </button>
        <button
          title="适应画布"
          onClick={() => instance.current?.fitView({ padding: 0.12, maxZoom: 1.14, duration: 260 })}
        >
          <Maximize />
        </button>
      </div>
      <button className="wf-tray wf-pair" onClick={compare} disabled={count < 2}>
        <Layers3 />
        {count} 条分支
        <ChevronRight />
        对比
        <ArrowUpRight />
      </button>
    </div>
  );
}
