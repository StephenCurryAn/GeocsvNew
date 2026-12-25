import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { useWorkbenchAppearance } from '../../../layouts/WorkbenchTheme';
import { api, getStory, url, type Story, type Entry, type Finding } from './model';
import { getJson, study } from '../studyData';
import { lisaColors } from '../regions/lisaColors';
import Player from './Player';
import './scenes.css';
const q = new URLSearchParams(location.search);
const slug = q.get('scene');
export default function Scenes() {
  const { dark, changeMode } = useWorkbenchAppearance();
  const [app, open] = useState<Story>(),
    [entries, list] = useState<Entry[]>([]),
    [error, fail] = useState(''),
    [edit, setEdit] = useState<Story | null>();
  const toggle = (
    <button title="切换深浅主题" onClick={() => changeMode(dark ? 'light' : 'dark')}>
      {dark ? <Sun /> : <Moon />}
    </button>
  );
  useEffect(() => {
    let dead = false;
    if (slug)
      getStory(slug)
        .then((v) => {
          if (!dead) open(v);
        })
        .catch((e) => {
          if (!dead) fail(e.message);
        });
    else
      getJson<Entry[]>(api)
        .then((v) => {
          if (!dead) list(v);
        })
        .catch((e) => {
          if (!dead) fail(e.message);
        });
    return () => {
      dead = true;
    };
  }, []);
  return (
    <div className={'research scene19' + (dark ? ' dark' : '')}>
      {slug ? (
        app ? (
          <Player app={app} dark={dark} toggle={toggle} />
        ) : (
          <div className="sc-empty">
            {error || '正在读取已发布的章节…'} <a href="?studio&scenes">场景应用</a>
          </div>
        )
      ) : (
        <>
          <header className="rs-header">
            <div className="rs-brand">
              <svg viewBox="0 0 32 32">
                <path fill="#06989c" d="M2 10 16 2l14 8-14 8z" />
                <path fill="#267fbd" d="m2 14 14 8 14-8v5l-14 8-14-8z" />
              </svg>
              GeoCSV
            </div>
            <nav>
              <button onClick={() => location.assign('?studio')}>开始</button>
              <button onClick={() => location.assign('?studio&example')}>场景工作台</button>
              <button className="active">场景应用</button>
            </nav>
            <div className="rs-head-end">{toggle}</div>
          </header>
          <main className="sc-library">
            <div>
              <header>
                <div>
                  <h1>场景应用</h1>
                  <span>已发布 · {entries.length} 个专题</span>
                </div>
                <button className="sc-primary" onClick={() => setEdit(null)}>
                  ＋ 新建场景
                </button>
              </header>
              {error && <p role="alert">{error}</p>}
              <section>
                {entries.map((e) => (
                  <Plate
                    item={e}
                    key={e.slug}
                    edit={() =>
                      getStory(e.slug)
                        .then(setEdit)
                        .catch((e) => fail(e.message))
                    }
                  />
                ))}
              </section>
            </div>
          </main>
          {edit !== undefined && <Editor current={edit} close={() => setEdit(undefined)} />}
        </>
      )}
    </div>
  );
}
function Plate({ item: e, edit }: { item: Entry; edit: () => void }) {
  const [note, tell] = useState(''),
    [manual, show] = useState('');
  const link = new URL(url(e.slug), location.href).href;
  async function copy(embed = false) {
    const code = embed
      ? '<iframe title="空间研究" src="' +
        link.replaceAll('&', '&amp;') +
        '&amp;embed" width="100%" height="800" allow="fullscreen"></iframe>'
      : link;
    try {
      await navigator.clipboard.writeText(code);
      tell(embed ? '嵌入代码已复制' : '链接已复制');
      setTimeout(() => tell(''), 2000);
    } catch {
      show(code);
    }
  }
  return (
    <article>
      <a href={url(e.slug)} className="sc-cover">
        {e.builtin ? <img src={'/atlas/' + e.slug + '17.png'} alt={e.title} /> : <Preview entry={e} />}
        <span>{e.region}</span>
        <b>↗</b>
      </a>
      <section>
        <small>
          {e.builtin
            ? e.slug === 'chicago'
              ? '2024.01  /  77 社区 · 89,661 条请求'
              : '2018 — 2025  /  122 街镇 · 9,343 村居'
            : '版本 ' + e.revision + '  /  ' + e.n.toLocaleString() + ' 单元'}
        </small>
        <h2>
          <a href={url(e.slug)}>{e.title}</a>
        </h2>
        <footer>
          <a href={url(e.slug)}>进入导览 {e.count} 章 →</a>
          <span>{note}</span>
          {!e.builtin && <button onClick={edit}>编辑</button>}
          <button onClick={() => copy()}>复制链接</button>
          <button onClick={() => copy(true)}>嵌入</button>
        </footer>
        {manual && <input readOnly onFocus={(e) => e.target.select()} value={manual} />}
      </section>
    </article>
  );
}
function Preview({ entry }: { entry: Entry }) {
  const [src, set] = useState('');
  useEffect(() => {
    let dead = false;
    study(entry.run)
      .then(async ({ pack }) => {
        const { scale } = await import('../pivot');
        const canvas = document.createElement('canvas');
        canvas.width = 1152;
        canvas.height = 490;
        const ctx = canvas.getContext('2d')!;
        const [x, y, X, Y] = pack.bounds ?? [117.83, 35.52, 120.1, 37.44],
          k = Math.min(1080 / ((X - x) * 0.8), 470 / (Y - y));
        const palette = scale(pack.rows, entry.view),
          units = new Map(pack.rows.map((u) => [u.code, u]));
        ctx.lineWidth = 0.7;
        ctx.strokeStyle = '#c4ddef';
        for (const f of pack.features) {
          ctx.beginPath();
          const rings =
            f.geometry.type === 'Polygon' ? f.geometry.coordinates : f.geometry.coordinates.flat();
          for (const ring of rings) {
            ring.forEach(([a, b], i) => {
              const p = 576 + (a - (x + X) / 2) * k * 0.8,
                q = 245 - (b - (y + Y) / 2) * k;
              if (i) ctx.lineTo(p, q);
              else ctx.moveTo(p, q);
            });
            ctx.closePath();
          }
          const u = units.get(f.properties.code);
          if (u) {
            ctx.fillStyle =
              (entry.topic && lisaColors[String(u[entry.topic as keyof typeof u])]) || palette.hex(u);
            ctx.fill('evenodd');
            ctx.stroke();
          }
        }
        if (!dead) set(canvas.toDataURL());
      })
      .catch(() => {});
    return () => {
      dead = true;
    };
  }, [entry]);
  return src ? <img src={src} alt={entry.title} /> : <i>读取研究区…</i>;
}
type Item = { title: string; text: string; finding: string; pdf?: string; page?: number };
function Editor({ current, close }: { current: Story | null; close: () => void }) {
  const [items, set] = useState<Item[]>(
    current?.chapters.map((c) => ({
      title: c.title,
      text: c.text,
      finding: c.finding!,
      pdf: c.docs?.[0]?.id,
      page: c.docs?.[0]?.page,
    })) ?? [],
  );
  const [findings, list] = useState<Finding[]>([]),
    [title, name] = useState(current?.title ?? ''),
    [region, place] = useState(current?.region ?? ''),
    [error, fail] = useState(''),
    [busy, wait] = useState(false);
  useEffect(() => {
    getJson<Finding[]>(api + '/findings')
      .then(list)
      .catch((e) => fail(e.message));
  }, []);
  function patch(i: number, fields: Partial<Item>) {
    set(items.map((c, j) => (i === j ? { ...c, ...fields } : c)));
  }
  function move(i: number, d: number) {
    const next = [...items];
    next.splice(i + d, 0, ...next.splice(i, 1));
    set(next);
  }
  async function publish() {
    wait(true);
    try {
      const result = await getJson<{ slug: string }>(api, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          region,
          chapters: items,
          slug: current?.slug,
          revision: current?.revision,
        }),
      });
      location.assign(url(result.slug));
    } catch (e) {
      fail(String(e));
      wait(false);
    }
  }
  return (
    <div className="sc-shade">
      <div className="sc-editor" role="dialog" aria-label="场景编辑">
        <header>
          <h2>{current ? '编辑场景' : '新建场景'}</h2>
          <button onClick={close}>关闭</button>
        </header>
        <div className="sc-fields">
          <label>
            专题标题
            <input
              value={title}
              onChange={(e) => name(e.target.value)}
              maxLength={88}
              placeholder="为研究命名"
            />
          </label>
          <label>
            研究区域
            <input
              value={region}
              onChange={(e) => place(e.target.value)}
              maxLength={42}
              placeholder="城市或研究范围"
            />
          </label>
        </div>
        <main>
          <aside>
            <h3>已保存的发现</h3>
            {!findings.length && <p>从工作台地图或双屏对比中保存发现后，即可添加章节。</p>}
            {findings.map((f) => (
              <label key={f.id}>
                <input
                  type="checkbox"
                  checked={items.some((c) => c.finding === f.id)}
                  onChange={(e) =>
                    set(
                      e.target.checked
                        ? [...items, { title: f.unit + ' · ' + f.plan.k + ' 档', text: '', finding: f.id }]
                        : items.filter((c) => c.finding !== f.id),
                    )
                  }
                />
                <div>
                  {f.title}
                  <small>
                    {f.unit} · n={f.n.toLocaleString()} · {new Date(f.date).toLocaleString()}
                  </small>
                </div>
              </label>
            ))}
          </aside>
          <section>
            <h3>章节顺序 {items.length} / 24</h3>
            {!items.length && <p>勾选左侧发现，保存时的地图和统计口径将随章节发布。</p>}
            {items.map((item, i) => {
              const docs = findings.find((f) => f.id === item.finding)?.docs ?? [];
              return (
                <div className="sc-item" key={item.finding}>
                  <div>
                    <b>{i + 1}</b>
                    <input
                      aria-label="章节标题"
                      maxLength={50}
                      value={item.title}
                      onChange={(e) => patch(i, { title: e.target.value })}
                    />
                    <button disabled={!i} onClick={() => move(i, -1)}>
                      上移
                    </button>
                    <button disabled={i === items.length - 1} onClick={() => move(i, 1)}>
                      下移
                    </button>
                  </div>
                  <textarea
                    aria-label="章节结论"
                    value={item.text}
                    maxLength={300}
                    placeholder="写下主要发现和适用范围"
                    onChange={(e) => patch(i, { text: e.target.value })}
                  />
                  {!!docs.length && (
                    <div>
                      <select
                        aria-label="关联原件"
                        value={item.pdf ?? ''}
                        onChange={(e) => patch(i, { pdf: e.target.value, page: 1 })}
                      >
                        <option value="">不附原件</option>
                        {docs.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.title}
                          </option>
                        ))}
                      </select>
                      {item.pdf && (
                        <>
                          第
                          <input
                            type="number"
                            min={1}
                            max={docs.find((d) => d.id === item.pdf)?.count}
                            value={item.page}
                            onChange={(e) => patch(i, { page: +e.target.value })}
                          />
                          页
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </section>
        </main>
        <footer>
          <span role="alert">{error}</span>
          <button
            disabled={
              busy ||
              !items.length ||
              !title.trim() ||
              !region.trim() ||
              items.some((i) => !i.title.trim() || !i.text.trim())
            }
            className="sc-primary"
            onClick={publish}
          >
            {busy ? '正在发布…' : '发布场景'}
          </button>
        </footer>
      </div>
    </div>
  );
}
