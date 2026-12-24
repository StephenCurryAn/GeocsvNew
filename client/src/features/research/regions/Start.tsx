import { useState, useEffect, useRef } from 'react';
import { ArrowRight, Moon, Sun } from 'lucide-react';
import { useWorkbenchAppearance } from '../../../layouts/WorkbenchTheme';
import { Library, type Binding } from '../Library';
import { Measure } from './Measure';
import { MoranStudy } from './MoranStudy';
import { Modal } from './Setup';
import { roles, api, runUrl, type Tool } from './data';
import { Setup } from './Setup';
import './region.css';
type Run = { id: string; title: string; mode: 'compute' | 'join' | 'region' | 'spatial'; created_at: string };
const tasks = { region: '区域统计', compute: '城市形态', join: '指标挂接', spatial: '空间测度' };
export function Start() {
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
  const last = recent[0];
  async function chicago(inspect = false) {
    try {
      wait(true);
      fail('');
      const data = await api<{ runId: string }>('/chicago', {});
      if (inspect) study(data.runId);
      else location.assign(runUrl(data.runId));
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
          <svg viewBox="0 0 32 32">
            <path fill="#06989c" d="M2 10 16 2l14 8-14 8z" />
            <path fill="#267fbd" d="m2 14 14 8 14-8v5l-14 8-14-8z" />
          </svg>
          GeoCSV
        </div>
        <nav>
          <button className="active">开始</button>
          <button onClick={() => (last ? location.assign(runUrl(last.id)) : start('blank'))}>
            场景工作台
          </button>
          <button onClick={() => location.assign((last ? runUrl(last.id) : '?studio&example') + '&findings')}>
            场景应用
          </button>
        </nav>
        <div className="rs-head-end">
          <a href="?legacy">经典工作台 ↗</a>
          <button title="切换深浅主题" onClick={() => changeMode(dark ? 'light' : 'dark')}>
            {dark ? <Sun /> : <Moon />}
          </button>
        </div>
      </header>
      <main className="rg-home">
        <div className="home-heading">
          <h1>新建研究</h1>
          <span>选择要解决的问题，或从文件开始</span>
        </div>
        <div className="atlas-tasks">
          {[
            ['区域统计', '各区有多少设施或事件？', '点位 · 区域 · 人口'],
            ['空间测度', '道路有多密，覆被如何变化？', '线网 · 距离 · 分类栅格'],
            ['关联与透视', '不同指标之间有什么联系？', '边界 · CSV · 交叉分组'],
            ['集聚与检验', '空间上是否存在聚集？', 'Moran / LISA · 分支对比'],
          ].map(([name, desc, tag], i) => (
            <button
              key={name}
              onClick={() =>
                [() => start('blank'), () => start('measure'), () => open('join'), () => study('select')][i]()
              }
            >
              <div className="task-number">
                0{i + 1}
                <ArrowRight size={16} />
              </div>
              <b>{name}</b>
              <span>{desc}</span>
              <small>{tag}</small>
            </button>
          ))}
          <button
            className="atlas-drop"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              void drop(e.dataTransfer.files);
            }}
            onClick={() => upload.current?.click()}
          >
            <strong>＋</strong>
            <b>拖入数据</b>
            <span>点位、线网或分类栅格</span>
            <small>GeoJSON · CSV · TIFF</small>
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
        </div>
        {error && <p role="alert">{error}</p>}
        <div className="home-panels">
          <section>
            <h2>研究案例</h2>
            <div className="atlas-pair">
              <button disabled={busy} onClick={() => void chicago()}>
                <div className="plate">
                  <img src="/atlas/chicago.svg" alt="芝加哥各社区请求总量分布" />
                  <span>CHICAGO</span>
                  <small>41°53′ N</small>
                </div>
                <article>
                  <small>2024 年 1 月 / 区域统计</small>
                  <b>
                    芝加哥 · 311 服务请求 <ArrowRight size={17} />
                  </b>
                  <p>77 个社区 · 89,807 条市民上报</p>
                  <footer>{busy ? '正在读取社区和点位…' : '芝加哥市开放数据'}</footer>
                </article>
              </button>
              <button onClick={() => location.assign('?studio&example')}>
                <div className="plate">
                  <img src="/atlas/weifang.svg" alt="潍坊建成占比变化" />
                  <span>WEIFANG</span>
                  <small>36°43′ N</small>
                </div>
                <article>
                  <small>2018 — 2023 / 城市形态</small>
                  <b>
                    潍坊 · 建成空间演变 <ArrowRight size={17} />
                  </b>
                  <p>122 个街镇 · 3 期土地覆被与路网</p>
                  <footer>LandScope / OpenStreetMap</footer>
                </article>
              </button>
            </div>
          </section>
          <aside>
            <section>
              <h2>
                最近研究<button onClick={() => show(true)}>近 30 次 ↗</button>
              </h2>
              {recent.slice(0, 4).map((r) => (
                <a key={r.id} href={runUrl(r.id)}>
                  <b>{r.title}</b>
                  <small>
                    {tasks[r.mode]}{' '}
                    {new Date(r.created_at).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })}
                  </small>
                </a>
              ))}
              {!recent.length && <p>打开案例或计算后，研究会出现在这里。</p>}
            </section>
            <section>
              <h2>我的复合工具</h2>
              {tools.map((t) => (
                <button key={t.id} onClick={() => start(t)}>
                  <b>
                    {t.name} <em>v{t.version}</em>
                  </b>
                  <small>{t.definition.inputs.map((k) => roles[k]).join(' + ')}</small>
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
              <button key={r.id} onClick={() => study(r.id)}>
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
      ) : (
        stats && <MoranStudy runId={stats} close={() => study('')} />
      )}
    </div>
  );
}
