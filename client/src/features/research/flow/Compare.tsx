import { useState } from 'react';
import type { Map as GLMap } from 'maplibre-gl';
import { ArrowRight, ArrowLeftRight, Box, Grid2X2, MapPin, ScanLine, Users, Download } from 'lucide-react';
import { pivot, fields, scale, type Pack, type View, signed, type Unit } from '../pivot';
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
  pairIds,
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
  pairIds?: string[];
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
  const ps = branches(g),
    [a, setA] = useState(pairIds?.[0] ?? ps[0]?.id),
    [b, setB] = useState(pairIds?.[1] ?? ps[1]?.id);
  const [solid, change] = useState(false),
    [maps] = useState(() => new Set<GLMap>());
  const [groupOnly, highlight] = useState(false);
  const left = ps.find((p) => p.id === a),
    right = ps.find((p) => p.id === b);
  if (!left || !right)
    return (
      <div className="wf-empty">
        <ArrowLeftRight />
        <h2>需要两条透视分支</h2>
        <button onClick={back}>返回画布，复制一条透视分支</button>
      </div>
    );
  const both = [left, right],
    pair = both.map((p) => getCell(outputs[p.id], focus.code));
  const [l, r] = pair;
  const delta = compare(l, r);
  const similar = left.params.metric === right.params.metric;
  const ready = both.every((p) => outputs[p.id]);
  const unit = fields[left.params.metric][1];
  const pick = (u: Unit) => setFocus(u.code);
  const diff = r && l ? r.value - l.value : 0;
  const lookup = new Map(pack.rows.map((u) => [u.code, u]));
  const sourceOf = (p: Branch) => {
    const result: string[] = [];
    let cur = g.nodes.find((n) => n.id === p.parent);
    while (cur?.kind === 'filter') {
      result.unshift(params(cur));
      const id = cur.parent;
      cur = g.nodes.find((n) => n.id === id);
    }
    return result.join(' 且 ') || '全部单元';
  };
  return (
    <section className="wf-compare">
      <div className="wf-compare-top">
        <MapPin />
        跟踪单元
        <select aria-label="跟踪单元" value={focus.code} onChange={(e) => setFocus(e.target.value)}>
          {pack.rows.map((u) => (
            <option key={u.code} value={u.code}>
              {u.county} · {u.name}
            </option>
          ))}
        </select>
        <button
          aria-pressed={groupOnly}
          className={groupOnly ? 'active' : ''}
          onClick={() => highlight(!groupOnly)}
        >
          <Users />
          只突出同组
        </button>
        <button
          onClick={() => {
            setB(a);
            setA(b);
          }}
        >
          <ArrowLeftRight />
          交换两侧
        </button>
        <button className={solid ? 'active' : ''} onClick={() => change(!solid)}>
          <Box /> {solid ? '切到 2D' : '切到 3D'}
        </button>
        <button
          disabled={!ready}
          onClick={() =>
            download('分支对比', {
              focus: focus.code,
              branches: both.map((n, i) => ({
                plan: n.params,
                filter: sourceOf(n),
                artifact: outputs[n.id].id,
                cell: pair[i],
              })),
              members: delta,
            })
          }
        >
          <Download />
          导出对比
        </button>
      </div>
      <div className="wf-sides">
        {both.map((p, i) => {
          const { metric, row, col } = p.params,
            c = pair[i],
            out = outputs[p.id],
            plan = p.params;
          const flagged = g.nodes.some(
            (n) => n.kind === 'diagnosis' && n.parent === p.id && outputs[n.id]?.flags?.includes(c?.id || ''),
          );
          const ids = new Set(c?.codes || ['']);
          const domain = new Set(out?.cells?.flatMap((x) => x.codes));
          const bins =
            out &&
            pivot(
              pack.rows.filter((u) => domain.has(u.code)),
              plan,
            );
          const range = (axis: 'x' | 'y', id: string) =>
            bins?.[axis].range(Number(id)) + ' ' + fields[axis === 'x' ? col : row][1];
          const model = { ...view, solid, units: true, period: undefined, color: metric, network: false };
          const { colors, cuts } = scale(pack.rows, model);
          const bands =
            metric === 'shareChange'
              ? ['< 0', '0', '(0, 1]', '(1, 2]', '(2, 4]', '> 4']
              : cuts.map((t) => '≤ ' + Number(t.toFixed(2))).concat('> ' + Number(cuts[3].toFixed(2)));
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
                      {tag(n, g)} · {params(n)} · {fields[n.params.metric][0]}
                    </option>
                  ))}
                </select>
                <button onClick={() => apply(p)} disabled={!out?.count}>
                  用于工作台 <ArrowRight />
                </button>
              </div>
              <p>
                {fields[row][0]} × {fields[col][0]} · {sourceOf(p)} {out && ' · ' + out.count + ' 个单元'}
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
                    <b>{c ? signed(c.value, metric) : '未入样'}</b> {c && fields[metric][1]}{' '}
                    <small>{c ? '组内 n = ' + c.codes.length : '此编码已被筛除'}</small>
                    {flagged && <em>小样本</em>}
                  </div>
                  <div className="wf-map">
                    <StudioMap
                      dark={dark}
                      maps={maps}
                      pack={pack}
                      view={model}
                      focus={focus}
                      group={c ? ids : undefined}
                      selected={groupOnly ? ids : domain.size ? domain : new Set([''])}
                      onPick={pick}
                      onBrush={(codes) => {
                        if (codes.length) setFocus(codes[0]);
                      }}
                    />
                    <div className="wf-scale">
                      <strong>
                        {fields[metric][0]} · {fields[metric][1]}
                      </strong>
                      {colors.map((color, j) => (
                        <span key={color}>
                          <i style={{ background: color }} />
                          {bands[j]}
                        </span>
                      ))}
                      {solid && <small>高度 · {fields[model.height][0]}</small>}
                    </div>
                    <span className="wf-credit">© OpenStreetMap · DataV.GeoAtlas</span>
                  </div>
                  <div className="wf-mini-heading">
                    <Grid2X2 />
                    交叉透视 · {fields[metric][0]}
                    <small>
                      {c
                        ? '行 ' + range('y', c.id.split('-')[0]) + '　列 ' + range('x', c.id.split('-')[1])
                        : '选择格子追踪代表单元'}
                    </small>
                  </div>
                  <div
                    className="wf-results"
                    style={{
                      gridTemplateColumns:
                        'repeat(' +
                        Math.max(1, new Set(out.cells?.map((x) => x.id.split('-')[1])).size) +
                        ',1fr)',
                    }}
                  >
                    {Array.from(new Set(out.cells?.map((x) => x.id.split('-')[0])))
                      .sort()
                      .flatMap((y) =>
                        Array.from(new Set(out.cells?.map((x) => x.id.split('-')[1])))
                          .sort()
                          .map((x) => {
                            const key = y + '-' + x,
                              cell = out.cells?.find((v) => v.id === key);
                            const max = Math.max(0.01, ...(out.cells || []).map((v) => Math.abs(v.value)));
                            return cell ? (
                              <button
                                key={key}
                                className={cell === c ? 'is-cell' : ''}
                                style={{
                                  background:
                                    'color-mix(in srgb,' +
                                    (cell.value < 0 ? '#fa9b37' : 'var(--branch)') +
                                    ' ' +
                                    (10 + (Math.abs(cell.value) / max) * 51) +
                                    '%, var(--panel))',
                                }}
                                title={
                                  range('y', y) +
                                  ' × ' +
                                  range('x', x) +
                                  '　' +
                                  cell.codes
                                    .slice(0, 10)
                                    .map((code) => lookup.get(code)?.name)
                                    .join('、')
                                }
                                onClick={() => setFocus(cell.codes[0])}
                              >
                                <b>{signed(cell.value, plan.metric)}</b>
                                <small>n={cell.codes.length}</small>
                              </button>
                            ) : (
                              <span key={key}>—</span>
                            );
                          }),
                      )}
                  </div>
                </>
              )}
            </section>
          );
        })}
      </div>
      <footer>
        <div>
          <strong>{focus.name} · 所在组统计值差</strong>
          <b>
            {!ready
              ? '等待执行'
              : !similar
                ? '指标不同，分别查看'
                : !l || !r
                  ? '未同时入样'
                  : (diff > 0 ? '+' : '') + diff.toFixed(2) + ' ' + unit}
          </b>
          <small>右侧减左侧 · 颜色表示自身指标，白线标同组，黄线标跟踪单元</small>
        </div>
        {(['same', 'left', 'right'] as const).map((k, i) => (
          <div key={k}>
            <strong>
              <Users />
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
