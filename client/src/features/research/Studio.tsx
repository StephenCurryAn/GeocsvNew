import { FormNotes } from './MeasureGuide';
import { morphologyTerms } from './measureInputs';
import { Practice } from './MeasurePractice';
import { Measure } from './regions/Measure';
import { MeasurementReceipt } from './MeasurementReceipt';
import {
  formExample,
  formInputs,
  roadVintage,
} from '../../../../server/src/modules/research/shared/formArchive.ts';
import { ArchiveFlow } from './ArchiveFlow';
import { selectionLabel, studyPeriod } from './studyScope';
import './studyScope.css';
import { AccountProvider, AccountButton } from './Account';
import { binMethods, type BinMethod } from './pivot';
import { openPlanner } from './guide/guideData';
import { Start } from './regions/Start';
import { RegionalResult } from './regions/Result';
import type { Region } from './regions/data';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { ConfigProvider, Drawer, Select, message } from 'antd';
import {
  ArrowUpRight,
  Boxes,
  Box,
  ChevronDown,
  ChevronUp,
  Columns2,
  Download,
  Upload,
  Eye,
  EyeOff,
  Grid2X2,
  Info,
  Map as MapIcon,
  Moon,
  PanelLeft,
  PanelRight,
  Route,
  Sun,
  X,
  Maximize,
  Minimize,
  ChartNoAxesColumn,
  Plus,
  Crosshair,
} from 'lucide-react';
import type { Map as GLMap } from 'maplibre-gl';
import { useWorkbenchAppearance } from '../../layouts/WorkbenchTheme';
import {
  axes,
  defaultView,
  fieldInfo,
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
import { Field, Matrix, PlanBar, Workflow } from './Panels';
import { Library } from './Library';
import './studio.css';
import './session11.css';
import '@fontsource-variable/source-serif-4';
import '@fontsource-variable/source-serif-4/wght-italic.css';
import '@fontsource-variable/noto-serif-sc';
import '@fontsource-variable/noto-sans-sc';
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import './atlas.css';
import { Guide } from './guide/Guide';
import { EventJoin } from './EventStudy';
import { loadReview, type Shot } from './scenes/model';
const Scenes = lazy(() => import('./scenes/Scenes'));
const FlowEditor = lazy(() => import('./flow/Workflow'));
const requested = new URLSearchParams(location.search).get('run');
const publicExample = !requested && new URLSearchParams(location.search).has('example');
const knowledge = new URLSearchParams(location.search).has('knowledge');
const atlas = new URLSearchParams(location.search).get('atlas');

import { packFor, warmed, type Run } from './studyData';
type Finding = {
  context?: Shot['context'];
  branch?: string;
  artifact?: string;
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
const descriptions = [
  '街镇参考面 · 122 个单元',
  '土地覆被 · ' + formInputs.years.join(' / '),
  'OSM 车行路网 · ' + roadVintage + '-01-01',
];
const tabs = ['交叉透视', '街镇明细', '分析流程'];
const blank: Run = { status: 'idle', progress: 0 };
async function requestRun(): Promise<Run> {
  const response = await fetch(
    '/api/research/status' + (requested ? '?excludeGeometry=1&id=' + encodeURIComponent(requested) : ''),
    { cache: 'no-store' },
  );
  const json = await response.json();
  if (!response.ok) throw Error(json.error || '计算服务暂不可用');
  return json;
}
export default function Studio() {
  return (
    <AccountProvider>
      <StudioContent />
    </AccountProvider>
  );
}
const Administration = lazy(() => import('./admin/Administration'));
const PublicStudy = lazy(() => import('./admin/PublicStudy'));
function StudioContent() {
  const q = new URLSearchParams(location.search);
  if (q.has('admin'))
    return (
      <Suspense fallback="打开管理后台…">
        <Administration />
      </Suspense>
    );
  if (requested && q.has('receipt')) return <MeasurementReceipt id={requested} />;
  if (q.has('planner')) return <Guide initialRunId={requested || undefined} />;
  if (q.has('scene') || q.has('scenes'))
    return (
      <Suspense fallback="读取场景…">
        <Scenes />
      </Suspense>
    );
  return !requested && !['example', 'atlas', 'flow', 'copilot', 'findings'].some((k) => q.has(k)) ? (
    <Start />
  ) : (
    <AnalysisStudio />
  );
}
function AnalysisStudio() {
  const [library, showLibrary] = useState(false);
  const { dark } = useWorkbenchAppearance();
  const [pack, setPack] = useState<Pack>(),
    [run, status] = useState<Run>(blank),
    [error, setError] = useState('');
  useEffect(() => {
    if (requested) return;
    const ac = new AbortController();
    fetch('/research/units.json', { signal: ac.signal })
      .then((r) => r.json())
      .then(setPack)
      .catch(() => {
        if (!ac.signal.aborted) setError('请运行脚本准备潍坊空间数据包');
      });
    return () => ac.abort();
  }, []);
  const [review, restoreReview] = useState<Shot>();
  const pollKey = requested || run.runId;
  useEffect(() => {
    if (publicExample) return;
    let closed = false,
      timer: number;
    async function poll() {
      try {
        const ready = requested ? await warmed(requested) : undefined;
        const next = ready?.run ?? (await requestRun());
        if (closed) return;
        if (requested && next.status === 'succeeded') {
          const query = new URLSearchParams(location.search);
          const [data, shot] = await Promise.all([
            ready?.pack ?? packFor(next),
            query.has('review') ? loadReview(query) : undefined,
          ]);
          if (!closed) restoreReview(shot);
          if (closed) return;
          setPack(data);
        }
        status(next);
        if (next.status === 'running' && !next.binding?.measurement) timer = window.setTimeout(poll, 1000);
      } catch (e) {
        if (!closed)
          status({
            status: 'failed',
            error: requested ? String(e) : '计算服务暂不可用，正在查看归档快照',
            progress: 0,
          });
      }
    }
    void poll();
    return () => {
      closed = true;
      clearTimeout(timer);
    };
  }, [pollKey]);
  if (
    requested &&
    !pack &&
    (run.binding?.measurement ||
      run.status === 'cancelled' ||
      (run.runId && !run.binding && run.status === 'failed'))
  )
    return <MeasurementReceipt id={requested} />;
  if (requested && !pack)
    return (
      <div className={'research rs-wait' + (dark ? ' dark' : '')}>
        <section>
          <h2>
            {run.binding?.title || '城市形态'} · {run.status === 'failed' ? '无法完成分析' : '载入分析'}
          </h2>
          {run.status === 'failed' ? (
            <p role="alert">{run.error || '运行异常'}</p>
          ) : (
            <>
              <progress value={run.progress} max={100} />
              <p>{run.progress}%</p>
            </>
          )}
          <button className="rs-primary" onClick={() => showLibrary(true)}>
            返回数据集库
          </button>
          <a href="?studio&example">打开潍坊案例</a>
        </section>
        {library && <Library initial={run.binding} close={() => showLibrary(false)} />}
      </div>
    );
  if (run.readOnly && pack)
    return (
      <Suspense fallback="载入公开案例…">
        <PublicStudy pack={pack} run={run} />
      </Suspense>
    );
  if (!pack) return <div className="rs-loading">{error || '载入潍坊街镇参考面…'}</div>;
  return <Workspace review={review} seed={pack} run={run} />;
}

function Workspace({ seed, run, review }: { review?: Shot; seed: Pack; run: Run }) {
  const { dark, changeMode } = useWorkbenchAppearance();
  const [toast, holder] = message.useMessage();
  const numeric = run.binding?.fields?.filter((f) => f.type === 'number') ?? [];
  const [plan, setPlan] = useState(review?.plan ?? initial),
    [view, setView] = useState<View>(() =>
      review
        ? review.view
        : run.binding?.generic && numeric.length
          ? {
              ...defaultView,
              points: run.binding.mode === 'region' && (run.binding.summary?.total ?? 0) < 3000,
              solid: !run.binding.project?.lisaKey,
              ...(run.binding.reference
                ? { grading: { k: 5, method: 'quantile' as const, zero: true } }
                : {}),
              color: (run.binding.mode === 'region'
                ? (numeric.find((f) => f.label === '每百平方公里点位数') ?? numeric[0])
                : numeric[0]
              ).key as View['color'],
              height: (
                (run.binding.reference && !run.binding.project?.lisaKey
                  ? numeric.find((f) => f.key === 'base')
                  : undefined) ??
                numeric.find(
                  (f) =>
                    f.key ===
                    run.binding?.fields?.find((field) => field.key === run.binding?.project?.lisaKey)?.origin
                      ?.options?.field,
                ) ??
                (run.binding.mode === 'spatial'
                  ? (numeric.find((f) => f.label === '线网密度') ??
                    numeric.find((f) => f.label === '末期分类占比') ??
                    numeric[0])
                  : numeric[0])
              ).key as View['height'],
            }
          : defaultView,
    );
  const clusterKey = run.binding?.project?.lisaKey;
  const pinned = run.binding?.archivedFrom ? new URLSearchParams(location.search).get('focus') : undefined;
  const firstCode =
    seed.rows.find((u) => u.code === pinned)?.code ??
    (clusterKey
      ? seed.rows.find((u) => String(u[clusterKey as keyof typeof u]) === 'HH')?.code
      : undefined) ??
    (run.binding?.reference ? seed.rows.find((u) => u.code === '370783001250')?.code : undefined) ??
    seed.rows.find((u) => u.code === '370724113')?.code ??
    seed.rows[0].code;
  const binding = run.binding;
  const dates = studyPeriod(binding);
  const region = binding?.mode === 'region' ? (binding as unknown as Region) : undefined;
  const title = binding?.title || '潍坊市',
    years = binding?.years || formInputs.years;
  const [scope, setScope] = useState<string[]>(),
    [returnBranch, rememberBranch] = useState<string>();
  const [evidenceKey, research] = useState(knowledge ? 1 : 0),
    [templates, launch] = useState(0);
  const [restoreKey, refresh] = useState(0);
  const [immersive, expand] = useState(atlas !== null);
  const [code, track] = useState(review?.code ?? firstCode),
    [active, highlight] = useState(false),
    [brush, frame] = useState<string[]>([]);
  const [left, openL] = useState(innerWidth >= 1000),
    [right, openR] = useState(knowledge || innerWidth > 950),
    [bottom, openB] = useState(true);
  const [compare, split] = useState(false),
    [tab, setTab] = useState(0),
    [drawer, open] = useState(new URLSearchParams(location.search).has('findings') ? '场景应用' : '');
  const [saved, save] = useState<Finding[]>([]),
    [snapshot, restore] = useState<Finding>();
  const [maps] = useState(() => new Set<GLMap>());
  const [search, query] = useState('');
  const [history, remember] = useState<Plan[]>([]);
  const dataset = useMemo(() => {
    const next = run.rows;
    if (!next || seed.rows === next) return seed;
    const values = new Map(next.map((u) => [u.code, u]));
    return { ...seed, rows: seed.rows.map((u) => ({ ...u, ...values.get(u.code), anchor: u.anchor })) };
  }, [seed, run.rows]);
  const pack = useMemo(() => {
    if (!scope) return dataset;
    const keep = new Set(scope);
    return {
      ...dataset,
      rows: dataset.rows.filter((u) => keep.has(u.code)),
      features: dataset.features.filter((f) => keep.has(f.properties.code)),
    };
  }, [dataset, scope]);
  const rows = pack.rows,
    focus = rows.find((u) => u.code === code) ?? rows[0];
  const data = useMemo(
    () => ({
      3: pivot(rows, { ...plan, k: 3 }),
      4: pivot(rows, { ...plan, k: 4 }),
      [plan.k]: pivot(rows, plan),
    }),
    [rows, plan],
  );
  const current = data[plan.k as 3 | 4] ?? pivot(rows, plan),
    cell = current.cell(focus);
  const selections = useMemo(() => {
    const unit = rows.find((row) => row.code === code) ?? rows[0];
    const selection = (k: 3 | 4) =>
      new Set(brush.length ? brush : active ? data[k].cell(unit).list.map((u) => u.code) : []);
    return { 3: selection(3), 4: selection(4), [plan.k]: selection(plan.k as 3 | 4) };
  }, [brush, active, data, rows, code, plan.k]);
  const [period, setPeriod] = useState(() => years.indexOf(Number(atlas)));
  const available = rows.every((r) => r.series?.length === 3);
  const time = immersive && !compare && available ? period : -1;
  const mapPack = useMemo(
    () => (time < 0 ? pack : { ...pack, rows: pack.rows.map((u) => ({ ...u, base: u.series![time] })) }),
    [pack, time],
  );
  const display: View = useMemo(
    () => (time < 0 ? view : { ...view, period: time, color: 'base', height: 'base' }),
    [time, view],
  );
  const point = mapPack.rows.find((r) => r.code === focus.code)!;
  const metric = display.color;
  const mapScale = scale(mapPack.rows, display),
    running = run.status === 'running',
    runRef = snapshot?.run || (run.rows && run.runId) || seed.version;
  const draw = (value: Partial<View>) => setView((v) => ({ ...v, ...value }));
  const onPick = (u: Unit) => {
    track(u.code);
    highlight(true);
    frame([]);
  };
  const reset = () => {
    query('');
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
      rememberBranch(undefined);
      setPlan(p);
    }
    if (action === 'top') onPick(pivot(rows, p).ranking[0].list[0]);
    if (action === 'track' && q?.includes('柳山镇') && !rows.some((r) => r.name === '柳山镇')) {
      void toast.info('当前研究区没有柳山镇');
      return;
    }
    if (action === 'track')
      onPick(q?.includes('柳山镇') ? (rows.find((x) => x.name === '柳山镇') ?? focus) : focus);
    if (action === 'compare') {
      split(true);
    }
    if (action === 'explain') open('口径与血缘');
  }
  const flowId = run.rows && run.runId;
  const endpoint = '/api/research/evidence/' + flowId + '/findings';
  useEffect(() => {
    if (!flowId) return;
    let dead = false;
    fetch(endpoint)
      .then(async (r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then((items: Array<Finding & { codes: string[] }>) => {
        if (!dead)
          save(
            items.map((item) => {
              const codes = new Set(item.codes);
              return { ...item, rows: (run.rows ?? seed.rows).filter((u) => codes.has(u.code)) };
            }),
          );
      })
      .catch(() => {
        if (!dead) void toast.error('读取发现失败');
      });
    return () => {
      dead = true;
    };
  }, [endpoint, flowId, seed, toast, run.rows]);
  async function store(
    p = plan,
    units = rows,
    focusCode = code,
    branch?: string,
    artifact?: string,
    extra?: Partial<Shot>,
  ) {
    if (!flowId) return open('保存发现');
    if (!units.length) return void toast.warning('当前没有可保存的样本');
    const m = [...maps][0];
    const camera = m && {
      center: m.getCenter().toArray(),
      zoom: m.getZoom(),
      pitch: m.getPitch(),
      bearing: m.getBearing(),
    };
    const item = {
      date: new Date().toLocaleString(),
      run: runRef,
      plan: p,
      view,
      code: units.some((u) => u.code === focusCode) ? focusCode : units[0].code,
      compare,
      brush,
      active,
      camera,
      branch,
      artifact,
      ...extra,
    };
    try {
      const r = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...item, codes: units.map((u) => u.code) }),
      });
      if (!r.ok) throw Error();
      save((prev) => [{ ...item, rows: units }, ...prev].slice(0, 40));
      void toast.success('发现已保存到场景应用');
    } catch {
      void toast.error('保存失败，请检查研究服务');
    }
  }
  function reopen(f: Finding) {
    setScope(f.rows.length < seed.rows.length ? f.rows.map((u) => u.code) : undefined);
    rememberBranch(f.branch);
    refresh((v) => v + 1);
    if (!binding?.generic && !Object.values(f.plan).some((v) => String(v).startsWith('extra_')))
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
  const visibleRows = list.filter((u) => (u.name + u.county).includes(search));
  const selection = selectionLabel(
    plan.k,
    !!(plan.rowBins || plan.colBins),
    active,
    brush.length,
    rows.length,
    cell.list.length,
    compare ? [selections[3].size, selections[4].size] : undefined,
  );
  function exportRows() {
    if (!visibleRows.length) return void toast.info('搜索无匹配单元，请清空搜索后再导出');
    const outputFields = binding?.fields?.length
      ? binding.fields.filter((f) => f.label !== '区域名称')
      : metrics.map((k) => ({ key: k, label: fields[k][0], unit: fields[k][1] }));
    const lines = [
      [
        '单元编码',
        '县区',
        '单元名称',
        ...outputFields.map((f) => [f.label, f.unit].filter(Boolean).join(' / ')),
        '研究版本',
        '时间与限制',
        '透视样本数',
        '当前范围',
        '定位单元',
        '明细搜索',
        '导出样本数',
        '透视参数',
      ],
      ...visibleRows.map((u) => [
        u.code,
        u.county,
        u.name,
        ...outputFields.map((f) => u[f.key as keyof typeof fields] ?? ''),
        runRef,
        dates.label,
        rows.length,
        selection.label,
        focus.code,
        search,
        visibleRows.length,
        JSON.stringify(plan),
      ]),
    ];
    const file = new Blob(
      [
        '\uFEFF' +
          lines
            .map((line) =>
              line
                .map((cell) =>
                  typeof cell === 'number'
                    ? cell
                    : '"' + cell.replace(/^[=+@\-\t\r]/, "'$&").replaceAll('"', '""') + '"',
                )
                .join(','),
            )
            .join('\r\n'),
      ],
      {
        type: 'text/csv',
      },
    );
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = title + '-指标-' + runRef.slice(0, 8) + '.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  const home = () => {
    query('');
    rememberBranch(undefined);
    setScope(undefined);
    setPlan(initial);
    setView(defaultView);
    restore(undefined);
    track(firstCode);
    reset();
    split(false);
    open('');
    remember([]);
    openB(true);
    setTab(0);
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
      : binding?.archivedFrom
        ? '个人副本'
        : run.rows
          ? region
            ? '区域统计'
            : binding?.mode === 'join'
              ? '挂接结果'
              : '实算结果'
          : '指标快照';
  const receiptUrl =
    flowId && (binding?.measurement || !binding) ? '?studio&run=' + flowId + '&receipt' : undefined;
  const layers =
    left && !immersive ? (
      <aside className="rs-left rs-scroll">
        <div className="rs-row rs-heading">
          <span>场景图层</span>
          <button className="rs-add" title="添加数据" onClick={() => open('数据集库')}>
            <Plus />
          </button>
          <button title="收起图层" onClick={() => openL(false)}>
            <PanelLeft />
          </button>
        </div>
        {region && run.runId && (
          <RegionalResult region={region} runId={binding?.project?.root ?? run.runId} focus={focus} />
        )}
        <div className="rs-section">
          {(
            [
              ['units', binding?.generic ? '统计单元' : '街镇形态', Boxes],
              ['baseMap', '地理底图', Route],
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
              {key === 'units' && <small>{rows.length}</small>}
              {view[key] ? <Eye /> : <EyeOff />}
            </button>
          ))}
          {view.baseMap && (
            <label>
              底图来源
              <select
                aria-label="底图来源"
                value={view.provider ?? (pack.bounds ? 'ofm' : 'local')}
                onChange={(e) => draw({ provider: e.target.value as View['provider'] })}
              >
                <option value="local">离线地图</option>
                <option value="ofm">OpenFreeMap</option>
                <option value="tianditu-vector">天地图</option>
                {import.meta.env.VITE_PROTOMAPS_API_KEY && <option value="protomaps">Protomaps</option>}
              </select>
            </label>
          )}
          {region && (
            <button className="rs-layer" onClick={() => draw({ points: !view.points })}>
              <Crosshair />
              已归属点位{' '}
              <small>{region.summary.matched > 100000 ? '前 10 万条' : region.summary.matched || 0}</small>
              {view.points ? <Eye /> : <EyeOff />}
            </button>
          )}
          {pack.roads && (
            <button
              className="rs-layer"
              title="按地面坐标叠加，建议切换到 2D 检查覆盖"
              onClick={() => draw({ network: !view.network, ...(!view.network ? { solid: false } : {}) })}
            >
              <Route /> 导入道路 {view.network ? <Eye /> : <EyeOff />}
            </button>
          )}
        </div>
        <div className="rs-section">
          <h3>视觉映射</h3>
          {view.solid && (
            <>
              <label>
                高度字段
                {binding?.generic ? (
                  <select
                    value={view.height}
                    aria-label="高度字段"
                    onChange={(e) => draw({ height: e.target.value as View['height'] })}
                  >
                    {numeric.map((f) => (
                      <option key={f.key} value={f.key}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <Field
                    label="高度字段"
                    value={view.height}
                    items={axes}
                    onChange={(height) => draw({ height })}
                  />
                )}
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
            </>
          )}
          <label>
            颜色字段
            {binding?.generic ? (
              <select
                value={view.color}
                aria-label="颜色字段"
                onChange={(e) => draw({ color: e.target.value as View['color'] })}
              >
                {numeric.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label}
                  </option>
                ))}
              </select>
            ) : (
              <Field
                label="颜色字段"
                value={view.color}
                items={metrics}
                onChange={(color) => draw({ color })}
              />
            )}
          </label>
          <div className="rs-row">
            <span>色带</span>
            <button
              className="rs-text"
              onClick={() => draw({ palette: view.palette === 'sea' ? 'ember' : 'sea' })}
            >
              {view.palette === 'sea' ? '海蓝' : '暖橙'}
            </button>
          </div>
          <label>
            地图分级
            <select
              aria-label="地图分级"
              value={view.grading?.method || 'default'}
              onChange={(e) =>
                draw({
                  grading:
                    e.target.value === 'default'
                      ? undefined
                      : {
                          method: e.target.value as BinMethod,
                          k: view.grading?.k ?? 5,
                          ...(e.target.value === 'manual'
                            ? { cuts: mapScale.cuts.length ? mapScale.cuts.slice(0, 9) : [0] }
                            : {}),
                        },
                })
              }
            >
              <option value="default">默认</option>
              {Object.entries(binMethods).map(([k, v]) => (
                <option value={k} key={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          {view.grading?.method === 'manual' && (
            <label>
              切点
              <input
                key={String(view.color)}
                aria-label="地图切点"
                defaultValue={view.grading.cuts?.join(', ')}
                onChange={(e) => {
                  const cuts = e.target.value
                    .trim()
                    .split(/[,，\s]+/)
                    .map(Number);
                  const ok =
                    e.target.value.trim() !== '' &&
                    cuts.length <= 9 &&
                    cuts.every((x, i) => Number.isFinite(x) && (!i || x > cuts[i - 1]));
                  e.target.setCustomValidity(ok ? '' : '请输入 1 至 9 个递增数值');
                  if (ok) draw({ grading: { method: 'manual', cuts, k: cuts.length + 1 } });
                }}
                onBlur={(e) => {
                  e.target.reportValidity();
                }}
              />
            </label>
          )}
          {view.grading && view.grading.method !== 'manual' && (
            <label>
              地图档数
              <select
                aria-label="地图档数"
                value={view.grading.k}
                onChange={(e) => draw({ grading: { ...view.grading!, k: +e.target.value } })}
              >
                {[2, 3, 4, 5, 6, 7, 8, 9, 10].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
          )}
          <div className="rs-palette">
            {mapScale.colors.map((c) => (
              <i key={c} style={{ background: c }} />
            ))}
          </div>
          <div className="rs-ticks">
            {!view.grading && view.color === 'shareChange'
              ? ['下降', '0', '+1', '+2', '+4', '>4'].map((s) => <small key={s}>{s}</small>)
              : mapScale.cuts.map((s, i) => <small key={i}>{s?.toFixed(2)}</small>)}
          </div>
          <small>
            {fieldInfo(view.color, binding?.fields).filter(Boolean).join(' · ')}
            {view.color === 'shareChange' && !view.grading ? '' : ' · ' + mapScale.colors.length + ' 档'}
          </small>
        </div>
        <div className="rs-section rs-links">
          <h3>研究资源</h3>
          <button onClick={() => open('数据集库')}>
            数据集库 <small>导入与绑定</small>
          </button>
          {!binding?.generic && <button onClick={() => open('形态测度')}>指标与模型</button>}
          <button
            onClick={() => {
              if (!flowId) return open('知识资料');
              if (innerWidth < 1000) openL(false);
              openR(true);
              research((v) => v + 1);
            }}
          >
            知识资料
          </button>
          <button onClick={info}>口径与血缘</button>
          {binding?.generic && <button onClick={exportRows}>导出区域指标 CSV</button>}
        </div>
        {!binding?.generic && (
          <div className="rs-run">
            <button
              className="rs-primary"
              title="先查看三期六项指标和模拟示例，再决定是否配置重算"
              disabled={running}
              onClick={() => open('形态测度')}
            >
              {running ? progress : '运行形态测度'}
            </button>
            {running && <progress max={100} value={run.progress} />}
            {run.error && <small role="alert">{run.error.slice(0, 120)}</small>}
          </div>
        )}
      </aside>
    ) : null;
  const launchTemplates = () => {
    if (!flowId) return open('流程画布');
    open('');
    expand(false);
    launch((v) => v + 1);
  };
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
        maps
          .values()
          .next()
          .value?.easeTo({ center: u.anchor, zoom: Math.max(9.8, ([...maps][0]?.getZoom() ?? 8) + 1) });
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
      <div className={'research unified' + (dark ? ' dark' : '') + (immersive ? ' immersive' : '')}>
        {holder}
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
            <button onClick={() => openPlanner('', flowId || undefined)}>研究规划</button>
            <button className="active" onClick={() => open('')}>
              场景工作台
            </button>
            <button onClick={() => location.assign('?studio&scenes')}>场景应用</button>
          </nav>
          <div className="rs-title">
            {title} <small>{dates.window}</small>
          </div>
          <div className="rs-head-end">
            <AccountButton />{' '}
            <button className="rs-import" title="导入数据" onClick={() => open('导入数据')}>
              <Upload /> 导入数据
            </button>
            <span className="rs-state">
              <i />
              {receiptUrl && !snapshot ? (
                <a href={receiptUrl} title="查看本次运行状态与结果">
                  {progress} · {flowId?.slice(0, 8)}
                </a>
              ) : (
                progress
              )}
            </span>
            <button title="切换深浅主题" onClick={() => changeMode(dark ? 'light' : 'dark')}>
              {dark ? <Sun /> : <Moon />}
            </button>
            <button title={immersive ? '返回分析' : '沉浸浏览'} onClick={() => expand(!immersive)}>
              {immersive ? <Minimize /> : <Maximize />}
            </button>
            <button title="图层与样式" disabled={immersive} onClick={() => openL(!left)}>
              <PanelLeft />
            </button>
            <button
              title={flowId ? '研究助手' : '查看知识资料'}
              disabled={immersive}
              onClick={() => (flowId ? openR(!right) : open('知识资料'))}
            >
              <PanelRight />
            </button>
          </div>
        </header>
        <div className="rs-body">
          {flowId && (
            <Suspense fallback={<span>载入研究空间…</span>}>
              <FlowEditor
                suspended={immersive}
                key={flowId + restoreKey}
                draft=""
                review={snapshot ? undefined : review}
                fromStudio={!!snapshot || !!review}
                preferred={snapshot ? returnBranch : review?.branch}
                runId={flowId}
                binding={binding}
                pack={dataset}
                title={title}
                code={code}
                plan={plan}
                view={view}
                layers={layers}
                maps={maps}
                right={right}
                evidenceKey={evidenceKey}
                templatesKey={templates}
                onSave={store}
                drawView={draw}
                onTrack={track}
                preferredArtifact={snapshot?.artifact ?? review?.artifact}
              />
            </Suspense>
          )}
          {(!flowId || immersive) && (
            <>
              {layers}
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
                        }}
                      >
                        <Columns2 /> 双屏
                      </button>
                    </div>
                  </div>
                  {scope && (
                    <button
                      className="wf-scope-clear"
                      style={{
                        position: 'absolute',
                        left: '1rem',
                        top: 63,
                        zIndex: 3,
                        background: 'var(--panel)',
                        padding: '6px 10px',
                      }}
                      onClick={() => {
                        rememberBranch(undefined);
                        setScope(undefined);
                        reset();
                      }}
                    >
                      分支样本 {scope.length} / {dataset.rows.length} · 恢复全部 <X />
                    </button>
                  )}
                  {((compare ? [3, 4] : [plan.k]) as (3 | 4)[]).map((k, i) => (
                    <StudioMap
                      key={i}
                      pack={mapPack}
                      view={display}
                      dark={dark}
                      maps={maps}
                      focus={point}
                      selected={selections[k]}
                      label={
                        compare
                          ? (k === 3 ? '三分位' : '四分位') +
                            ' · ' +
                            (brush.length
                              ? '框选 ' + brush.length
                              : active
                                ? '同组 ' + data[k].cell(focus).list.length
                                : '全域 ' + rows.length) +
                            ' 个街镇'
                          : undefined
                      }
                      onPick={onPick}
                      onBrush={onBrush}
                    />
                  ))}
                  {immersive && !compare && (
                    <aside className="rs-ranking">
                      <h3>
                        <ChartNoAxesColumn />
                        {time >= 0 ? years[time] + ' ' : ''}
                        {fields[metric][0]}
                      </h3>
                      <p>
                        {title} · {rows.length} 个单元 · {fields[metric][1]}
                      </p>
                      {[...mapPack.rows]
                        .sort((a, b) => b[metric] - a[metric])
                        .slice(0, 8)
                        .map((u, i) => (
                          <button
                            key={u.code}
                            className={point === u ? 'leader' : ''}
                            onClick={() => {
                              track(u.code);
                              reset();
                            }}
                          >
                            <small>{String(i + 1).padStart(2, '0')}</small>
                            {u.name}
                            <b>{signed(u[metric], metric)}</b>
                            <i
                              style={{
                                width:
                                  (Math.abs(u[metric]) /
                                    Math.max(0.0001, ...mapPack.rows.map((v) => Math.abs(v[metric])))) *
                                    100 +
                                  '%',
                                background: mapScale.hex(u),
                              }}
                            />
                          </button>
                        ))}
                      <button onClick={() => expand(false)}>
                        返回交叉透视 <Grid2X2 />
                      </button>
                    </aside>
                  )}
                  {immersive && !compare && (
                    <div className="rs-time">
                      {available && (
                        <div className="rs-seg">
                          <button className={time < 0 ? 'on' : ''} onClick={() => setPeriod(-1)}>
                            当前映射
                          </button>
                          {years.map((y, i) => (
                            <button
                              key={i}
                              className={time === i ? 'on' : ''}
                              onClick={() => {
                                setPeriod(i);
                                reset();
                              }}
                            >
                              {y} <b>{focus.series![i].toFixed(1)}%</b>
                            </button>
                          ))}
                        </div>
                      )}
                      <div className="rs-row">
                        <small>
                          {fields[metric][0]} · {fields[metric][1]}
                        </small>
                        <small>高度 · {fields[display.height][0]}</small>
                      </div>
                      <div className="rs-palette">
                        {mapScale.colors.map((c) => (
                          <i key={c} style={{ background: c }} />
                        ))}
                      </div>
                      <div className="rs-ticks">
                        {(metric === 'shareChange'
                          ? ['下降', '0', '+1', '+2', '+4', '>4']
                          : mapScale.cuts.map((v) => v.toFixed(1))
                        ).map((s, i) => (
                          <small key={i}>{s}</small>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="rs-readout">
                    <Crosshair />
                    <strong>定位 · {focus.name}</strong>
                    <span>
                      {time >= 0 ? years[time] + ' ' : ''}
                      {fields[metric][0]}
                    </span>
                    <b>{signed(point[metric], metric)}</b>
                    {fields[metric][1]}
                    {(active || brush.length > 0) && (
                      <button title="清除地图与明细筛选" onClick={reset}>
                        <X />
                      </button>
                    )}
                  </div>
                </div>
                <div className="study-scope" role="status">
                  <span>
                    <b>{selection.sides || selection.scope}</b> · 透视基于全部 {rows.length} · 明细
                    {active && compare ? '跟随 ' + plan.k + ' 分位' : ''} {visibleRows.length}
                    {search ? '（仅明细搜索）' : ''}
                  </span>
                  <button
                    disabled={!active && !brush.length && !search}
                    onClick={reset}
                    title="清除两侧同组高亮、框选和明细搜索，保留定位和视角"
                  >
                    恢复全域
                  </button>
                  <span>{dates.label}</span>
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
                          <Matrix data={current} plan={plan} selected={active ? cell.id : ''} pick={onPick} />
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
                            <span>搜索只过滤明细和 CSV，地图与透视不变</span>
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
                              {visibleRows.map((u) => (
                                <tr key={u.code} onClick={() => onPick(u)}>
                                  <td>{u.county}</td>
                                  <td>{u.name}</td>
                                  {metrics.map((m) => (
                                    <td key={m}>{u[m]?.toFixed(3)}</td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </>
                      )}
                      {tab === 2 && (
                        <>
                          <button className="rs-text" style={{ margin: 4 }} onClick={() => launchTemplates()}>
                            打开流程画布 · 单步重算与分支对比 <ArrowUpRight />
                          </button>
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
                          <div className="rs-line">参数历史 · 上游形态指标保持不变</div>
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
            </>
          )}
        </div>
        {drawer === '模拟体验' && <Practice initial="morphology" close={() => open('形态测度')} />}
        {drawer === '空间测度' && <Measure close={() => open('形态测度')} allowMorphology />}
        {drawer === '数据集库' && (
          <Library
            parent={flowId || (publicExample ? formExample : undefined)}
            initial={region ? undefined : binding}
            close={() => open('')}
          />
        )}
        {flowId && drawer === '事件挂接' && (
          <EventJoin fields={binding?.fields ?? []} id={flowId} close={() => open('')} />
        )}
        <Drawer
          title={drawer}
          size={['流程画布', '保存发现'].includes(drawer) ? 540 : 435}
          open={!!drawer && !['数据集库', '事件挂接', '空间测度', '模拟体验'].includes(drawer)}
          onClose={() => open('')}
          rootClassName="rs-drawer"
        >
          {['流程画布', '保存发现', '知识资料'].includes(drawer) && (
            <ArchiveFlow
              page={drawer}
              plan={plan}
              rows={rows}
              focus={focus}
              selection={selection.label}
              open={open}
              exportRows={exportRows}
            />
          )}
          {drawer === '导入数据' && (
            <>
              {flowId && <button onClick={() => open('事件挂接')}>当前研究 · 一对多事件 CSV 挂接</button>}
              <a href="?studio&new">按区域统计点位</a>
              <button onClick={() => open('数据集库')}>源数据计算或 CSV 挂接</button>
            </>
          )}
          {drawer === '开始' && (
            <>
              <h3>城市形态与建成空间演变</h3>
              <p>
                {title} · {seed.rows.length} 个单元
              </p>
              <a href="?studio&example">打开默认分析</a>
              <button onClick={() => open('数据集库')}>选择数据与绑定角色</button>
              <button onClick={() => launchTemplates()}>分析工作流与模板</button>
              <a href="?legacy">进入原始数据与通用分析工作台 ↗</a>
            </>
          )}
          {drawer === '场景应用' && (
            <>
              <h3>已保存的发现</h3>
              <p>当前数据版本 · 最近 40 条</p>
              {!saved.length && <p>尚未保存发现。</p>}
              {saved.map((s, i) => (
                <button
                  className="study-finding"
                  key={i}
                  onClick={() => {
                    expand(false);
                    reopen(s);
                  }}
                >
                  {s.rows.find((u) => u.code === s.code)?.name} ·{' '}
                  {s.plan.rowBins || s.plan.colBins ? '自选分组' : s.plan.k + ' 分位'} · {s.date}
                  {s.context && (
                    <small>
                      {s.context.samples} · {s.context.period.label}
                    </small>
                  )}
                </button>
              ))}
              <button onClick={home}>返回最新分析</button>
            </>
          )}
          {drawer === '形态测度' && (
            <>
              <div className="mg-drawer">
                <h3>形态测度 · 固定六项</h3>
                <p>
                  想同时看建成区怎么变化、道路分布有多密？用边界、道路和三期土地覆被，比较各区的建成占比、边缘密度、占比变化、路网密度、路口密度和距国省道的距离。
                </p>
                <FormNotes />
                <button className="mg-try" onClick={() => open('模拟体验')}>
                  载入模拟数据
                </button>
                <p>只有一期或两期影像？只关心线长、密度或到某类设施的距离？从空间测度自选指标。</p>
                <button onClick={() => open('空间测度')}>改用空间测度 →</button>
              </div>
              <h3>{title} · 当前数据</h3>
              <p>{dates.label}</p>
              {binding && !binding.archivedFrom
                ? binding.refs?.map((a) => (
                    <div key={a.id} className="rs-asset">
                      {a.name}{' '}
                      <small>
                        v{a.version} · {a.digest.slice(0, 12)}
                      </small>
                    </div>
                  ))
                : descriptions.map((name, i) => (
                    <div className="rs-asset" key={name}>
                      {name}
                      <small>
                        {
                          [
                            '研究单元 · 完整参考面',
                            '三期原始 COG · EPSG:32650',
                            '含外围干道及预处理路口节点',
                          ][i]
                        }
                      </small>
                    </div>
                  ))}
              <button disabled={running} onClick={() => open('数据集库')}>
                {running ? progress : '配置数据与重算范围'}
              </button>
              <p>
                先选择数据，再预览范围和负载。只有明确确认后才会创建私有版本，不会覆盖当前结果。当前版本{' '}
                {runRef}。
              </p>
              {receiptUrl && <a href={receiptUrl}>查看本次运行状态与结果</a>}
              <h3>六项指标怎么看</h3>
              {metrics.map((m) => (
                <div key={m}>
                  <h4>{fields[m].join(' · ')}</h4>
                  <p>
                    {binding?.mode === 'join'
                      ? '挂接字段 · ' + binding.mapping[m]
                      : morphologyTerms(years)[m]}
                  </p>
                </div>
              ))}
            </>
          )}
          {drawer === '口径与血缘' && (
            <>
              <h3>研究依据 · {title}</h3>
              <p>{dates.label}</p>
              {binding && !binding.archivedFrom ? (
                <>
                  <p>
                    {region
                      ? '点位按区域归属，歧义单列。' +
                        (region.config.point.id
                          ? '按编号 ' + region.config.point.id + ' 去重。'
                          : '每条记录计一次。') +
                        (region.config.population ? '点位数 ÷ 人口 × ' + region.config.per : '')
                      : binding.mode === 'spatial'
                        ? 'EPSG:' +
                          binding.epsg +
                          ' · 区内线段按源要素累加。距离从区域内部代表点量到最近要素。占比按有效像元中心统计。'
                        : binding.mode === 'join'
                          ? '指标来自 CSV 编码挂接，未重算原始栅格。'
                          : '三期共同有效像元，建成类别 ' +
                            binding.built +
                            '，排除类别 ' +
                            (binding.excluded.join('、') || '无')}
                  </p>
                  {binding.refs?.map((a) => (
                    <p key={a.id}>
                      {a.name} · v{a.version} · {a.digest.slice(0, 12)}
                    </p>
                  ))}
                </>
              ) : (
                <>
                  <p>
                    土地覆被采用 Impact Observatory / Microsoft / Esri 年度 10 m
                    产品的三期共同有效像元，剔除类别 0 与 10，类别 7 为建成。历史快照中覆盖不足 95%
                    记为缺测。新测度遇到任一单元覆盖不足 95% 会停止，保留原版本。
                  </p>
                  <p>参考面由 2026.06 整理版村居边界汇总，仅用于研究定位。</p>
                </>
              )}
              <h4>
                正值 {plan.k} 分位 · 全部 {rows.length} 个单元
              </h4>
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
                  if (flowId) return launchTemplates();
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
