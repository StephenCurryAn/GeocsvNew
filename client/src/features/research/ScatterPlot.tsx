import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import type { Unit } from './pivot';
import { commonDenominator, correlations, extent, paired, type ScatterField } from './scatter';
import './scatter.css';

type Point = { x: number; y: number };
const fmt = (n: number | null) => (n === null ? '—' : n.toFixed(3));
const tick = (n: number) => new Intl.NumberFormat('zh-CN', { maximumSignificantDigits: 3 }).format(n);
export function Scatter({
  xy,
  rows,
  fields,
  selected,
  onSelect,
  onBranch,
}: {
  xy?: string[];
  rows: Unit[];
  fields: ScatterField[];
  selected: string[];
  onSelect: (ids: string[]) => void;
  onBranch: (ids: string[]) => void;
}) {
  const [xKey, setX] = useState(xy?.[0] ?? ''),
    [yKey, setY] = useState(xy?.[1] ?? '');
  const [central, setCentral] = useState(false);
  const [size, setSize] = useState({ width: 500, height: 180 });
  const [brush, setBrush] = useState<{ start: Point; end: Point } | null>(null);
  const start = useRef<Point | null>(null);
  const chart = useRef<SVGSVGElement>(null);
  const xf = fields.find((f) => f.key === xKey) ?? fields[0];
  const yf = fields.find((f) => f.key === yKey && f.key !== xf?.key) ?? fields.find((f) => f.key !== xf?.key);
  const hasFields = !!xf && !!yf;
  const pairs = useMemo(() => (xf && yf ? paired(rows, xf.key, yf.key) : []), [rows, xf, yf]);
  const stats = useMemo(() => correlations(pairs), [pairs]);
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  useEffect(() => {
    const el = chart.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      const rect = el.getBoundingClientRect();
      if (rect.width && rect.height) setSize({ width: rect.width, height: rect.height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasFields]);
  const left = 53,
    right = Math.max(left + 1, size.width - 15),
    top = 24,
    bottom = Math.max(top + 1, size.height - 28);
  const [xmin, xmax] = extent(
    pairs.map((p) => p.x),
    central,
  );
  const [ymin, ymax] = extent(
    pairs.map((p) => p.y),
    central,
  );
  const plotted = useMemo(
    () =>
      pairs
        .filter((p) => p.x >= xmin && p.x <= xmax && p.y >= ymin && p.y <= ymax)
        .map((p) => ({
          id: p.id,
          name: p.name,
          x: left + ((p.x - xmin) / (xmax - xmin)) * (right - left),
          y: bottom - ((p.y - ymin) / (ymax - ymin)) * (bottom - top),
        })),
    [pairs, xmin, xmax, ymin, ymax, right, bottom],
  );
  const position = (e: PointerEvent<SVGSVGElement>): Point => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(left, Math.min(right, e.clientX - rect.left)),
      y: Math.max(top, Math.min(bottom, e.clientY - rect.top)),
    };
  };
  const down = (e: PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    start.current = position(e);
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent<SVGSVGElement>) => {
    if (start.current) setBrush({ start: start.current, end: position(e) });
  };
  const up = (e: PointerEvent<SVGSVGElement>) => {
    if (!start.current) return;
    const a = start.current,
      b = position(e);
    start.current = null;
    setBrush(null);
    if (Math.hypot(a.x - b.x, a.y - b.y) < 5) {
      let nearest = '',
        distance = 10;
      for (const p of plotted) {
        const d = Math.hypot(p.x - b.x, p.y - b.y);
        if (d < distance) {
          distance = d;
          nearest = p.id;
        }
      }
      onSelect(nearest ? [nearest] : []);
    } else {
      onSelect(
        plotted
          .filter(
            (p) =>
              p.x >= Math.min(a.x, b.x) &&
              p.x <= Math.max(a.x, b.x) &&
              p.y >= Math.min(a.y, b.y) &&
              p.y <= Math.max(a.y, b.y),
          )
          .map((p) => p.id),
      );
    }
  };
  if (!xf || !yf) return <section className="rs-scatter">需要至少两个数值指标。</section>;
  return (
    <section className="rs-scatter">
      <header className="rs-scatter-head">
        <label>
          X{' '}
          <select value={xf.key} onChange={(e) => setX(e.target.value)}>
            {fields.map((f) => (
              <option key={f.key} value={f.key}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Y{' '}
          <select value={yf.key} onChange={(e) => setY(e.target.value)}>
            {fields
              .filter((f) => f.key !== xf.key)
              .map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
          </select>
        </label>
        <span className="rs-scatter-spacer" />
        <button type="button" className={central ? 'active' : ''} onClick={() => setCentral(!central)}>
          {central ? '完整范围' : '99% 视窗'}
        </button>
        <button type="button" disabled={!selected.length} onClick={() => onBranch(selected)}>
          选区建分支
        </button>
      </header>
      <div className="rs-scatter-stats">
        <span>
          Pearson <b>{fmt(stats.pearson)}</b>
        </span>
        <span>
          Spearman <b>{fmt(stats.spearman)}</b>
        </span>
        <span>
          有效 <b>{pairs.length.toLocaleString()}</b>
        </span>
        <span>
          缺测 <b>{(rows.length - pairs.length).toLocaleString()}</b>
        </span>
        {central && <span>视窗内 {plotted.length.toLocaleString()} · 系数按全样本计算</span>}
      </div>
      {commonDenominator(xf, yf) && (
        <div className="rs-scatter-note">
          两项指标共用分母「{xf.denominator === 'area' ? '区域面积' : xf.denominator}」，可能影响相关性。
        </div>
      )}
      <div className="rs-scatter-chart">
        <svg
          ref={chart}
          role="img"
          aria-label={`${xf.label}与${yf.label}散点图，可点选或拖动框选`}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={() => {
            start.current = null;
            setBrush(null);
          }}
        >
          <text x={left} y={12} fontSize="11" fill="currentColor">
            Y · {yf.label}
            {yf.unit ? ' · ' + yf.unit : ''}
          </text>
          {[0, 0.5, 1].map((t) => (
            <g key={t} className="rs-scatter-grid">
              <line x1={left} x2={right} y1={bottom - t * (bottom - top)} y2={bottom - t * (bottom - top)} />
              <text x={left - 6} y={bottom - t * (bottom - top) + 4} textAnchor="end">
                {tick(ymin + t * (ymax - ymin))}
              </text>
              <line x1={left + t * (right - left)} x2={left + t * (right - left)} y1={top} y2={bottom} />
              <text x={left + t * (right - left)} y={bottom + 17} textAnchor="middle">
                {tick(xmin + t * (xmax - xmin))}
              </text>
            </g>
          ))}
          {plotted.length > 1000 && (
            <path
              className="rs-scatter-dot"
              d={plotted
                .filter((p) => !selectedSet.has(p.id))
                .map((p) => `M${p.x - 2.8},${p.y}a2.8,2.8 0 1,0 5.6,0a2.8,2.8 0 1,0 -5.6,0`)
                .join(' ')}
            />
          )}
          {plotted
            .filter((p) => plotted.length <= 1000 || selectedSet.has(p.id))
            .map((p, i) => (
              <circle
                key={p.id + ':' + i}
                cx={p.x}
                cy={p.y}
                r={selectedSet.has(p.id) ? 4.4 : 2.8}
                className={selectedSet.has(p.id) ? 'rs-scatter-selected' : 'rs-scatter-dot'}
              >
                <title>{p.name}</title>
              </circle>
            ))}
          {brush && (
            <rect
              className="rs-scatter-brush"
              x={Math.min(brush.start.x, brush.end.x)}
              y={Math.min(brush.start.y, brush.end.y)}
              width={Math.abs(brush.end.x - brush.start.x)}
              height={Math.abs(brush.end.y - brush.start.y)}
            />
          )}
        </svg>
        <div className="rs-scatter-axis">
          X · {xf.label}
          {xf.unit ? ' · ' + xf.unit : ''}
        </div>
      </div>
    </section>
  );
}
