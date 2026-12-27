import { useEffect, useState } from 'react';
import { categoryComparison } from './categoryCompare';
import type { Map as GLMap } from 'maplibre-gl';
import { ScanLine } from 'lucide-react';
import {
  fieldInfo,
  summaryUnit,
  formatNumber,
  type DataField,
  scale,
  type Pack,
  type View,
  signed,
  type Unit,
} from '../pivot';
import { lisaColors } from '../regions/lisaColors';
import { StudioMap } from '../StudioMap';
import {
  branches,
  getCell,
  compare,
  params,
  tag,
  download,
  type Branch,
  type Graph,
  type Outputs,
} from './model';

export function BranchCompare({
  period,
  runId,
  schema,
  pairIds,
  onPairChange,
  sharedMaps,
  initialCategory,
  onCategoryChange,
  g,
  outputs,
  pack,
  view,
  dark,
  focus,
  setFocus,
  apply,
  back,
}: {
  period: ReturnType<typeof import('../studyScope').studyPeriod>;
  runId: string;
  schema?: DataField[];
  pairIds?: string[];
  onPairChange?: (ids: string[]) => void;
  sharedMaps?: Set<GLMap>;
  initialCategory?: string;
  onCategoryChange?: (category: string) => void;
  g: Graph;
  outputs: Outputs;
  pack: Pack;
  view: View;
  dark: boolean;
  focus: Unit;
  setFocus: (code: string) => void;
  apply: (n: Branch) => void;
  back: () => void;
}) {
  const ps = branches(g);
  const topics = ps
    .filter(
      (p) =>
        p.parent === g.nodes.find((n) => n.kind === 'source')?.id &&
        schema?.some(
          (f) => f.origin?.prop === 'cluster' && (f.key === p.params.row || f.key === p.params.col),
        ),
    )
    .reverse();
  if (new URLSearchParams(location.search).has('definitions')) topics.reverse();
  const defaults = pairIds ?? (topics.length >= 2 ? topics : ps).map((p) => p.id);
  const [chosenA, setA] = useState<string>(),
    [chosenB, setB] = useState<string>();
  const a = chosenA ?? defaults[0],
    b = chosenB ?? defaults[1];
  const [category, chooseCategory] = useState(initialCategory ?? '');
  useEffect(() => {
    if (a && b) onPairChange?.([a, b]);
  }, [a, b, onPairChange]);
  const [solid, change] = useState(view.solid),
    [localMaps] = useState(() => new Set<GLMap>());
  const maps = sharedMaps ?? localMaps;
  const [groupOnly, highlight] = useState(false);
  const left = ps.find((p) => p.id === a),
    right = ps.find((p) => p.id === b);
  const alignment =
    left && right ? categoryComparison([left, right], schema ?? [], outputs, pack.rows) : undefined;
  const categoryKey = category && alignment?.keys.includes(category) ? category : alignment?.keys[0];
  useEffect(() => {
    onCategoryChange?.(categoryKey ?? '');
  }, [categoryKey, onCategoryChange]);
  if (!left || !right)
    return (
      <div className="wf-empty">
        <h2>需要两条透视分支</h2>
        <button onClick={back}>返回画布，复制一条透视分支</button>
      </div>
    );
  const both: [Branch, Branch] = [left, right];
  const aligned = categoryKey ? alignment?.select(categoryKey) : undefined;
  const pair = aligned?.cells ?? both.map((p) => getCell(outputs[p.id], focus.code));
  const [l, r] = pair;
  const delta = aligned?.delta ?? compare(l, r);
  const similar =
    left.params.metric === right.params.metric &&
    summaryUnit(left.params.stat, '') === summaryUnit(right.params.stat, '');
  const ready = both.every((p) => outputs[p.id]);
  const unit = summaryUnit(left.params.stat, fieldInfo(left.params.metric, schema)[1]);
  const pick = (u: Unit) => setFocus(u.code);
  const diff = r && l ? r.value - l.value : 0;
  const lookup = new Map(pack.rows.map((u) => [u.code, u]));
  const sourceOf = (p: Branch) => {
    const result: string[] = [];
    let cur = g.nodes.find((n) => n.id === p.parent);
    while (cur?.kind === 'filter') {
      result.unshift(params(cur, schema));
      const id = cur.parent;
      cur = g.nodes.find((n) => n.id === id);
    }
    return result.join(' 且 ') || '全部单元';
  };
  return (
    <section className="wf-compare">
      <div className="wf-compare-top">
        {alignment && alignment.keys.length > 0 && (
          <label>
            对齐分类{' '}
            <select
              aria-label="对齐分类"
              value={categoryKey}
              onChange={(e) => chooseCategory(e.target.value)}
            >
              {alignment.keys.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </label>
        )}
        <button
          aria-pressed={groupOnly}
          className={groupOnly ? 'active' : ''}
          onClick={() => highlight(!groupOnly)}
        >
          只突出同组
        </button>
        <button
          onClick={() => {
            setB(a);
            setA(b);
          }}
        >
          交换两侧
        </button>
        <button className={solid ? 'active' : ''} onClick={() => change(!solid)}>
          {solid ? '切到 2D' : '切到 3D'}
        </button>
        <button
          disabled={!ready}
          onClick={() =>
            download('分支对比', {
              period,
              runId,
              category: categoryKey,
              focus: focus.code,
              branches: both.map((n, i) => ({
                plan: n.params,
                filter: sourceOf(n),
                artifact: outputs[n.id].id,
                sampleCount: outputs[n.id].count,
                groupCount: pair[i]?.codes.length ?? 0,
                cell: pair[i],
              })),
              members: delta,
            })
          }
        >
          导出对比
        </button>
      </div>
      <div className="wf-sides">
        {both.map((p, i) => {
          const { metric, row, col } = p.params,
            c = pair[i],
            out = outputs[p.id];
          const flagged = g.nodes.some(
            (n) => n.kind === 'diagnosis' && n.parent === p.id && outputs[n.id]?.flags?.includes(c?.id || ''),
          );
          const ids = new Set(c?.codes.length ? c.codes : ['']);
          const domain = new Set(out?.cells?.flatMap((x) => x.codes));
          const model = { ...view, solid, units: true, period: undefined, color: metric, network: false };
          const { colors, cuts } = scale(pack.rows, model);
          const cluster = schema?.find(
            (f) => (f.key === row || f.key === col) && f.origin?.prop === 'cluster',
          );
          const topic = cluster
            ? {
                label: cluster.label,
                clusters: Object.fromEntries(
                  pack.rows.map((u) => [u.code, String(u[cluster.key as typeof metric])]),
                ),
              }
            : undefined;
          const bands =
            metric === 'shareChange' && !view.grading
              ? ['< 0', '0', '(0, 1]', '(1, 2]', '(2, 4]', '> 4']
              : !cuts.length
                ? ['全部']
                : cuts.map((t) => '≤ ' + Number(t.toFixed(2))).concat('> ' + Number(cuts.at(-1)!.toFixed(2)));
          return (
            <section className={'wf-side ' + (i ? 'wf-b' : 'wf-a')} key={i}>
              <div className="wf-side-head">
                <b>{tag(p, g)}</b>
                <select
                  aria-label={i ? '右侧分支' : '左侧分支'}
                  value={p.id}
                  onChange={(e) => (i ? setB : setA)(e.target.value)}
                >
                  {ps.map((n) => (
                    <option key={n.id} value={n.id} disabled={n === both[1 - i]}>
                      {tag(n, g)} · {params(n, schema)} · {fieldInfo(n.params.metric, schema)[0]}
                    </option>
                  ))}
                </select>
                <button onClick={() => apply(p)} disabled={!out?.count}>
                  查看地图
                </button>
              </div>
              <p>
                {cluster?.origin ? (
                  <>
                    {cluster.origin.options?.contiguity === 'rook' ? 'Rook' : 'Queen'} ·{' '}
                    {cluster.origin.options?.permutations.toLocaleString()} 次 · 全局 I{' '}
                    {cluster.origin.globalI?.toFixed(4)} · p {cluster.origin.globalP?.toFixed(4) ?? '—'}
                  </>
                ) : (
                  <>
                    {fieldInfo(row, schema)[0]} × {fieldInfo(col, schema)[0]} · {sourceOf(p)}
                  </>
                )}
                {out && ' · ' + out.count + ' 个单元'}
              </p>
              {!out ? (
                <div className="wf-empty">
                  <ScanLine />
                  <h3>当前分支需要重算</h3>
                  <button onClick={back}>返回画布</button>
                </div>
              ) : (
                <>
                  <div className="wf-number">
                    <b>{c ? signed(c.value, metric, schema, p.params.stat) : '未入样'}</b>{' '}
                    {c && summaryUnit(p.params.stat, fieldInfo(metric, schema)[1])}{' '}
                    <small>
                      {c && topic && (aligned ? categoryKey : topic.clusters[focus.code]) + ' · '}
                      {c ? '组内 n = ' + c.codes.length : '此编码已被筛除'}
                    </small>
                    {flagged && !aligned && <em>小样本</em>}
                  </div>
                  <div className="wf-map">
                    <StudioMap
                      topic={topic}
                      schema={schema}
                      dark={dark}
                      maps={maps}
                      pack={pack}
                      view={model}
                      focus={focus}
                      group={c && (aligned || !topic) && ids.size < domain.size ? ids : undefined}
                      selected={groupOnly || aligned ? ids : domain.size ? domain : new Set([''])}
                      onPick={pick}
                      onBrush={(codes) => {
                        if (codes.length) setFocus(codes[0]);
                      }}
                    />
                    <div className="wf-scale">
                      {topic ? (
                        <>
                          <strong>
                            {cluster?.origin?.title} · {cluster?.origin?.correction?.toUpperCase()}{' '}
                            {cluster?.origin?.alpha}
                          </strong>
                          {Array.from(new Set(Object.values(topic.clusters))).map((k) => (
                            <span key={k}>
                              <i style={{ background: lisaColors[k] }} />
                              {k} {Object.values(topic.clusters).filter((x) => x === k).length}
                            </span>
                          ))}
                        </>
                      ) : (
                        <>
                          <strong>
                            {fieldInfo(metric, schema)[0]} · {fieldInfo(metric, schema)[1]}
                          </strong>
                          {colors.map((color, j) => (
                            <span key={color}>
                              <i style={{ background: color }} />
                              {bands[j]}
                            </span>
                          ))}
                        </>
                      )}
                      {solid && <small>高度 · {fieldInfo(model.height, schema)[0]}</small>}
                    </div>
                  </div>
                </>
              )}
            </section>
          );
        })}
      </div>
      <footer>
        <div>
          <strong>{aligned ? categoryKey + ' · 分类统计值差' : focus.name + ' · 所在组统计值差'}</strong>
          <b>
            {!ready
              ? '等待执行'
              : !similar
                ? '指标不同，分别查看'
                : !l || !r
                  ? '未同时入样'
                  : formatNumber(diff, { unit, stat: left.params.stat, positiveSign: true }) + ' ' + unit}
          </b>
        </div>
        {(['same', 'left', 'right'] as const).map((k, i) => (
          <div key={k}>
            <strong>
              {['两组共有', '仅左组', '仅右组'][i]} · {ready ? delta[k].length : '—'}
            </strong>
            <div className="wf-members">
              {ready &&
                delta[k].map((code) => (
                  <button key={code} onClick={() => setFocus(code)}>
                    {lookup.get(code)?.name}
                  </button>
                ))}
              {(!ready || !delta[k].length) && '—'}
            </div>
          </div>
        ))}
      </footer>
    </section>
  );
}
