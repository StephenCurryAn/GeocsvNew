import { AccountButton } from '../Account';
import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { useWorkbenchAppearance } from '../../../layouts/WorkbenchTheme';
import { api, getStory, url, type Story, type Entry, type Finding } from './model';
import { getJson } from '../studyData';
import { PlateCover } from './PlateCover';
import Player from './Player';
import './scenes.css';
import './plates.css';
const q = new URLSearchParams(location.search);
const slug = q.get('scene');
export default function Scenes() {
  const { dark, changeMode } = useWorkbenchAppearance();
  const [app, open] = useState<Story>(),
    [entries, list] = useState<Entry[]>([]),
    [error, fail] = useState(''),
    [edit, setEdit] = useState<Story | null>();
  const [filter, filterBy] = useState(q.has('mine') ? '我的场景' : '全部');
  const visible = entries.filter((e) => filter === '全部' || (filter === '公共案例' ? e.public : e.mine));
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
            {error || '正在读取场景章节…'} <a href="?studio&scenes">场景应用</a>
          </div>
        )
      ) : (
        <>
          <header className="rs-header">
            <div className="rs-brand">
              <svg viewBox="0 0 40 40" aria-hidden="true" className="atlas-mark">
                <circle cx="20" cy="20" r="14.5" stroke="currentColor" fill="none" strokeWidth="1.35" />
                <path
                  d="M20 0 23.8 16.2 40 20 23.8 23.8 20 40 16.2 23.8 0 20 16.2 16.2Z"
                  fill="var(--panel)"
                  stroke="currentColor"
                  strokeWidth=".9"
                />
                <path
                  fill="currentColor"
                  d="M20 0 23.8 16.2 20 20 16.2 16.2ZM20 20 40 20 23.8 23.8ZM0 20H20L16.2 16.2ZM20 20V40L16.2 23.8Z"
                />
                <path fill="var(--rubric)" d="M20 0V20L16.2 16.2Z" />
              </svg>
              GeoCSV
            </div>
            <nav>
              <button onClick={() => location.assign('?studio')}>开始</button>
              <button onClick={() => location.assign('?studio&example')}>场景工作台</button>
              <button className="active">场景应用</button>
            </nav>
            <div className="rs-head-end">
              <AccountButton />
              {toggle}
            </div>
          </header>
          <main className="sc-library">
            <div>
              <header>
                <div>
                  <h1>专题地图集</h1>
                  <span>
                    {visible.length} 个专题 · {visible.reduce((n, e) => n + e.count, 0)} 幅地图
                  </span>
                </div>
                <button className="sc-primary" onClick={() => setEdit(null)}>
                  ＋ 新建场景
                </button>
              </header>
              {error && <p role="alert">{error}</p>}
              <nav className="ac-filters" aria-label="场景范围">
                {['全部', '公共案例', '我的场景'].map((key) => (
                  <button key={key} aria-pressed={filter === key} onClick={() => filterBy(key)}>
                    {key}
                  </button>
                ))}
              </nav>
              {filter === '我的场景' && !visible.length && (
                <p>还没有个人场景。在工作台保存发现后，可在这里新建仅自己可见的场景。</p>
              )}
              <section>
                {visible.map((e, index) => (
                  <Plate
                    item={e}
                    index={index}
                    key={e.slug}
                    edit={() =>
                      getStory(e.slug)
                        .then(setEdit)
                        .catch((e) => fail(e.message))
                    }
                  />
                ))}
              </section>
              <div className="atlas-imprint">
                底图资料 © OpenStreetMap contributors · Natural Earth · US Census Bureau · DataV.GeoAtlas
              </div>
            </div>
          </main>
          {edit !== undefined && <Editor current={edit} close={() => setEdit(undefined)} />}
        </>
      )}
    </div>
  );
}
function Plate({ item: e, edit, index }: { item: Entry; index: number; edit: () => void }) {
  const [range, setRange] = useState('');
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
      <div className="sc-number">
        <span>ATLAS {String(index + 1).padStart(2, '0')}</span>
        <span>
          {e.public ? '公共案例' : '仅自己可见'} · {e.region}
        </span>
      </div>
      <a
        href={url(e.slug)}
        className="sc-cover"
        onLoadCapture={(e) => {
          if (e.target instanceof HTMLImageElement) setRange(e.target.dataset.extent ?? '');
        }}
      >
        <PlateCover entry={e} />
      </a>
      <div className="atlas-extent">{range}</div>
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
          <a href={url(e.slug)}>导览 · {e.count} 幅 →</a>
          <span>{note}</span>
          {e.mine && <button onClick={edit}>编辑</button>}
          <button onClick={() => copy()}>复制链接</button>
          {e.public && <button onClick={() => copy(true)}>嵌入</button>}
        </footer>
        {manual && <input readOnly onFocus={(e) => e.target.select()} value={manual} />}
      </section>
    </article>
  );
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
          {current?.public && <span>保存后转为私有，需由管理员重新公开。</span>}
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
                    {f.unit} · {f.context?.samples || 'n=' + f.n.toLocaleString()} ·{' '}
                    {new Date(f.date).toLocaleString()}
                    {f.context?.period?.label && (
                      <>
                        <br />
                        {f.context.period.label}
                      </>
                    )}
                  </small>
                </div>
              </label>
            ))}
          </aside>
          <section>
            <h3>章节顺序 {items.length} / 24</h3>
            {!items.length && <p>勾选左侧发现，保存时的地图和统计口径会随章节保存，仅自己可见。</p>}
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
            {busy ? '正在保存…' : '保存场景 · 仅自己可见'}
          </button>
        </footer>
      </div>
    </div>
  );
}
