import { useState, useEffect, useRef } from 'react';
import { ArrowRight, Moon, Sun, Search, Upload } from 'lucide-react';
import { useWorkbenchAppearance } from '../../../layouts/WorkbenchTheme';
import { Library, type Binding } from '../Library';
import { Measure } from './Measure';
import { Guide } from '../guide/Guide';

import { Modal } from './Setup';
import { roles, api, runUrl, type Tool } from './data';
import { Setup } from './Setup';
import './region.css';
import './launch.css';
type Run = {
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
    '线网密度 · 距离 · 覆被变化',
    '测度 路网 道路 河网 线网 密度 距离 土地 覆被 栅格 变化 形态 tif',
  ],
  ['关联与透视', '表格挂接 · 指标交叉', '属性 关联 表格 合并 挂接 CSV 透视 表'],
  ['集聚与检验', '冷热区 · 空间自相关', '集聚 检验 热点 冷点 空间自相关 Moran LISA 坑洞'],
];
function Diagram({ i }: { i: number }) {
  return (
    <svg
      width="63"
      height="52"
      viewBox="0 0 66 54"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.1"
      aria-hidden
    >
      {i === 0 ? (
        <>
          <path d="M4 13L24 5L56 10L61 29L45 49L14 45L4 13ZM24 5L30 26L14 45M30 26L61 29" />
          {[
            [16, 18],
            [21, 28],
            [38, 17],
            [50, 22],
            [32, 34],
            [46, 39],
            [39, 41],
          ].map(([x, y]) => (
            <circle key={x} cx={x} cy={y} r="1.9" fill="currentColor" />
          ))}
        </>
      ) : i === 1 ? (
        <>
          <path opacity=".45" d="M9 6H58V48H9ZM9 20H58M9 34H58M21 6V48M33 6V48M45 6V48" />
          <path strokeWidth="2" d="M2 40L21 33L32 15L47 21L64 8M47 21L42 35L55 51" />
          <path fill="currentColor" opacity=".18" d="M9 34H21V48H9ZM21 20H33V34H21ZM33 6H45V20H33Z" />
        </>
      ) : i === 2 ? (
        <>
          {Array.from({ length: 12 }, (_, i) => (
            <rect
              key={i}
              x={6 + (i % 4) * 14}
              y={9 + Math.floor(i / 4) * 13}
              width="11"
              height="10"
              fill="currentColor"
              stroke="none"
              opacity={[0.3, 0.14, 0.23, 0.55, 0.12, 0.4, 0.8, 0.16, 0.4, 0.7, 0.24, 0.22][i]}
            />
          ))}
        </>
      ) : (
        <>
          <path d="M31 3L50 9L62 29L46 45L21 50L4 31L11 11ZM11 11L23 19L19 32L4 31M31 3L33 15L45 23L50 9M45 23L42 36L62 29M42 36L46 45M21 50L31 38" />
          <path fill="currentColor" fillOpacity=".55" d="M23 19L33 15L45 23L42 36L31 38L19 32Z" />
          <path fill="currentColor" fillOpacity=".22" d="M42 36L62 29L46 45Z" />
        </>
      )}
    </svg>
  );
}
export function Start() {
  const [question, type] = useState('');
  const [drag, hover] = useState(false);
  const [guide, showGuide] = useState(false);
  function launch(i: number) {
    fail('');
    [() => start('blank'), () => start('measure'), () => open('join'), () => study('select')][i]();
  }
  function route() {
    showGuide(true);
  }

  const { dark, changeMode } = useWorkbenchAppearance();
  const [library, open] = useState<'join' | 'compute'>();
  const [setup, start] = useState<'blank' | 'measure' | Tool | undefined>(() =>
    new URLSearchParams(location.search).has('new') ? 'blank' : undefined,
  );
  const [runs, setRuns] = useState<Run[]>([]),
    [tools, save] = useState<Tool[]>([]),
    [error, fail] = useState('');
  useEffect(() => {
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
  const recent = runs.filter(
    (r, i) =>
      !/(模拟|NeoGIS 示例|测试|验收|复验|Session\s*\d+|样例)/i.test(r.title) &&
      runs.findIndex((a) => a.title === r.title) === i,
  );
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
          <button className="active">开始</button>
          <button onClick={() => (last ? location.assign(runUrl(last.id)) : start('blank'))}>
            场景工作台
          </button>
          <button onClick={() => location.assign('?studio&scenes')}>场景应用</button>
        </nav>
        <div className="rs-head-end">
          <details className="guide-home-more">
            <summary>更多</summary>
            <a href="?legacy">经典工作台 ↗</a>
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
            <h2>研究案例</h2>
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
          </section>
          <aside>
            <section>
              <h2>
                最近研究<button onClick={() => show(true)}>近 30 次 ↗</button>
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
              {!recent.length && <p>打开案例或计算后，研究会出现在这里。</p>}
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
      {guide && <Guide question={question} close={() => showGuide(false)} />}
      {library && (
        <Library
          initialFiles={files}
          initial={{ mode: library, generic: library === 'join' } as Binding}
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
            legacy={
              typeof setup === 'object'
                ? undefined
                : () => {
                    close();
                    open('compute');
                  }
            }
          />
        ) : (
          <Setup initialFiles={files} tool={typeof setup === 'object' ? setup : undefined} close={close} />
        ))}
      {archive && (
        <Modal title="运行记录 · 含示例与草稿" close={() => show(false)}>
          <main className="atlas-list">
            {runs.map((r) => (
              <a key={r.id} href={runUrl(r.id)}>
                {r.title}
                <small>{new Date(r.created_at).toLocaleString()}</small>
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
