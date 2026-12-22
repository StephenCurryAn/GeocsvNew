import { useEffect, useMemo, useState } from 'react';
import { ConfigProvider, Drawer, Select, message } from 'antd';
import {
  BookOpen,
  Boxes,
  Box,
  ChevronDown,
  ChevronUp,
  Columns2,
  Database,
  Download,
  Eye,
  EyeOff,
  FileStack,
  GitBranch,
  Grid2X2,
  Info,
  Layers,
  Map as MapIcon,
  Moon,
  PanelLeft,
  PanelRight,
  Play,
  RefreshCw,
  Route,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Table2,
  Waypoints,
  X,
  Check,
  Crosshair,
} from 'lucide-react';
import type { Map as GLMap } from 'maplibre-gl';
import { useWorkbenchAppearance } from '../../layouts/WorkbenchTheme';
import {
  axes,
  defaultView,
  fields,
  initial,
  metrics,
  pivot,
  scale,
  signed,
  type Pack,
  type Plan,
  type Unit,
  type View,
} from './pivot';
import { StudioMap } from './StudioMap';
import { Assistant, Field, Matrix, PlanBar, Workflow } from './Panels';
import './studio.css';

type Run = {
  status: 'idle' | 'running' | 'failed' | 'succeeded';
  progress: number;
  rows?: Unit[];
  error?: string;
  runId?: string;
};
const savedKey = 'geocsv.findings.weifang.v1';
type Finding = {
  plan: Plan;
  code: string;
  view: View;
  compare: boolean;
  run: string;
  date: string;
  rows: Unit[];
  active: boolean;
  brush: string[];
  camera?: { center: [number, number]; zoom: number; pitch: number; bearing: number };
};
const methods: Record<keyof typeof fields, string> = {
  base: '2018 年建成像元占三期共同有效像元的比例。',
  edge: '2018 年建成与非建成像元的内部水平及垂直交界长度除以有效面积。',
  road: '选定车行道路的面内长度除以参考面积。OSM 记录截至 2025 年。',
  junction: '至少有 3 个不同邻点的内部道路共节点数除以面积。',
  distance: '从质心或面内代表点到最近国省道的直线距离，保留县外候选道路。',
  shareChange: '2023 年建成占比减去 2018 年占比，保留正负方向。',
};
const descriptions = [
  '街镇参考面 · 122 个单元',
  '土地覆被 · 2018 / 2020 / 2023',
  'OSM 车行路网 · 2025-01-01',
];
const tabs = ['交叉透视', '街镇明细', '分析流程'];
const blank: Run = { status: 'idle', progress: 0 };
function loadSaved(): Finding[] {
  try {
    const ar = JSON.parse(localStorage.getItem(savedKey) || '[]');
    return Array.isArray(ar) ? ar : [];
  } catch {
    return [];
  }
}
async function requestRun(start = false): Promise<Run> {
  const response = await fetch('/api/research/' + (start ? 'run' : 'status'), {
    method: start ? 'POST' : 'GET',
    cache: 'no-store',
  });
  const json = await response.json();
  if (!response.ok) throw Error(json.error || '计算服务暂不可用');
  return json;
}
export default function Studio() {
  const [pack, setPack] = useState<Pack>(),
    [run, status] = useState<Run>(blank),
    [error, setError] = useState('');
  useEffect(() => {
    const ac = new AbortController();
    fetch('/research/units.json', { signal: ac.signal })
      .then((r) => r.json())
      .then(setPack)
      .catch(() => {
        if (!ac.signal.aborted) setError('请运行脚本准备潍坊空间数据包');
      });
    return () => ac.abort();
  }, []);
  useEffect(() => {
    let closed = false,
      timer: number;
    async function poll() {
      try {
        const next = await requestRun();
        if (closed) return;
        status(next);
        if (next.status === 'running') timer = window.setTimeout(poll, 1000);
      } catch {
        if (!closed) status({ status: 'failed', error: '计算服务暂不可用，正在查看归档快照', progress: 0 });
      }
    }
    void poll();
    return () => {
      closed = true;
      clearTimeout(timer);
    };
  }, [run.runId]);
  if (!pack) return <div className="rs-loading">{error || '载入潍坊街镇参考面…'}</div>;
  return (
    <Workspace
      seed={pack}
      run={run}
      start={async () => {
        try {
          status(await requestRun(true));
        } catch (e) {
          status({ status: 'failed', progress: 0, error: String(e) });
        }
      }}
    />
  );
}

function Workspace({ seed, run, start }: { seed: Pack; run: Run; start: () => Promise<void> }) {
  const { dark, changeMode } = useWorkbenchAppearance();
  const [toast, holder] = message.useMessage();
  const [plan, setPlan] = useState(initial),
    [view, setView] = useState(defaultView);
  const [code, track] = useState('370724113'),
    [active, highlight] = useState(false),
    [brush, frame] = useState<string[]>([]);
  const [left, openL] = useState(innerWidth >= 1000),
    [right, openR] = useState(innerWidth >= 800),
    [bottom, openB] = useState(true);
  const [compare, split] = useState(false),
    [tab, setTab] = useState(0),
    [drawer, open] = useState('');
  const [saved, save] = useState(loadSaved),
    [snapshot, restore] = useState<Finding>();
  const [maps] = useState(() => new Set<GLMap>());
  const [search, query] = useState('');
  const [history, remember] = useState<Plan[]>([]);
  const pack = useMemo(() => {
    const next = snapshot?.rows ?? run.rows;
    if (!next) return seed;
    const values = new Map(next.map((u) => [u.code, u]));
    return { ...seed, rows: seed.rows.map((u) => ({ ...u, ...values.get(u.code), anchor: u.anchor })) };
  }, [seed, run.rows, snapshot]);
  const rows = pack.rows,
    focus = rows.find((u) => u.code === code)!;
  const data = useMemo(
    () => ({ 3: pivot(rows, { ...plan, k: 3 }), 4: pivot(rows, { ...plan, k: 4 }) }),
    [rows, plan],
  );
  const current = data[plan.k],
    cell = current.cell(focus);
  const selections = useMemo(() => {
    const unit = rows.find((row) => row.code === code)!;
    const selection = (k: 3 | 4) =>
      new Set(brush.length ? brush : active ? data[k].cell(unit).list.map((u) => u.code) : []);
    return { 3: selection(3), 4: selection(4) };
  }, [brush, active, data, rows, code]);
  const mapScale = scale(rows, view),
    running = run.status === 'running',
    runRef = snapshot?.run || (run.rows && run.runId) || seed.version;
  const draw = (value: Partial<View>) => setView((v) => ({ ...v, ...value }));
  const onPick = (u: Unit) => {
    track(u.code);
    highlight(true);
    frame([]);
  };
  const reset = () => {
    highlight(false);
    frame([]);
  };
  function onBrush(ids: string[]) {
    if (ids.length) {
      frame(ids);
      track(ids[0]);
      highlight(false);
      openR(true);
    } else void toast.info('选区内没有街镇代表点');
  }
  function apply(p: Plan, action?: string, q?: string) {
    if (JSON.stringify(p) !== JSON.stringify(plan)) {
      remember((h) => [plan, ...h].slice(0, 15));
      setPlan(p);
    }
    if (action === 'top') onPick(pivot(rows, p).ranking[0].list[0]);
    if (action === 'track') onPick(q?.includes('柳山镇') ? rows.find((x) => x.code === '370724113')! : focus);
    if (action === 'compare') {
      split(true);
      highlight(true);
      frame([]);
    }
    if (action === 'explain') open('口径与血缘');
  }
  function store() {
    const m = [...maps][0],
      camera = m && {
        center: m.getCenter().toArray(),
        zoom: m.getZoom(),
        pitch: m.getPitch(),
        bearing: m.getBearing(),
      };
    const next = [
      {
        date: new Date().toLocaleString(),
        run: runRef,
        plan,
        view,
        rows,
        code,
        compare,
        brush,
        active,
        camera,
      },
      ...saved,
    ].slice(0, 20);
    try {
      localStorage.setItem(savedKey, JSON.stringify(next));
      save(next);
      void toast.success('已保存至场景应用 · 本机最近 20 条');
    } catch {
      void toast.error('浏览器存储不足，未保存');
    }
  }
  function reopen(f: Finding) {
    setPlan(f.plan);
    track(f.code);
    setView(f.view);
    split(f.compare);
    frame(f.brush);
    highlight(f.active);
    restore(f);
    open('');
    remember([]);
    if (f.camera) window.setTimeout(() => maps.forEach((m) => m.jumpTo(f.camera!)), 420);
  }
  const list = brush.length ? rows.filter((u) => brush.includes(u.code)) : active ? cell.list : rows;
  const showList = () => {
    query('');
    if (!brush.length) highlight(true);
    setTab(1);
    openB(true);
  };
  function exportRows() {
    const lines = [
      ['街镇代码', '县区', '街镇', ...metrics.map((k) => fields[k].join(' / '))],
      ...list
        .filter((u) => (u.name + u.county).includes(search))
        .map((u) => [u.code, u.county, u.name, ...metrics.map((k) => u[k])]),
    ];
    const file = new Blob(['\uFEFF' + lines.map((line) => line.join(',')).join('\r\n')], {
      type: 'text/csv',
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = '潍坊形态-' + runRef.slice(0, 8) + '.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  const home = () => {
    query('');
    setPlan(initial);
    setView(defaultView);
    restore(undefined);
    track('370724113');
    reset();
    split(false);
    open('');
    remember([]);
    openB(true);
    setTab(0);
  };
  const calculate = () => {
    restore(undefined);
    open('');
    void start();
  };
  const planControls = (
    <div className="rs-seg">
      {([3, 4] as const).map((k) => (
        <button key={k} className={plan.k === k ? 'on' : ''} onClick={() => apply({ ...plan, k })}>
          {k === 3 ? '三分位' : '四分位'}
        </button>
      ))}
    </div>
  );
  const info = () => open('口径与血缘');
  const progress = running
    ? '计算中 ' + run.progress + '%'
    : snapshot
      ? '本地发现'
      : run.rows
        ? '实算结果'
        : '指标快照';
  const quickFind = (
    <Select
      size="small"
      aria-label="定位街镇"
      showSearch
      value={code}
      optionFilterProp="label"
      popupMatchSelectWidth={210}
      options={rows.map((u) => ({ label: u.county + ' · ' + u.name, value: u.code }))}
      onChange={(c) => {
        const u = rows.find((t) => t.code === c)!;
        onPick(u);
        maps.values().next().value?.easeTo({ center: u.anchor, zoom: 9.8 });
      }}
    />
  );
  return (
    <ConfigProvider
      theme={{
        token: {
          colorPrimary: '#087eca',
          borderRadius: 5,
          fontSize: 12,
          colorBgContainer: dark ? '#142135' : '#ffffff',
          colorBorder: dark ? '#2b3d54' : '#dbe3ed',
        },
      }}
    >
      <div className={'research' + (dark ? ' dark' : '')}>
        {holder}
        <header className="rs-header">
          <div className="rs-brand">
            <svg viewBox="0 0 32 32">
              <path d="M2 10 16 2l14 8-14 8z" fill="#159fe6" />
              <path d="m2 14 14 8 14-8v5l-14 8-14-8z" fill="#1477d5" />
              <path d="m2 22 14 8 14-8" fill="none" stroke="#1645a5" strokeWidth="2.5" />
            </svg>
            GeoCSV
          </div>
          <nav>
            <button onClick={() => open('开始')}>开始</button>
            <button className="active" onClick={() => open('')}>
              场景工作台
            </button>
            <button onClick={() => open('场景应用')}>场景应用</button>
          </nav>
          <div className="rs-title">
            <MapIcon /> 潍坊市 · 城市形态 <small>2018 — 2023</small>
          </div>
          <div className="rs-head-end">
            <span className="rs-state">
              <i />
              {progress}
            </span>
            <button title="切换深浅主题" onClick={() => changeMode(dark ? 'light' : 'dark')}>
              {dark ? <Sun /> : <Moon />}
            </button>
            <button title="图层与样式" onClick={() => openL(!left)}>
              <PanelLeft />
            </button>
            <button title="研究助手" onClick={() => openR(!right)}>
              <PanelRight />
            </button>
          </div>
        </header>
        <div className="rs-body">
          {left && (
            <aside className="rs-left rs-scroll">
              <div className="rs-row rs-heading">
                <span>
                  <Layers /> 场景图层
                </span>
                <button title="收起图层" onClick={() => openL(false)}>
                  <PanelLeft />
                </button>
              </div>
              <div className="rs-section">
                {(
                  [
                    ['units', '街镇形态', Boxes],
                    ['baseMap', '道路与行政边界', Route],
                    ['labels', '地理注记', MapIcon],
                  ] as const
                ).map(([key, name, Icon]) => (
                  <button
                    className={'rs-layer ' + (key === 'units' ? 'chosen' : '')}
                    key={key}
                    onClick={() => draw({ [key]: !view[key] })}
                  >
                    <Icon />
                    {name}
                    {key === 'units' && <small>122</small>}
                    {view[key] ? <Eye /> : <EyeOff />}
                  </button>
                ))}
              </div>
              <div className="rs-section">
                <h3>
                  <SlidersHorizontal /> 视觉映射
                </h3>
                <label>
                  高度字段
                  <Field
                    label="高度字段"
                    value={view.height}
                    items={axes}
                    onChange={(height) => draw({ height })}
                  />
                </label>
                <div className="rs-row">
                  <span title="高度按全市最大值归一化，仅用于指标比较，不代表实际建筑高度">高度倍率</span>
                  <b>{(view.lift / 100).toFixed(1)} ×</b>
                </div>
                <input
                  aria-label="高度倍率"
                  type="range"
                  min="0"
                  max="200"
                  step="10"
                  value={view.lift}
                  disabled={!view.solid}
                  onChange={(e) => draw({ lift: +e.target.value })}
                />
                <label>
                  颜色字段
                  <Field
                    label="颜色字段"
                    value={view.color}
                    items={metrics}
                    onChange={(color) => draw({ color })}
                  />
                </label>
                <div className="rs-row">
                  <span>色带</span>
                  <button
                    className="rs-text"
                    onClick={() => draw({ palette: view.palette === 'sea' ? 'ember' : 'sea' })}
                  >
                    {view.palette === 'sea' ? '海蓝' : '暖橙'} <RefreshCw />
                  </button>
                </div>
                <div className="rs-palette">
                  {mapScale.colors.map((c) => (
                    <i key={c} style={{ background: c }} />
                  ))}
                </div>
                <div className="rs-ticks">
                  {view.color === 'shareChange'
                    ? ['下降', '0', '+1', '+2', '+4', '>4'].map((s) => <small key={s}>{s}</small>)
                    : mapScale.cuts.map((s, i) => <small key={i}>{s.toFixed(2)}</small>)}
                </div>
                <small>
                  {fields[view.color].join(' · ')}
                  {view.color === 'shareChange' ? '' : ' · 五分位'}
                </small>
              </div>
              <div className="rs-section rs-links">
                <h3>研究资源</h3>
                <button onClick={() => open('数据集库')}>
                  <Database /> 数据集库 <small>03</small>
                </button>
                <button onClick={() => open('形态测度')}>
                  <Boxes /> 指标与模型 <small>06</small>
                </button>
                <button onClick={() => open('知识资料')}>
                  <BookOpen /> 知识资料
                </button>
                <button onClick={info}>
                  <GitBranch /> 口径与血缘
                </button>
              </div>
              <div className="rs-run">
                <button className="rs-primary" disabled={running} onClick={() => open('形态测度')}>
                  <Play />
                  {running ? progress : '运行形态测度'}
                </button>
                {running && <progress max={100} value={run.progress} />}
                {run.error && <small role="alert">{run.error.slice(0, 120)}</small>}
              </div>
            </aside>
          )}
          <main className="rs-center">
            <div className="rs-canvas">
              <div className="rs-mapbar">
                {quickFind}
                <div className="rs-seg">
                  <button className={!view.solid ? 'on' : ''} onClick={() => draw({ solid: false })}>
                    2D
                  </button>
                  <button className={view.solid ? 'on' : ''} onClick={() => draw({ solid: true })}>
                    <Box /> 3D
                  </button>
                  <button
                    className={compare ? 'on' : ''}
                    onClick={() => {
                      split(!compare);
                      if (!compare) {
                        frame([]);
                        highlight(true);
                      }
                    }}
                  >
                    <Columns2 /> 双屏
                  </button>
                </div>
              </div>
              {((compare ? [3, 4] : [plan.k]) as (3 | 4)[]).map((k, i) => (
                <StudioMap
                  key={i}
                  pack={pack}
                  view={view}
                  dark={dark}
                  maps={maps}
                  focus={focus}
                  selected={selections[k]}
                  label={
                    compare
                      ? (k === 3 ? '三分位' : '四分位') +
                        ' · ' +
                        (brush.length
                          ? '框选 ' + brush.length
                          : active
                            ? data[k].cell(focus).list.length
                            : rows.length) +
                        ' 个街镇'
                      : undefined
                  }
                  onPick={onPick}
                  onBrush={onBrush}
                />
              ))}
              <div className="rs-readout">
                <Crosshair />
                <strong>{focus.name}</strong>
                <span>{fields[view.color][0]}</span>
                <b>{signed(focus[view.color], view.color)}</b>
                {fields[view.color][1]}
                {(active || brush.length > 0) && (
                  <button title="恢复全市" onClick={reset}>
                    <X />
                  </button>
                )}
              </div>
              <div className="rs-credit">© OpenStreetMap contributors · DataV.GeoAtlas · 研究参考面</div>
            </div>
            <section className={'rs-dock' + (bottom ? '' : ' closed')}>
              <div className="rs-row rs-tabbar">
                <div>
                  {tabs.map((t, i) => (
                    <button
                      key={t}
                      className={tab === i ? 'active' : ''}
                      onClick={() => {
                        setTab(i);
                        openB(true);
                      }}
                    >
                      {i === 0 ? <Grid2X2 /> : i === 1 ? <Table2 /> : <Waypoints />}
                      {t}
                    </button>
                  ))}
                </div>
                <div>
                  {tab === 0 && planControls}
                  {tab === 1 && (
                    <button onClick={exportRows}>
                      <Download /> CSV
                    </button>
                  )}
                  <button title="口径与血缘" onClick={info}>
                    <Info />
                  </button>
                  <button title="折叠或展开下方工作区" onClick={() => openB(!bottom)}>
                    {bottom ? <ChevronDown /> : <ChevronUp />}
                  </button>
                </div>
              </div>
              {bottom && (
                <div className="rs-scroll rs-bottom">
                  {tab === 0 && (
                    <>
                      <PlanBar plan={plan} set={apply} />
                      <Matrix data={current} plan={plan} selected={cell.id} pick={onPick} />
                    </>
                  )}
                  {tab === 1 && (
                    <>
                      <div className="rs-line">
                        <input
                          placeholder={'搜索 ' + list.length + ' 个街镇'}
                          aria-label="过滤明细"
                          value={search}
                          onChange={(e) => query(e.target.value)}
                        />
                        <button
                          onClick={() => {
                            reset();
                            query('');
                          }}
                        >
                          恢复全市
                        </button>
                      </div>
                      <table>
                        <thead>
                          <tr>
                            <th>县区</th>
                            <th>街镇</th>
                            {metrics.map((m) => (
                              <th key={m}>
                                {fields[m][0]}
                                <br />
                                {fields[m][1]}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {list
                            .filter((u) => (u.name + u.county).includes(search))
                            .map((u) => (
                              <tr key={u.code} onClick={() => onPick(u)}>
                                <td>{u.county}</td>
                                <td>{u.name}</td>
                                {metrics.map((m) => (
                                  <td key={m}>{u[m].toFixed(3)}</td>
                                ))}
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </>
                  )}
                  {tab === 2 && (
                    <>
                      <Workflow
                        running={running}
                        archive={!!run.rows}
                        open={(name) =>
                          name === '保存发现'
                            ? store()
                            : name === '交叉透视'
                              ? setTab(0)
                              : name === '口径检查'
                                ? info()
                                : open(name)
                        }
                      />
                      <div className="rs-line">
                        <GitBranch /> 参数历史 · 上游形态指标保持不变
                      </div>
                      {history.map((p, i) => (
                        <button
                          className="rs-suggest"
                          key={i}
                          onClick={() => {
                            apply(p);
                            setTab(0);
                          }}
                        >
                          {p.k} 分位 · {fields[p.metric][0]} · {p.stat === 'mean' ? '均值' : '中位数'}
                        </button>
                      ))}
                    </>
                  )}
                </div>
              )}
            </section>
          </main>
          {right && (
            <aside className="rs-right">
              <div className="rs-row rs-heading">
                <span>
                  <Sparkles /> 研究助手
                </span>
                <button onClick={() => openR(false)} title="收起助手">
                  <PanelRight />
                </button>
              </div>
              <Assistant
                focus={focus}
                plan={plan}
                data={data}
                selected={active}
                apply={apply}
                save={store}
                info={info}
                clear={reset}
                brush={rows.filter((r) => brush.includes(r.code))}
                showList={showList}
              />
            </aside>
          )}
        </div>
        <Drawer title={drawer} size={435} open={!!drawer} onClose={() => open('')} rootClassName="rs-drawer">
          {drawer === '开始' && (
            <>
              <h3>城市形态与建成空间演变</h3>
              <p>潍坊市 · 122 街镇 · 2018 至 2023 年</p>
              <button onClick={home}>打开默认分析</button>
              <button onClick={() => open('数据集库')}>从内置数据重新计算</button>
              <a href="./">进入原始数据与通用分析工作台 ↗</a>
            </>
          )}
          {drawer === '场景应用' && (
            <>
              <h3>本机保存的发现</h3>
              <p>选择一条恢复视图、选区和当时的指标快照。仅在当前浏览器保存。</p>
              {!saved.length && <p>尚未保存发现。可在研究助手中保存当前分析。</p>}
              {saved.map((s, i) => (
                <button key={i} onClick={() => reopen(s)}>
                  <FileStack size={16} /> {s.rows.find((u) => u.code === s.code)?.name} · {s.plan.k} 分位 ·{' '}
                  {s.date}
                </button>
              ))}
              <button onClick={home}>返回最新分析</button>
            </>
          )}
          {['数据集库', '形态测度'].includes(drawer) && (
            <>
              <h3>潍坊 · 城市形态分析模板</h3>
              {descriptions.map((name, i) => (
                <div className="rs-asset" key={name}>
                  <Check size={15} /> {name}
                  <small>
                    {['研究单元 · 完整参考面', '三期原始 COG · EPSG:32650', '含外围干道及预处理路口节点'][i]}
                  </small>
                </div>
              ))}
              <button disabled={running} onClick={calculate}>
                <Play size={15} />
                {running ? progress : '载入数据并重算六项指标'}
              </button>
              <p>
                从本机数据目录读取。重算完成后结果写入 PostGIS，按街镇代码与地图关联。当前查看版本 {runRef}。
              </p>
              {metrics.map((m) => (
                <div key={m}>
                  <h4>{fields[m].join(' · ')}</h4>
                  <p>{methods[m]}</p>
                </div>
              ))}
            </>
          )}
          {['口径与血缘', '知识资料'].includes(drawer) && (
            <>
              <h3>研究依据 · 潍坊市</h3>
              <p>
                土地覆被采用 Impact Observatory / Microsoft / Esri 年度 10 m 产品的三期共同有效像元，剔除类别
                0 与 10，类别 7 为建成。覆盖不足 95% 记缺测。
              </p>
              <p>
                OSM 2025 年路网晚于两期变化窗口，关联用于描述空间对应。参考面由 2026.06
                整理版村居边界汇总，仅用于研究定位。
              </p>
              <h4>正值 {plan.k} 分位 · 全市 122 街镇</h4>
              <p>正值升序，分位下标向下取整，等于阈值归入低档，零值单列。矩阵以街镇为单位等权统计。</p>
              {(
                [
                  ['row', current.y],
                  ['col', current.x],
                ] as const
              ).map(([a, d]) => (
                <p key={a}>
                  {fields[plan[a]][0]}切点 · {d.cuts.join(' / ')} {fields[plan[a]][1]}
                  <br />
                  {focus.name} · {focus[plan[a]]}
                </p>
              ))}
              <h4>地图读法</h4>
              <p>
                颜色和高度表示各街镇自身指标。高度按全市最大值归一化，非实际楼高。双屏使用同一色标与高度比例，突出同一街镇在不同分组下的组员。
              </p>
              <h4>指标版本</h4>
              <p>{runRef}</p>
              <button onClick={() => open('形态测度')}>查看六项指标与输入数据</button>
              <button
                onClick={() => {
                  setTab(2);
                  openB(true);
                  open('');
                }}
              >
                查看分析流程
              </button>
            </>
          )}
        </Drawer>
      </div>
    </ConfigProvider>
  );
}
