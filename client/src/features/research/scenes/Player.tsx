import { lazy, Suspense, useState, useRef, useEffect, useMemo, type ReactNode } from 'react';

import type { Map as GLMap } from 'maplibre-gl';
import { StudioMap } from '../StudioMap';
import { scale, signed, type Unit } from '../pivot';
import { chapter, num, type Content, type Plate } from './analysis';
import { review, url, titleLines, type Story } from './model';
import { brief, png } from './export';
import '../flow/workspace.css';
const Reader = lazy(() => import('../flow/Reader'));
const two = (n: number) => String(n).padStart(2, '0');
const q = new URLSearchParams(location.search);
const embed = q.has('embed');
const short = (s: string) =>
  s === s.toUpperCase() ? s.toLowerCase().replace(/\b\w/g, (x) => x.toUpperCase()) : s;
function paneSelection(p: Plate, kind?: string) {
  const brush = p.s.brush;
  const group = brush?.length
    ? new Set(brush)
    : p.topic || kind === 'proof' || kind === 'corr'
      ? undefined
      : new Set(p.group.map((u) => u.code));
  return { group, selected: brush?.length ? group! : p.selected };
}
function Pane({
  p,
  dark,
  maps,
  code,
  choose,
  title,
  kind,
  dual,
}: {
  p: Plate;
  dark: boolean;
  maps: Set<GLMap>;
  code: string;
  choose: (code: string) => void;
  title?: string;
  kind?: string;
  dual: boolean;
}) {
  const sel = useMemo(() => paneSelection(p, kind), [p, kind]);
  const ramp = useMemo(() => scale(p.pack.rows, p.s.view), [p]);
  const fixed = p.s.view.color === 'shareChange' && !p.s.view.grading;
  const focus = p.rows.find((u) => u.code === code) ?? p.focus;
  const camera = useMemo(() => {
    const h = window.innerHeight - 158,
      w = (window.innerWidth - (window.innerWidth > 900 ? 346 : 0)) / (dual ? 2 : 1);
    const factor = Math.min(w / (dual ? 530 : 1120), h / 770);
    return p.s.codes
      ? p.s.camera
      : { ...p.s.camera, zoom: p.s.camera.zoom + Math.log2(Math.max(0.6, factor)) };
  }, [p, dual]);
  return (
    <div className="sc-pane">
      <StudioMap
        presenting
        camera={camera}
        maps={maps}
        dark={dark}
        view={p.s.view}
        topic={p.topic}
        schema={p.schema}
        pack={p.pack}
        focus={focus}
        {...sel}
        onPick={(u: Unit) => choose(u.code)}
        onBrush={() => {}}
      />
      {title && <strong className="sc-side-title">{title}</strong>}
      <div className="sc-key">
        <b>{p.tags}</b>
        {p.topic || fixed || !ramp.cuts.length ? (
          <div className={p.topic ? 'key-category' : 'key-fixed'}>
            {p.legend.map(([color, v], i) => (
              <span key={i}>
                <i style={{ background: color }} />
                {v}
              </span>
            ))}
          </div>
        ) : (
          <div
            className="key-scale"
            style={{ gridTemplateColumns: 'repeat(' + ramp.colors.length + ',1fr)' }}
          >
            {ramp.colors.map((color, j) => (
              <i key={j} style={{ background: color }}>
                {j < ramp.cuts.length && (
                  <em title={String(ramp.cuts[j])}>{Number(ramp.cuts[j].toFixed(2))}</em>
                )}
              </i>
            ))}
          </div>
        )}
        {p.s.view.solid && <small>高度 · {p.field(p.s.view.height)}</small>}
      </div>
    </div>
  );
}
function Figure({ data, choose, code }: { data: Content; choose: (id: string) => void; code: string }) {
  const { points } = data;
  if (!points.length) return null;
  const x = Math.max(...points.map((q) => q.x)),
    y = Math.max(...points.map((q) => q.y));
  return (
    <svg className="sc-plot" viewBox="0 0 274 139" aria-label="街道与巷道坑洞投诉散点图">
      {[0, 1, 2].map((k) => (
        <path key={k} d={'M26 ' + (13 + k * 52) + 'h235'} stroke="var(--border)" />
      ))}
      <g fontSize="10" fill="currentColor">
        <text x={3} y={16}>
          {y}
        </text>
        <text x={10} y={119}>
          0
        </text>
        <text x={243} y={134}>
          {x}
        </text>
      </g>
      {points.map((p) => (
        <circle
          key={p.id}
          cx={26 + (p.x / x) * 235}
          cy={117 - (p.y / y) * 104}
          fill={p.id === code ? '#ee8334' : 'var(--accent)'}
          fillOpacity={p.id === code ? 1 : 0.65}
          r={p.id === code ? 5 : 3}
          onClick={() => choose(p.id)}
        >
          <title>
            {p.name} · {p.x} / {p.y}
          </title>
        </circle>
      ))}
    </svg>
  );
}
export default function Player({ app, dark, toggle }: { app: Story; dark: boolean; toggle: ReactNode }) {
  const [i, select] = useState(
    Math.max(0, Math.min(app.chapters.length - 1, Math.trunc(Number(q.get('chapter')) || 1) - 1)),
  );
  const [current, show] = useState<Content>(),
    [error, fail] = useState(''),
    [doc, read] = useState<number>(),
    [focus, choose] = useState(''),
    [printing, print] = useState(false),
    [method, inspect] = useState(false);
  const stage = useRef<HTMLElement>(null),
    [maps] = useState(() => new Set<GLMap>()),
    [cache] = useState(() => new Map<number, Promise<Content>>());
  const c = app.chapters[i];
  function go(n: number) {
    if (n < 0 || n >= app.chapters.length || printing) return;
    select(n);
    history.replaceState(null, '', url(app.slug, n) + (embed ? '&embed' : ''));
  }
  useEffect(() => {
    let dead = false,
      timer = 0;
    function load(n: number) {
      if (!cache.has(n))
        cache.set(
          n,
          chapter(app.chapters[n]).catch((e) => {
            cache.delete(n);
            throw e;
          }),
        );
      return cache.get(n)!;
    }
    load(i)
      .then((data) => {
        if (dead) return;
        show(data);
        fail('');
        choose(data.a.focus.code);
        read(c.kind === 'proof' ? 0 : undefined);
        inspect(false);
        timer = window.setTimeout(() => {
          if (app.chapters[i + 1]) void load(i + 1).catch(() => {});
        }, 850);
      })
      .catch((e) => {
        if (!dead) fail(String(e));
      });
    return () => {
      dead = true;
      clearTimeout(timer);
    };
  }, [i, app, c, cache]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key === 'ArrowLeft') go(i - 1);
      if (e.key === 'ArrowRight') go(i + 1);
      if (e.key === 'Escape') inspect(false);
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  const a = current?.a,
    b = current?.b,
    unit = a?.pack.rows.find((u) => u.code === focus),
    peerUnit = b?.pack.rows.find((u) => u.code === focus);
  const pdf = doc !== undefined ? current?.c.docs?.[doc] : undefined;
  async function picture() {
    if (!current || !stage.current) return;
    print(true);
    try {
      await png(app, current, maps, stage.current);
    } catch (e) {
      fail(String(e));
    } finally {
      print(false);
    }
  }
  return (
    <div className="sc-player">
      <header>
        <a href="?studio&scenes" target={embed ? '_blank' : undefined} className="sc-return">
          ‹ 场景应用
        </a>
        <b>{app.title}</b>
        <div>
          {toggle}
          <button onClick={() => stage.current?.parentElement?.requestFullscreen?.()}>全屏</button>
          <button disabled={current?.c !== c} onClick={() => current && brief(app, current)}>
            研究简报 ↓
          </button>
          <button disabled={printing || current?.c !== c} onClick={picture}>
            {printing ? '生成中…' : '高清图版 ↓'}
          </button>
        </div>
      </header>
      <main ref={stage}>
        {current && a && (
          <>
            <aside key={current.c.title}>
              <div className="folio">
                <span>PLATE {two(i + 1)}</span>
                <i /> <span>{two(app.chapters.length)}</span>
              </div>
              <small>
                {app.region} ·{' '}
                {app.slug === 'weifang'
                  ? current.c.kind === 'proof'
                    ? '2022 年原件'
                    : current.c.kind === 'form'
                      ? '2018 — 2023'
                      : '2020 年台账'
                  : app.slug === 'chicago'
                    ? '2024.01'
                    : 'v' + app.revision}
              </small>
              <h1>
                {titleLines(app, current.c).map((part, n) => (
                  <span key={n}>{part}</span>
                ))}
              </h1>
              <p>{current.c.text}</p>
              <section className="sc-facts">
                {current.facts.map(([k, v], j) => (
                  <div key={j}>
                    <span>{k}</span>
                    <b>{v}</b>
                  </div>
                ))}
              </section>
              <Figure data={current} code={focus} choose={choose} />
              {current.lines.map((line) => (
                <div className="sc-detail" key={line}>
                  {line}
                </div>
              ))}
              {current.c.docs?.map((d, n) => (
                <button
                  key={d.id}
                  className={'sc-evidence' + (n === doc ? ' on' : '')}
                  onClick={() => read(n === doc ? undefined : n)}
                >
                  {d.source} p.{d.page} ↗
                </button>
              ))}
              <div className="sc-foot">
                {unit && (
                  <div className="sc-pick">
                    <span>{short(unit.name)}</span>
                    <strong>
                      {a.topic?.clusters[focus] ?? signed(unit[a.s.view.color], a.s.view.color, a.schema)}
                      {b &&
                        ' / ' +
                          (b.topic?.clusters[focus] ??
                            (peerUnit ? signed(peerUnit[b.s.view.color], b.s.view.color, b.schema) : '—'))}
                    </strong>
                  </div>
                )}
                <button className="sc-method" onClick={() => inspect(!method)}>
                  方法与血缘 {method ? '−' : '＋'}
                  <span>n = {num(a.rows.length)}</span>
                </button>
                <div className="sc-review">
                  <a
                    className="sc-primary"
                    target="_blank"
                    rel="noreferrer"
                    href={current.c === c ? review(app, i) : undefined}
                  >
                    {!app.builtin && !app.mine ? '查看公开案例 ↗' : '工作台复核 ↗'}
                  </a>
                  {(app.builtin || app.mine) && (b || current.alt) && (
                    <a
                      target="_blank"
                      rel="noreferrer"
                      href={current.c === c ? review(app, i, b ? 'peer' : 'alternative') : undefined}
                    >
                      {b ? '右图' : '四分位'}复核 ↗
                    </a>
                  )}
                </div>
              </div>
            </aside>
            <section className="sc-stage" data-chapter={current.c === c ? i + 1 : 0}>
              {[a, ...(b ? [b] : [])].map((p, k) => (
                <Pane
                  key={(p.pack.bounds ? 'world' : 'wf') + k + (pdf ? 'reader' : '')}
                  p={p}
                  code={focus}
                  dark={dark}
                  maps={maps}
                  choose={choose}
                  kind={current.c.kind}
                  title={current.titles[k]}
                  dual={!!b}
                />
              ))}
              {pdf && (
                <div className="sc-doc">
                  <Suspense fallback={<span>载入文书…</span>}>
                    <Reader
                      key={pdf.id}
                      doc={pdf}
                      url={'/api/research/evidence/' + a.s.run}
                      start={pdf.page}
                      rows={a.pack.rows}
                      locate={(code) => {
                        choose(code);
                        const u = a.rows.find((x) => x.code === code);
                        if (u) maps.forEach((m) => m.flyTo({ center: u.anchor, zoom: 13, duration: 850 }));
                      }}
                      close={() => read(undefined)}
                    />
                  </Suspense>
                </div>
              )}
              {method && (
                <div className="sc-methods">
                  <button onClick={() => inspect(false)}>关闭</button>
                  {[a, b, current.alt].map(
                    (p, j) =>
                      p && (
                        <section key={j}>
                          <h3>{current.titles[j] ?? p.tags}</h3>
                          {p.method.map((m, l) => (
                            <p key={l}>{m}</p>
                          ))}
                        </section>
                      ),
                  )}
                </div>
              )}
            </section>
          </>
        )}
        {current?.c !== c && !error && <div className="sc-loading">正在读取研究版本…</div>}
        {error && (
          <div role="alert" className="sc-loading">
            {error}
            <button onClick={() => (current?.c === c ? fail('') : location.reload())}>
              {current?.c === c ? '关闭' : '重新加载'}
            </button>
          </div>
        )}
      </main>
      <footer>
        <button disabled={!i || printing} onClick={() => go(i - 1)}>
          ←
        </button>
        <nav>
          {app.chapters.map((ch, n) => (
            <button key={n} aria-current={i === n ? 'step' : undefined} onClick={() => go(n)}>
              <span>{two(n + 1)}</span>
              {app.builtin
                ? (app.slug === 'chicago'
                    ? ['请求分布', '街道热点', '热点分异', '社区相关性']
                    : ['建成演变', '样本偏差', '关联密度', '空间集聚', '文书核查'])[n]
                : ch.title}
            </button>
          ))}
        </nav>
        <button disabled={i === app.chapters.length - 1 || printing} onClick={() => go(i + 1)}>
          →
        </button>
      </footer>
    </div>
  );
}
