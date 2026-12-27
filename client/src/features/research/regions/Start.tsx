import { getJson } from '../studyData';
import { api as sceneApi, url as sceneUrl, type Entry } from '../scenes/model';
import { Brand } from '../Brand';
import { useMember } from '../identity';
import { AccountButton } from '../Account';
import { useState, useEffect, useRef } from 'react';
import { ArrowRight, Moon, Sun, Search, Upload } from 'lucide-react';
import { useWorkbenchAppearance } from '../../../layouts/WorkbenchTheme';
import { Library } from '../Library';
import { Measure } from './Measure';
import { openPlanner } from '../guide/guideData';

import { Modal } from './Setup';
import { roles, api, runUrl, type Tool } from './data';
import { Setup } from './Setup';
import './region.css';
import './launch.css';
type Run = {
  public?: boolean;
  n: number;
  root?: string;
  id: string;
  title: string;
  mode: 'compute' | 'join' | 'region' | 'spatial';
  created_at: string;
};
const tasks = { region: '区域统计', compute: '城市形态', join: '指标挂接', spatial: '空间测度' };
const shortcuts = [
  ['区域统计', '点位落面 · 事件计数', '区域统计 点 设施 POI 分布 311 按区汇总 人口'],
  [
    '空间测度',
    '自选指标 · 三期形态 · 模拟体验',
    '测度 路网 道路 河网 线网 密度 距离 土地 覆被 栅格 变化 形态 tif',
  ],
  ['关联与透视', '表格挂接 · 指标交叉', '属性 关联 表格 合并 挂接 CSV 透视 表'],
  ['集聚与检验', '冷热区 · 空间自相关', '集聚 检验 热点 冷点 空间自相关 Moran LISA 坑洞'],
];
function Diagram({ i }: { i: number }) {
  return (
    <svg
      width="23"
      height="23"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.15"
      strokeLinejoin="round"
      aria-hidden
    >
      {
        [
          <g key="points">
            <path d="M2.5 6 10 2.5 20 5 22 15 16 21.5 5 19Z M10 2.5 12 12 5 19M12 12 22 15" />
            <g fill="currentColor" stroke="none">
              <circle cx="7" cy="9" r="1.4" />
              <circle cx="16" cy="8" r="1.4" />
              <circle cx="14" cy="17" r="1.4" />
            </g>
          </g>,
          <g key="length">
            <path opacity=".65" d="M3.5 3.5h17v17h-17zM9 3.5v17m6-17v17M3.5 9h17M3.5 15h17" />
            <path strokeWidth="1.7" d="M1 19 8 12 14 13 23 4" />
          </g>,
          <g key="pivot">
            <path d="M7 7h14v14H7zM7 14h14m-7-7v14M2 7h2v14H2M7 2v2h14V2" />
            <path fill="currentColor" fillOpacity=".35" d="M7 14h7v7H7z" />
          </g>,
          <g key="neighbors">
            <path d="M8 4l4-2 4 2v5l4 2v5l-4 2-4-2-4 2-4-2v-5l4-2zM8 9l4 2 4-2m-4 2v5" />
            <path fill="currentColor" fillOpacity=".35" d="M8 18v-4l4-2 4 2v4l-4 3z" />
          </g>,
        ][i]
      }
    </svg>
  );
}
export function Start() {
  const member = useMember();
  const [published, publish] = useState<Run[]>([]);
  const [question, type] = useState('');
  const [drag, hover] = useState(false);
  function launch(i: number) {
    fail('');
    [() => start('blank'), () => start('measure'), () => open('join'), () => study('select')][i]();
  }
  function route() {
    openPlanner(question);
  }

  const { dark, changeMode } = useWorkbenchAppearance();
  const [library, open] = useState<'join' | 'compute'>();
  const [setup, start] = useState<'blank' | 'measure' | Tool | undefined>(() =>
    new URLSearchParams(location.search).has('new') ? 'blank' : undefined,
  );
  const [scenes, setScenes] = useState<Entry[]>([]);
  const [runs, setRuns] = useState<Run[]>([]),
    [tools, save] = useState<Tool[]>([]),
    [error, fail] = useState('');
  useEffect(() => {
    getJson<Run[]>('/api/research/cases')
      .then(publish)
      .catch((e) => fail(e.message));
    getJson<Entry[]>(sceneApi)
      .then((items) => setScenes(items.filter((e) => e.mine)))
      .catch((e) => fail(e.message));
    Promise.all([api<Run[]>(), api<Tool[]>('/tools')])
      .then(([data, list]) => {
        setRuns(data);
        save(list);
      })
      .catch((e) => fail(e.message));
  }, []);
  const [files, setFiles] = useState<File[]>(),
    [sources, setSources] = useState<Record<string, File>>({});
  const [stats, study] = useState(''),
    [archive, show] = useState(false),
    [busy, wait] = useState(false);
  const upload = useRef<HTMLInputElement>(null);
  const recent = runs.filter((r, i) => runs.findIndex((a) => a.title === r.title) === i);
  const formal = recent.filter((r) => r.n > 6);
  const small = recent.filter((r) => r.n <= 6);
  const last = formal[0] || recent[0];
  async function chicago(inspect = false) {
    try {
      wait(true);
      fail('');
      const data = await api<{ runId: string }>('/chicago', {});
      if (inspect) location.assign(runUrl(data.runId) + '&moran');
      else {
        const p = await api<{ versions: { id: string; example?: string }[] }>('/projects/' + data.runId);
        const known = p.versions.find((v) => v.example === 'street-bh');
        if (known) {
          location.assign(runUrl(known.id) + '&data&lisa');
          return;
        }
        const a = 'Pothole in Street Complaint',
          b = 'Alley Pothole Complaint';
        const counted = await api<{ runId: string; fields: { key: string }[] }>('/projects/' + data.runId, {
          kind: 'categories',
          categories: [a, b],
          labels: { [a]: '街道坑洞投诉', [b]: '巷道坑洞投诉' },
        });
        const study = await fetch('/api/research/moran-study/' + counted.runId, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            field: counted.fields.at(-2)?.key,
            contiguity: 'queen',
            permutations: 9999,
            seed: 42,
          }),
        });
        const row = await study.json();
        if (!study.ok) throw Error(row.error);
        const saved = await api<{ runId: string }>('/projects/' + counted.runId, {
          kind: 'lisa',
          study: row.id,
          alpha: 0.05,
          correction: 'bh',
        });
        location.assign(runUrl(saved.runId) + '&data&lisa');
      }
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  function close() {
    start(undefined);
    setFiles(undefined);
    setSources({});
  }
  async function drop(list: FileList | null) {
    if (!list?.length) return;
    fail('');
    try {
      const all = Array.from(list),
        bound: Record<string, File> = {};
      const grids = all.filter((f) => /\.tiff?$/i.test(f.name));
      if (grids.length === 3) {
        if (all.some((f) => !/\.(?:tiff?|geojson|json)$/i.test(f.name)))
          throw Error('三期形态测度需要边界、道路和三张 GeoTIFF。请单独处理表格。');
        setFiles(all);
        open('compute');
        return;
      }
      if (grids.length > 3) throw Error('空间测度最多使用两期，形态测度需要三期。请先挑选对应的影像。');
      for (const f of all.sort((a, b) => a.name.localeCompare(b.name))) {
        const tiff = /\.tiff?$/i.test(f.name);
        const head = tiff ? '' : await f.slice(0, 8000).text();
        const key = tiff
          ? bound.firstGrid
            ? 'lastGrid'
            : 'firstGrid'
          : /LineString"/.test(head)
            ? 'lines'
            : /Polygon"/.test(head)
              ? 'areas'
              : /Point"/.test(head)
                ? 'targets'
                : 'table';
        if (key === 'table' && !/\.csv$/i.test(f.name))
          throw Error('无法判断几何类型，请在对应任务中指定文件');
        if (key === 'table' && /经度|longitude|\blon\b|\blng\b|\bx\b/i.test(head.split('\n')[0])) {
          if (bound.targets) throw Error('存在多份点位文件，请先选择一个点位数据源');
          bound.targets = f;
          continue;
        }
        if (bound[key]) throw Error('同类文件过多，请在相应研究任务中分别指定');
        bound[key] = f;
      }
      if (bound.table && !bound.targets && !bound.lines && !bound.firstGrid) {
        setFiles(all);
        open('join');
        return;
      }
      if (bound.lines || bound.firstGrid) {
        if (bound.table) throw Error('线网或分类栅格测度无需 CSV，请移除后再试');
        if (bound.targets && /\.csv$/i.test(bound.targets.name))
          throw Error('最近距离的目标需要 GeoJSON，请先转换点位表');
        setSources(bound);
        start('measure');
      } else {
        setFiles(all);
        start('blank');
      }
    } catch (e) {
      fail((e as Error).message);
    }
  }

  return (
    <div className={'research rg-start' + (dark ? ' dark' : '')}>
      <header className="rs-header">
        <Brand />
        <nav>
          <button className="active">开始</button>
          <button onClick={() => openPlanner()}>研究规划</button>
          <button onClick={() => (last ? location.assign(runUrl(last.id)) : start('blank'))}>
            场景工作台
          </button>
          <button onClick={() => location.assign('?studio&scenes')}>场景应用</button>
        </nav>
        <div className="rs-head-end">
          {member.admin && <button onClick={() => location.assign('?studio&admin')}>管理后台</button>}
          <AccountButton />
          <details className="guide-home-more">
            <summary>更多</summary>
            <div>
              {member.canSetup && <a href="?studio&admin">设置管理员 ↗</a>}
              <a href="?legacy">经典工作台 ↗</a>
            </div>
          </details>
          <button title="切换深浅主题" onClick={() => changeMode(dark ? 'light' : 'dark')}>
            {dark ? <Sun /> : <Moon />}
          </button>
        </div>
      </header>
      <main className="rg-home">
        <form
          className={'launch' + (drag ? ' drop-active' : '')}
          onSubmit={(e) => {
            e.preventDefault();
            route();
          }}
          onDragOver={(e) => {
            e.preventDefault();
            hover(true);
          }}
          onDragLeave={() => hover(false)}
          onDrop={(e) => {
            e.preventDefault();
            hover(false);
            void drop(e.dataTransfer.files);
          }}
        >
          <h1>新建研究</h1>
          <div className="search-task">
            <Search size={18} />
            <input
              aria-label="研究问题"
              maxLength={500}
              value={question}
              onChange={(e) => {
                type(e.target.value);
              }}
              placeholder="输入研究问题，规划数据与分析步骤"
            />
            <button type="submit">
              规划研究 <ArrowRight size={15} />
            </button>
          </div>
          <button
            type="button"
            className="launch-drop"
            onClick={() => upload.current?.click()}
            title="支持 GeoJSON、CSV 和 GeoTIFF，可拖放多个文件"
          >
            <Upload size={17} />
            {drag ? '松开以导入' : '导入或拖入数据'}
          </button>
          <input
            hidden
            ref={upload}
            type="file"
            multiple
            accept=".csv,.geojson,.json,.tif,.tiff"
            onChange={(e) => {
              void drop(e.currentTarget.files);
              e.currentTarget.value = '';
            }}
          />
        </form>
        <div className="atlas-tasks">
          {shortcuts.map(([name, desc], i) => (
            <button key={name} onClick={() => launch(i)}>
              <Diagram i={i} />
              <div>
                <b>{name}</b>
                <span>{desc}</span>
              </div>
            </button>
          ))}
        </div>
        {error && <p role="alert">{error}</p>}
        <div className="home-panels">
          <section>
            <h2>公共案例</h2>
            <div className="atlas-pair">
              <button disabled={busy} onClick={() => void chicago()}>
                <div className="plate-heading">
                  <span>FIG. 01</span>
                  <span>CHICAGO · 41°54′N</span>
                </div>
                <div className="plate">
                  <img
                    src={'/atlas/chicago20' + (dark ? '-night' : '') + '.webp'}
                    alt="芝加哥街道坑洞投诉显著高高集聚区"
                  />
                </div>
                <article>
                  <small>2024.01 / Moran · LISA</small>
                  <b>
                    芝加哥 · 街道坑洞投诉 <ArrowRight size={17} />
                  </b>
                  <p>2024.01 · 77 个社区 · 6,453 条街道坑洞投诉</p>
                  <footer>
                    {busy ? '正在载入研究…' : '芝加哥市 311 · Natural Earth · US Census Bureau'}
                  </footer>
                </article>
              </button>
              <button onClick={() => location.assign('?studio&example')}>
                <div className="plate-heading">
                  <span>FIG. 02</span>
                  <span>WEIFANG · 36°18′N</span>
                </div>
                <div className="plate">
                  <img src={'/atlas/weifang20' + (dark ? '-night' : '') + '.webp'} alt="潍坊建成占比变化" />
                </div>
                <article>
                  <small>2018 — 2023 / 城市形态</small>
                  <b>
                    潍坊 · 建成空间演变 <ArrowRight size={17} />
                  </b>
                  <p>2018—2023 · 122 个街镇 · 三期土地覆被与路网</p>
                  <footer>LandScope · Esri Land Cover · © OpenStreetMap</footer>
                </article>
              </button>
            </div>
            {published.length > 0 && (
              <div className="published-studies">
                <h2>公开研究</h2>
                {published.map((r) => (
                  <a href={runUrl(r.id)} key={r.id}>
                    <span>{r.title}</span>
                    <small>
                      {tasks[r.mode]} · {new Date(r.created_at).toLocaleDateString()}
                    </small>
                    <ArrowRight />
                  </a>
                ))}
              </div>
            )}
          </section>
          <aside>
            <section>
              <h2>
                我的研究<button onClick={() => show(true)}>全部 {runs.length} ↗</button>
              </h2>
              {formal.slice(0, 4).map((r) => (
                <a key={r.id} href={runUrl(r.id)} title={tasks[r.mode]}>
                  <b>
                    <i data-type={r.mode} />
                    {r.title}
                  </b>
                  <small>
                    {r.n?.toLocaleString()} 单元 ·{' '}
                    {new Date(r.created_at).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })}
                  </small>
                </a>
              ))}
              {small.length > 0 && (
                <details className="guide-small">
                  <summary>小规模研究 · {small.length}</summary>
                  {small.map((r) => (
                    <a key={r.id} href={runUrl(r.id)}>
                      {r.title} · {r.n} 单元
                    </a>
                  ))}
                </details>
              )}
              {!recent.length && <p>创建研究后会显示在这里，默认仅自己可见。</p>}
            </section>
            <section>
              <h2>
                我的场景<button onClick={() => location.assign('?studio&scenes&mine')}>管理 ↗</button>
              </h2>
              {scenes.slice(0, 3).map((item) => (
                <a key={item.slug} href={sceneUrl(item.slug)}>
                  <b>{item.title}</b>
                  <small>
                    {item.count} 幅 · {item.public ? '已公开' : '仅自己可见'}
                  </small>
                </a>
              ))}
              {!scenes.length && <p>在工作台保存发现后，可将它们编排成个人场景。</p>}
            </section>
            <section>
              <h2>我的复合工具</h2>
              {tools.map((t) => (
                <button key={t.id} onClick={() => start(t)}>
                  <b>
                    {t.name} <em>v{t.version}</em>
                  </b>
                  <small>
                    {t.definition.inputs.map((k) => roles[k]).join(' + ')} →{' '}
                    {t.definition.mode === 'spatial'
                      ? '空间测度'
                      : t.definition.mode === 'rate'
                        ? '人口标准化'
                        : '落面计数'}
                  </small>
                </button>
              ))}
              {!tools.length && <p>在流程中选择计算步骤，存为可复用的工具。</p>}
            </section>
          </aside>
        </div>
      </main>
      {library && (
        <Library
          initialFiles={files}
          initial={{ mode: library, generic: library === 'join' }}
          close={() => {
            open(undefined);
            close();
          }}
        />
      )}
      {setup &&
        (setup === 'measure' || (typeof setup === 'object' && setup.definition.mode === 'spatial') ? (
          <Measure
            initial={sources}
            tool={typeof setup === 'object' ? setup : undefined}
            close={close}
            allowMorphology={setup === 'measure'}
          />
        ) : (
          <Setup initialFiles={files} tool={typeof setup === 'object' ? setup : undefined} close={close} />
        ))}
      {archive && (
        <Modal title="我的研究 · 全部版本" close={() => show(false)}>
          <main className="atlas-list">
            {runs.map((r) => (
              <a key={r.id} href={runUrl(r.id)}>
                {r.title}
                <small>
                  {r.public ? '已公开' : '仅自己可见'} · {new Date(r.created_at).toLocaleString()}
                </small>
              </a>
            ))}
          </main>
        </Modal>
      )}
      {stats === 'select' ? (
        <Modal title="集聚与检验" close={() => study('')}>
          <main className="atlas-list">
            <p>选择研究，在原始区域上检验一个数值指标。</p>
            <button onClick={() => void chicago(true)} disabled={busy}>
              {busy ? '读取中…' : '芝加哥 · 311 服务请求'}
              <small>Moran / LISA</small>
            </button>
            {recent.slice(0, 8).map((r) => (
              <button key={r.id} onClick={() => location.assign(runUrl(r.id) + '&moran')}>
                {r.title}
                <small>Moran / LISA</small>
              </button>
            ))}
            <p>比较不同筛选条件或统计口径</p>
            {recent.slice(0, 5).map((r) => (
              <a href={runUrl(r.id) + '&compare'} key={r.id}>
                {r.title}
                <small>双屏对比 →</small>
              </a>
            ))}
            {error && <p role="alert">{error}</p>}
          </main>
        </Modal>
      ) : null}
    </div>
  );
}
