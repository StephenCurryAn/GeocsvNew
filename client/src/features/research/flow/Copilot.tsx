import { useState, useRef, useEffect } from 'react';
import type { Map as GLMap } from 'maplibre-gl';
import {
  ArrowUp,
  ArrowUpRight,
  Box,
  ChartNoAxesCombined,
  ChevronRight,
  ClipboardCheck,
  Compass,
  Download,
  GitBranch,
  GitCompare,
  Grid2X2,
  History,
  Lightbulb,
  LoaderCircle,
  MapPin,
  Milestone,
  Network,
  ScanLine,
  Sparkles,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { StudioMap } from '../StudioMap';
import { fields, scale, signed, type Unit, type Pack, type Plan, type View } from '../pivot';
import {
  branches,
  params,
  tag,
  getCell,
  request,
  download,
  compare as members,
  type Step,
  type Branch,
  type Graph,
  type Document,
  type Outputs,
  type Cell,
  type Output,
} from './model';
import { conditions, ideas } from './researchIdeas';
import './copilot.css';

type Side = {
  node: string;
  artifact: string;
  tag: string;
  params: Plan;
  label: string;
  metric: string;
  unit: string;
  filters: string[];
  n: number;
  count: number;
  value: number | null;
  min?: number;
  flags?: number;
};
export type Turn = {
  id: string;
  question: string;
  focus: string;
  name: string;
  answer: string;
  createdAt: string;
  revision: number;
  executed: string[];
  source: 'rules' | 'semantic' | 'model';
  a: Side;
  b: Side;
  added: string[];
  removed: string[];
  diff: number | null;
};
type Props = {
  g: Graph;
  pack: Pack;
  outputs: Outputs;
  selected: Step;
  runId: string;
  revision: number;
  dark: boolean;
  view: View;
  focus: Unit;
  turns: Turn[];
  semantic: boolean;
  ready: boolean;
  locked: boolean;
  input: string;
  compose: (v: string) => void;
  select: (id: string) => void;
  setFocus: (code: string) => void;
  wait: (s: string) => void;
  receive: (doc: Document, turn: Turn) => void;
  canvas: () => void;
  compare: (a: string, b: string) => void;
  inspect: (id: string) => void;
  prepare: () => void;
  apply: (n: Branch) => void;
};
const engines = { rules: '本地规则', semantic: '本地 BGE', model: '云端模型' };
const icons = { bins: Grid2X2, stat: ChartNoAxesCombined, road: Milestone, alert: ScanLine, top: Trophy };
function Heat({ out, cell, pick }: { out: Output; cell?: Cell; pick: (s: string) => void }) {
  const cells = out.cells || [];
  const axis = (dim: number) => [...new Set(cells.map((c) => c.id.split('-')[dim]))].sort();
  const xs = axis(1),
    ys = axis(0);
  const max = Math.max(0.001, ...cells.map((c) => Math.abs(c.value)));
  return (
    <div className="cp-heat" style={{ gridTemplateColumns: 'repeat(' + Math.max(1, xs.length) + ',1fr)' }}>
      {ys.flatMap((y) =>
        xs.map((x) => {
          const id = y + '-' + x,
            c = cells.find((c) => c.id === id);
          return c ? (
            <button
              key={id}
              className={c === cell ? 'tracked' : ''}
              style={{
                background:
                  'color-mix(in srgb,' +
                  (c.value < 0 ? '#f59c50' : 'var(--tint)') +
                  ' ' +
                  (20 + (Math.abs(c.value) * 80) / max) +
                  '%,var(--inset))',
              }}
              onClick={() => pick(c.codes[0])}
              title={c.value.toFixed(2) + ' · n=' + c.codes.length}
            />
          ) : (
            <i key={id} />
          );
        }),
      )}
    </div>
  );
}
function Response({
  turn: t,
  active,
  inspect,
  revisit,
  compare,
}: {
  turn: Turn;
  active: boolean;
  inspect: (id: string) => void;
  revisit: () => void;
  compare: () => void;
}) {
  const one = t.a.node === t.b.node;
  return (
    <article className="cp-turn">
      <div className="cp-question">{t.question}</div>
      <div className="cp-byline">
        <Sparkles />
        {engines[t.source]} · {t.executed.length ? '新执行 ' + t.executed.length + ' 步' : '读取已有结果'}{' '}
        <small>v{t.revision}</small>
      </div>
      <div className="cp-trail">
        {(one ? [t.b] : [t.a, t.b]).map((side) => (
          <button
            key={side.artifact}
            onClick={() => inspect(side.artifact)}
            title={'查阅结果 #' + side.artifact.slice(0, 8)}
          >
            <b>{side.tag}</b>
            <span>
              {side.label}
              <small>
                {side.filters.join(' 且 ') || '全部样本'} · {side.count} 个单元{' '}
                {side.min !== undefined && ' · 阈值 ' + side.min}
              </small>
            </span>
            {side.value === null ? '未入样' : signed(side.value, side.params.metric)}
            <ChevronRight />
          </button>
        ))}
      </div>
      <p>{t.answer}</p>
      <div className="cp-links">
        {active ? (
          <>
            <button onClick={revisit}>
              <GitBranch />
              继续追问 {t.b.tag}
            </button>
            {!one && (
              <button onClick={compare}>
                <GitCompare />
                双屏对比
              </button>
            )}
          </>
        ) : (
          <small>历史版本 · 点击上方结果可追溯</small>
        )}
        <button onClick={() => download('研究记录-' + t.name, t)} title="导出这次追问">
          <Download />
        </button>
      </div>
    </article>
  );
}

export function Copilot(p: Props) {
  const {
    g,
    outputs,
    pack,
    focus,
    view,
    turns,
    locked,
    selected,
    runId,
    revision,
    ready,
    compose,
    input,
    semantic,
    dark,
  } = p;
  const ps = branches(g);
  const active =
    ps.find((s) => s.id === (selected.kind === 'diagnosis' ? selected.parent : selected.id)) ?? ps[0];
  const out = active && outputs[active.id];
  const matches = (t: Turn) =>
    outputs[t.b.node]?.id === t.b.artifact && outputs[t.a.node]?.id === t.a.artifact;
  const [recalled, recall] = useState('');
  const relevant = turns.filter((t) => matches(t) && t.b.node === active?.id);
  const latest =
    relevant.find((t) => t.id === recalled && t.focus === focus.code) ??
    relevant.find((t) => t.focus === focus.code);
  const prev =
    latest && latest.a.node !== latest.b.node ? latest : relevant.find((t) => t.a.node !== t.b.node);
  const other = ps.find((s) => s.id === prev?.a.node) ?? ps.find((s) => s !== active);
  const [solid, mode3d] = useState(true),
    [maps] = useState(() => new Set<GLMap>()),
    [mode, switchMode] = useState<'local' | 'auto' | 'model'>('local');
  const [error, fail] = useState(''),
    [pending, send] = useState(''),
    [log, toggleLog] = useState(false),
    [more, show] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null),
    history = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = history.current;
    if (el) el.scrollTop = log || pending || error ? el.scrollHeight : 0;
  }, [turns, log, pending, error, focus.code, active?.id]);
  const canAsk = ready && !!out;
  async function ask(text: string) {
    const question = text.trim();
    if (!canAsk || locked || !question) return;
    fail('');
    toggleLog(false);
    show(false);
    send(question);
    p.wait('正在解析并核对工作流');
    try {
      const r = await request<Document & { turn: Turn }>(runId + '/dialogue', {
        revision,
        base: active.id,
        previous: prev?.a.node,
        focus: focus.code,
        mode,
        question,
      });
      recall('');
      p.receive(r, r.turn);
      compose('');
    } catch (e) {
      fail(e instanceof Error ? e.message : '请求失败，请重试');
    } finally {
      send('');
      p.wait('');
    }
  }
  const min = g.nodes.find((n) => n.kind === 'diagnosis' && n.parent === active?.id)?.params as
    | { min: number }
    | undefined;
  const filters = active ? conditions(g, active) : [];
  const suggestions = canAsk ? ideas(pack.rows, focus, active.params, out, min?.min, filters.length > 0) : [];
  const cell = getCell(out, focus.code),
    prior = other && outputs[other.id],
    ref = getCell(prior, focus.code);
  const showPair = !!(prev && other && prior);
  const delta = members(ref, cell);

  const metric = active?.params.metric ?? 'shareChange';
  const model = { ...view, units: true, solid, network: false, period: undefined, color: metric };
  const { colors, cuts } = scale(pack.rows, model);
  const labels =
    metric === 'shareChange'
      ? ['负增长', '0', '(0,1]', '(1,2]', '(2,4]', '>4']
      : cuts.map((c) => '≤ ' + Number(c.toFixed(2))).concat('> ' + Number(cuts[3].toFixed(2)));
  const visible = new Set(out?.cells?.flatMap((c) => c.codes) ?? []);
  const common = prior?.cells?.flatMap((c) => c.codes).filter((k) => visible.has(k)) ?? [];
  const eligibleFocus = pack.rows.find((r) => r.code === common[0]);
  const eligible = !!cell && !!ref && other?.params.metric === metric;
  const diff = eligible ? cell.value - ref.value : 0;
  const name = active ? tag(active, g) : '—';
  function chooseTurn(t: Turn) {
    recall(t.id);
    p.select(t.b.node);
    p.setFocus(t.focus);
    toggleLog(false);
    area.current?.focus();
  }

  return (
    <div className="cp">
      <main className="cp-stage">
        <div className="cp-bar">
          <MapPin />
          <select
            disabled={locked}
            aria-label="研究单元"
            value={focus.code}
            onChange={(e) => p.setFocus(e.target.value)}
          >
            {pack.rows.map((r) => (
              <option key={r.code} value={r.code}>
                {[r.county, r.name].filter(Boolean).join(' · ')}
              </option>
            ))}
          </select>
          <button onClick={() => mode3d(!solid)}>
            <Box />
            {solid ? '切到 2D' : '切到 3D'}
          </button>
          <button
            disabled={locked || !ready || !out?.count}
            onClick={() => p.apply(active)}
            title="在场景工作台查看此分支"
          >
            <Grid2X2 />
            用于工作台
          </button>
          <button disabled={locked} onClick={p.canvas}>
            <Network />
            查看工作流
            <ArrowUpRight />
          </button>
        </div>
        <section className="cp-map">
          <StudioMap
            pack={pack}
            maps={maps}
            dark={dark}
            view={model}
            focus={focus}
            selected={out ? (visible.size ? visible : new Set([''])) : new Set()}
            group={new Set(cell?.codes)}
            onPick={(r) => {
              if (!locked) p.setFocus(r.code);
            }}
            onBrush={(ids) => {
              if (!locked && ids[0]) p.setFocus(ids[0]);
            }}
          />
          <div className="cp-key">
            <strong>{fields[metric][0]}</strong>
            <small>{fields[metric][1]}</small>
            {colors.map((color, i) => (
              <span key={color}>
                <i style={{ background: color }} />
                {labels[i]}
              </span>
            ))}
            {solid && <small>高度 · {fields[model.height][0]}</small>}
          </div>
          <span className="wf-credit">© OpenStreetMap · DataV.GeoAtlas</span>
          <div className="cp-pin">
            <i />
            {focus.name}
            <strong>{signed(focus[metric], metric)}</strong>
            {fields[metric][1]}
            <em />
            {cell ? '白线标出同组 ' + cell.codes.length + ' 个单元' : out ? '当前分支未入样' : '待运行'}
          </div>
        </section>
        <section className="cp-results">
          <header>
            <Compass />
            <strong>{focus.name} · 分组结果</strong>
            {showPair ? (
              <button disabled={locked} onClick={() => p.compare(other.id, active.id)}>
                双屏对比 {tag(other, g)} / {name}
                <ArrowUpRight />
              </button>
            ) : (
              <small>点选矩阵格子可跟踪组内单元</small>
            )}
          </header>
          {canAsk ? (
            <div className="cp-stats">
              {(showPair ? [other, active] : [active]).map((b) => {
                const c = getCell(outputs[b.id], focus.code);
                return (
                  <div key={b.id} className={'cp-side ' + (b !== active ? 'before' : '')}>
                    <div>
                      <strong>
                        <i>{tag(b, g)}</i>
                        {params(b)}
                      </strong>
                      <b>
                        {c ? signed(c.value, b.params.metric) : '未入样'}{' '}
                        <small>{c && fields[b.params.metric][1]}</small>
                      </b>
                      <small>
                        {fields[b.params.metric][0]} · n={c?.codes.length || 0}
                      </small>
                    </div>
                    <Heat out={outputs[b.id]} cell={c} pick={p.setFocus} />
                  </div>
                );
              })}
              <div className="cp-diff">
                {showPair ? (
                  <>
                    <small>
                      组统计值差 · {name} − {tag(other, g)}
                    </small>
                    <b>
                      {eligible
                        ? (diff > 0 ? '+' : '') + diff.toFixed(2)
                        : !cell || !ref
                          ? '未同时入样'
                          : '指标不同'}{' '}
                      <small>{eligible && fields[metric][1]}</small>
                    </b>
                    <small>
                      {eligible
                        ? '新增 ' + delta.right.length + ' · 移出 ' + delta.left.length + ' 个成员'
                        : '不计算差值'}
                    </small>
                  </>
                ) : (
                  <>
                    <small>非空分组</small>
                    <b>
                      {out.cells?.length} <small>格</small>
                    </b>
                    <small>{out.count} 个入样单元</small>
                  </>
                )}
              </div>
              {!showPair && (
                <div className="cp-diff">
                  <small>小样本诊断</small>
                  <b>
                    {min ? out.cells?.filter((c) => c.codes.length < min.min).length : '—'} <small>格</small>
                  </b>
                  <small>{min ? '阈值 n < ' + min.min : '尚未添加诊断'}</small>
                </div>
              )}
            </div>
          ) : (
            <p>完成画布计算后可查看结果和研究建议。</p>
          )}
          {showPair && (!cell || !ref) && eligibleFocus && (
            <button className="cp-common" disabled={locked} onClick={() => p.setFocus(eligibleFocus.code)}>
              <Users />
              两侧共有 {common.length} 个样本 · 改跟踪 {eligibleFocus.name}
              <ChevronRight />
            </button>
          )}
          <div className="cp-scope">
            <Users />
            {name} · {filters.join(' 且 ') || '全部单元'}
            {active && '　' + fields[active.params.row][0] + ' × ' + fields[active.params.col][0]}
            {out && (
              <button title="追溯分支结果" onClick={() => p.inspect(out.id)}>
                #{out.id.slice(0, 8)}
                <ChevronRight />
              </button>
            )}
          </div>
        </section>
      </main>
      <aside className="cp-assistant">
        <header>
          <span className="cp-gem">
            <Sparkles />
          </span>
          <h2>AI 研究助手</h2>
          <button aria-pressed={log} title="本次数据的追问记录" onClick={() => toggleLog(!log)}>
            {log ? <X /> : <History />}
            {log ? '返回' : '记录 ' + turns.length}
          </button>
        </header>
        <div ref={history} className="cp-conversation rs-scroll">
          {log ? (
            <>
              {!turns.length && <p>本次数据还没有追问记录。</p>}
              {turns
                .slice()
                .reverse()
                .map((t) => (
                  <Response
                    key={t.id}
                    turn={t}
                    active={matches(t)}
                    inspect={p.inspect}
                    revisit={() => chooseTurn(t)}
                    compare={() => {
                      chooseTurn(t);
                      p.compare(t.a.node, t.b.node);
                    }}
                  />
                ))}
            </>
          ) : (
            <>
              {!canAsk ? (
                <div className="cp-start">
                  <Network />
                  <h2>{active ? '先同步工作流' : '需要一条透视分支'}</h2>
                  <p>
                    {active
                      ? '保存画布并完成待计算的节点后，即可从当前结果继续实验。'
                      : '请在画布中选择数据源，添加交叉透视。'}
                  </p>
                  <button className="wf-primary" disabled={locked} onClick={active ? p.prepare : p.canvas}>
                    {active ? '运行并同步' : '打开画布'}
                  </button>
                </div>
              ) : (
                <>
                  {!latest ? (
                    <div className="cp-intro">
                      <small>
                        <Lightbulb /> 从分支 {name} 的数据出发
                      </small>
                      <h2>
                        {cell && min && cell.codes.length < min.min
                          ? focus.name + '的分组结论稳健吗？'
                          : focus.name + '的同组样本有什么特点？'}
                      </h2>
                      <p>
                        {cell
                          ? '当前格有 ' +
                            cell.codes.length +
                            ' 个样本，' +
                            fields[metric][0] +
                            (active.params.stat === 'mean' ? '均值' : '中位数') +
                            '为 ' +
                            signed(cell.value, metric) +
                            ' ' +
                            fields[metric][1] +
                            '。' +
                            (min && cell.codes.length < min.min
                              ? '样本量偏小，建议先检验分组敏感性。'
                              : '可以改变一个条件，观察结论会不会变化。')
                          : '这一单元未入样，建议先检查筛选条件。'}
                      </p>
                    </div>
                  ) : (
                    <Response
                      turn={latest}
                      active={matches(latest)}
                      inspect={p.inspect}
                      revisit={() => chooseTurn(latest)}
                      compare={() => {
                        chooseTurn(latest);
                        p.compare(latest.a.node, latest.b.node);
                      }}
                    />
                  )}
                  <div className="cp-ideas">
                    <div>
                      <Lightbulb />
                      推荐研究问题{' '}
                      {latest && (
                        <button onClick={() => show(!more)}>
                          {more ? '收起' : '全部 ' + suggestions.length}
                        </button>
                      )}
                    </div>
                    {suggestions.slice(0, latest && !more ? 2 : 4).map((s) => {
                      const Icon = icons[s.kind];
                      return (
                        <button
                          key={s.kind}
                          disabled={locked}
                          onClick={() => void ask(s.question)}
                          title={s.question}
                        >
                          <i className={s.kind}>
                            <Icon />
                          </i>
                          <span>
                            {s.title}
                            <small>{s.why}</small>
                          </span>
                          <ArrowUpRight />
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
              {pending && (
                <div className="cp-pending">
                  <LoaderCircle />
                  正在核对分支与计算结果…
                </div>
              )}
              {error && (
                <p className="cp-error" role="alert">
                  {error}
                </p>
              )}
            </>
          )}
        </div>
        <div className="cp-composer">
          <div className="cp-context">
            <GitBranch />
            基于
            <select
              aria-label="追问基准分支"
              disabled={locked}
              value={active?.id || ''}
              onChange={(e) => {
                p.select(e.target.value);
                toggleLog(false);
                fail('');
              }}
            >
              {ps.map((b) => (
                <option key={b.id} value={b.id}>
                  {tag(b, g)} · {params(b)} · {outputs[b.id]?.count ?? '—'} 个单元
                </option>
              ))}
            </select>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void ask(input);
            }}
          >
            <textarea
              aria-label="研究问题"
              ref={area}
              placeholder="例如，排除路网密度低于 1 的街镇，再用中位数算一次…"
              rows={2}
              maxLength={500}
              value={input}
              disabled={locked}
              onChange={(e) => compose(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void ask(input);
                }
              }}
            />
            <footer>
              <select
                aria-label="解析方式"
                disabled={locked}
                value={mode}
                onChange={(e) => switchMode(e.target.value as typeof mode)}
              >
                <option value="local">{semantic ? '本地 · BGE + 规则' : '本地规则'}</option>
                <option value="auto">自动 · 含云端</option>
                <option value="model">仅云端模型</option>
              </select>
              <button
                disabled={!canAsk || locked || !input.trim()}
                className="wf-primary"
                title="发送并执行"
                aria-label="发送并执行"
              >
                {pending ? <LoaderCircle /> : <ArrowUp />}
              </button>
            </footer>
          </form>
          <small>
            <ClipboardCheck />
            {mode === 'local' ? '本机解析 · 改参自动分支，保留原结果' : '云端解析会发送问题和透视参数'}
          </small>
        </div>
      </aside>
    </div>
  );
}
