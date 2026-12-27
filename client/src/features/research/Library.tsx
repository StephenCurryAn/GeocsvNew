import { FormNotes, SixTerms } from './MeasureGuide';
import { PracticeButton } from './MeasurePractice';
import { ReviewMeasurement, type Preview, type Measurement } from './Measurement';
import { useMember } from './identity';
import { formInputs } from '../../../../server/src/modules/research/shared/formArchive.ts';
import { stages, yearIssues } from './studyScope';
import type { Region } from './regions/data';
import { useEffect, useRef, useState } from 'react';
import {
  Layers,
  Route,
  UploadCloud,
  X,
  Check,
  Search,
  ArrowRight,
  Table2,
  Grid3x3,
  LoaderCircle,
} from 'lucide-react';
import { metrics, fields, type DataField } from './pivot';

type Kind = 'boundary' | 'roads' | 'raster' | 'table';
type Asset = {
  id: string;
  name: string;
  kind: Kind;
  version: number;
  bytes: number;
  fields: string[];
  count?: number;
  crs?: string;
  bounds?: number[];
  resolution?: number;
  width?: number;
  height?: number;
  digest: string;
  year?: number;
  builtin?: boolean;
  sample?: Record<string, string>[];
};
export type Binding = {
  archivedFrom?: string;
  measurement?: Measurement;
  audits?: Record<string, string>;
  scale?: 'town' | 'village' | 'matched';
  year?: number;
  reference?: string;
  project?: {
    root: string;
    parent: string;
    version: number;
    action: string;
    lisaKey?: string;
    graph?: import('./flow/model').Graph | null;
  };
  title: string;
  mode: 'compute' | 'join' | 'region' | 'spatial';
  sample?: string;
  epsg?: number;
  names?: Record<string, string>;
  config?: Region['config'];
  summary?: Region['summary'];
  categories?: string[];
  plan?: Region['plan'];
  boundary: string;
  code: string;
  name: string;
  county: string;
  roads: string;
  major: string;
  rasters: string[];
  years: number[];
  built: number;
  excluded: number[];
  table: string;
  mapping: Record<string, string>;
  generic?: boolean;
  fields?: DataField[];
  refs?: Pick<Asset, 'name' | 'version' | 'digest' | 'id' | 'year'>[];
};
const defaults: Binding = {
  title: '潍坊市',
  ...formInputs,
  table: '',
  mapping: {},
};
const blankForm = (): Binding => ({
  ...defaults,
  title: '',
  boundary: '',
  roads: '',
  rasters: ['', '', ''],
  years: [0, 0, 0],
  major: '',
  built: NaN,
  excluded: [],
});
const icons = { boundary: Layers, raster: Grid3x3, roads: Route, table: Table2 };
const types = { boundary: '研究边界', raster: '土地覆被', roads: '道路线', table: '指标表' };
const unitSize = (n: number) =>
  n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
type HistoryRow = {
  legacy?: boolean;
  progress: number;
  id: string;
  binding: Binding;
  status: string;
  date: string;
};
type Catalog = { assets: Asset[]; runs: HistoryRow[] };
const fill = (b?: Partial<Binding>) => ({ ...defaults, ...b });
async function api(url: string, init?: RequestInit) {
  const response = await fetch('/api/research/' + url, { cache: 'no-store', ...init });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || '操作失败');
  return result;
}
function describe(a: Asset) {
  return [
    types[a.kind],
    a.count ? a.count.toLocaleString() + ' 条' : a.resolution ? a.resolution + ' m' : a.year,
    a.crs,
    unitSize(a.bytes),
  ]
    .filter(Boolean)
    .join(' · ');
}
const find = (a: Asset, ...names: string[]) =>
  a.fields.find((f) => names.some((n) => n.toLowerCase() === f.toLowerCase())) || '';
const auto = (a: Asset): Partial<Binding> => {
  if (a.kind === 'boundary')
    return {
      boundary: a.id,
      code: find(a, 'code', 'id', '街镇代码', '编码', 'adcode'),
      name: find(a, 'name', '名称', '街镇'),
      county: find(a, 'county', '区县', '县区'),
    };
  if (a.kind === 'roads') return { roads: a.id, major: find(a, 'major', '国省道', 'is_major') };
  if (a.kind === 'table')
    return {
      table: a.id,
      mode: 'join',
      generic:
        a.fields.length !== 7 || !metrics.every((k) => find(a, k, fields[k][0], fields[k].join(' / '))),
      mapping: {
        key: find(a, 'code', 'id', '街镇代码', '编码', 'adcode'),
        ...Object.fromEntries(metrics.map((k) => [k, find(a, k, fields[k][0], fields[k].join(' / '))])),
      },
    };
  return {};
};
function Select({
  label,
  value,
  options,
  onChange,
  optional,
}: {
  label: string;
  value: string;
  options: (string | Asset)[];
  onChange: (s: string) => void;
  optional?: boolean;
}) {
  return (
    <label>
      <span>{label}</span>
      <select
        aria-label={label}
        value={value || ''}
        required={!optional}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">{optional ? '不指定' : '请选择'}</option>
        {options.map((v) =>
          typeof v === 'string' ? (
            <option key={v}>{v}</option>
          ) : (
            <option key={v.id} value={v.id}>
              {v.name}
              {v.builtin ? '' : ' · v' + v.version}
            </option>
          ),
        )}
      </select>
    </label>
  );
}
type Count = { count: number; examples: string[] };
type Match = {
  ok: boolean;
  matched: number;
  total: number;
  records: number;
  blank: number;
  missing: Count;
  extra: Count;
  repeated: Count;
};
function MatchPreview({ query }: { query: string }) {
  const [state, set] = useState<{ query: string; report?: Match; error?: string }>();
  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api('assets/match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: query,
        signal: controller.signal,
      })
        .then((report) => set({ query, report }))
        .catch((error) => {
          if (!controller.signal.aborted) set({ query, error: error.message });
        });
    }, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);
  if (!query) return <p>选择边界与匹配编码后可预览关联情况。</p>;
  if (state?.query !== query) return <p>正在核对全部编码…</p>;
  const r = state.report;
  if (!r) return <p role="alert">{state.error}</p>;
  return (
    <div className="lib-match" data-ok={r.ok} aria-live="polite">
      <div className="rs-row">
        <strong>
          唯一匹配 {r.matched} / {r.total} 个单元
        </strong>
        <b>{((100 * r.matched) / r.total).toFixed(1)}%</b>
      </div>
      <progress max={r.total} value={r.matched} />
      {r.ok ? (
        '编码一一对应，可挂接 ' + r.records + ' 行指标'
      ) : (
        <>
          {(['missing', 'extra', 'repeated'] as const).map((k, i) =>
            r[k].count ? (
              <div key={k}>
                {['边界未匹配', '指标表多余', '编码重复'][i]} {r[k].count} · {r[k].examples.join('、')}
              </div>
            ) : null,
          )}
          {r.blank > 0 && <div>空编码 {r.blank} 行</div>}
        </>
      )}
    </div>
  );
}

export function Library({
  parent,
  initialFiles,
  initial,
  close,
  workflow = false,
  template,
}: {
  parent?: string;
  initialFiles?: File[];
  initial?: Partial<Binding>;
  close: () => void;
  workflow?: boolean;
  template?: string;
}) {
  const member = useMember();
  const [review, previewRun] = useState<Preview>();
  const headers = { 'Content-Type': 'application/json', 'X-Research-Owner': member.id };
  const urlFor = (id?: string) =>
    '?studio' +
    (id ? '&run=' + encodeURIComponent(id) : '') +
    (workflow ? '&flow' : '') +
    (template ? '&template=' + encodeURIComponent(template) : '');
  const ref = useRef<HTMLDialogElement>(null),
    input = useRef<HTMLInputElement>(null);
  const incoming = initialFiles !== undefined && initial?.mode === 'compute';
  const [local, showLocal] = useState(incoming || !!initial?.refs?.some((x) => x.id.length === 36));
  const [catalog, set] = useState<Catalog>({ assets: [], runs: [] }),
    [query, search] = useState(''),
    [history, view] = useState(false);
  const [pendingImport, setPendingImport] = useState(incoming && initialFiles.length > 0);
  const [data, update] = useState(() => (incoming ? blankForm() : fill(initial))),
    [exclude, setExclude] = useState(() => (incoming ? '' : fill(initial).excluded.join(', ')));
  const [busy, wait] = useState('正在读取本机数据…'),
    [notice, tell] = useState(''),
    [error, fail] = useState(''),
    [focus, select] = useState(''),
    [drag, hover] = useState(false);
  const { assets, runs } = catalog,
    byId = (id: string) => assets.find((a) => a.id === id),
    of = (kind: Kind) => assets.filter((a) => a.kind === kind);
  const boundary = byId(data.boundary),
    roads = byId(data.roads),
    table = byId(data.table),
    join = data.mode === 'join';
  const bound = [data.boundary, ...(join ? [data.table] : [...data.rasters, data.roads])];
  const rasterFiles = data.rasters.map(byId);
  const issues =
    join && data.generic
      ? []
      : yearIssues(data.years, join ? undefined : rasterFiles).map((issue, i) =>
          !join && !data.rasters[i] && !data.years[i] ? '' : issue,
        );
  function selectRaster(i: number, id: string) {
    const file = byId(id);
    const hints = file?.name.match(/(?<!\d)(?:18|19|20|21)\d{2}(?!\d)/g);
    const year = file?.year ?? (hints?.length === 1 ? Number(hints[0]) : 0);
    patch({
      mode: 'compute',
      rasters: data.rasters.map((v, j) => (i === j ? id : v)),
      years: data.years.map((v, j) => (i === j ? year : v)),
    });
  }
  const patch = (diff: Partial<Binding>) => {
    update((v) => ({ ...v, ...diff }));
    fail('');
  };
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    let closed = false;
    api('assets')
      .then((result) => {
        if (!closed) set(result);
      })
      .catch((e) => {
        if (!closed) fail(e.message);
      })
      .finally(() => {
        if (!closed) wait('');
      });
    return () => {
      closed = true;
      dialog.close();
    };
  }, []);
  async function upload(files: FileList | File[] | null) {
    if (!files?.length || busy) return;
    fail('');
    tell('');
    view(false);
    search('');
    let last: Asset | undefined,
      added = 0;
    const errors: string[] = [];
    for (const file of Array.from(files)) {
      wait('正在导入 ' + file.name);
      try {
        const body = new FormData();
        body.append('file', file);
        const a = await api('assets', { method: 'POST', body });
        if (!a.duplicate) added++;
        last = a;
        if (files === initialFiles && a.kind !== 'raster') bindAsset(a);
        set((s) => ({ ...s, assets: [a, ...s.assets.filter((t) => t.id !== a.id)] }));
      } catch (e) {
        errors.push(file.name + ' · ' + String(e instanceof Error ? e.message : e));
      }
    }
    if (last) {
      showLocal(true);
      select(last.id);
      tell(
        '新增 ' +
          added +
          ' 份，复用 ' +
          (files.length - errors.length - added) +
          ' 份。' +
          (files === initialFiles && initial?.mode === 'compute'
            ? '请按实际年份选择三期栅格。'
            : '选择数据绑定到右侧。'),
      );
    }
    fail(errors.join(' / '));
    wait('');
    if (input.current) input.current.value = '';
  }
  const imported = useRef(false);
  useEffect(() => {
    if (!busy && !incoming && initialFiles?.length && !imported.current) {
      imported.current = true;
      void upload(initialFiles);
    }
  });
  function bindAsset(a: Asset) {
    patch({
      ...auto(a),
      ...(a.kind === 'boundary'
        ? { title: a.builtin ? '潍坊市' : a.name.replace(/\.[^.]+$/, '').slice(0, 64) }
        : {}),
    });
  }
  async function launch() {
    if (!review || busy) return;
    wait('正在启动…');
    fail('');
    try {
      const result = await api('run', {
        method: 'POST',
        headers,
        body: JSON.stringify({ confirmation: review.id }),
      });
      location.assign(urlFor(result.runId) + '&receipt');
    } catch (e) {
      fail(e instanceof Error ? e.message : '启动请求异常，请核实状态。');
      wait('');
    }
  }
  async function run() {
    if (issues.some(Boolean)) return fail(issues.filter(Boolean).join(' '));
    wait('正在核对输入…');
    fail('');
    tell('');
    try {
      const excluded = exclude.trim() ? exclude.split(/[,，]/).map((s) => (s.trim() ? Number(s) : NaN)) : [];
      if (!join && excluded.some((v) => !Number.isInteger(v))) throw Error('请用逗号分隔排除类别');
      const result = await api(join ? 'run' : 'run/preview', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          parent,
          binding: {
            ...data,
            excluded,
            digests: Object.fromEntries(bound.map((id) => [id, byId(id)?.digest])),
          },
        }),
      });
      if (join) location.assign(urlFor(result.runId));
      else {
        previewRun(result);
        wait('');
      }
    } catch (e) {
      fail(e instanceof Error ? e.message : '运行失败');
      wait('');
    }
  }
  const preview =
    join && boundary && table && data.code && data.mapping.key
      ? JSON.stringify({
          boundary: boundary.id,
          table: table.id,
          code: data.code,
          key: data.mapping.key,
          digests: { [boundary.id]: boundary.digest, [table.id]: table.digest },
        })
      : '';
  const chosen = byId(focus);
  const builtin = !local;
  const filtered = assets.filter(
    (a) =>
      !!a.builtin === builtin &&
      [a.name, types[a.kind], ...a.fields].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  );
  const ready = bound.filter((id) => byId(id)).length;
  const hasBuiltin = bound.some((id) => byId(id)?.builtin);
  return (
    <dialog
      ref={ref}
      className="lib"
      onCancel={(e) => {
        if (busy && review) e.preventDefault();
        else close();
      }}
      aria-label="数据集库"
    >
      <header>
        <strong>数据集库</strong>
        <span>本机研究空间</span>
        <button
          disabled={!!busy}
          onClick={() => {
            previewRun(undefined);
            view(!history);
            fail('');
          }}
        >
          {history ? <>返回绑定</> : <>运行记录</>}
        </button>
        <button disabled={!!busy && !!review} onClick={close} title="关闭数据集库">
          <X />
        </button>
      </header>
      {review ? (
        <ReviewMeasurement
          review={review}
          busy={busy}
          error={error}
          start={launch}
          back={() => {
            previewRun(undefined);
            fail('');
          }}
          receipt={urlFor(review.id) + '&receipt'}
        />
      ) : history ? (
        <div className="lib-history rs-scroll">
          <h3>最近的分析</h3>
          <a href="?studio&example">
            打开内置潍坊案例 <ArrowRight />
          </a>
          {!runs.length && <p>尚未从数据集库发起运行</p>}
          {runs.map((r) => (
            <a key={r.id} href={urlFor(r.id) + (r.legacy || r.binding.measurement ? '&receipt' : '')}>
              <b>
                {r.binding.title} <code>{r.id.slice(0, 8)}</code>
              </b>
              <span>
                {r.binding.mode === 'spatial'
                  ? '空间测度'
                  : r.binding.mode === 'region'
                    ? '区域统计'
                    : r.binding.mode === 'join'
                      ? '指标挂接'
                      : '形态计算'}
                {r.binding.years && ' · ' + r.binding.years[0] + ' — ' + r.binding.years[2]}
              </span>
              <small>
                {new Date(r.date).toLocaleString()} ·{' '}
                {r.status === 'succeeded'
                  ? '已完成'
                  : r.status === 'running'
                    ? '运行中 ' + r.progress + '%'
                    : r.status === 'cancelled'
                      ? '已取消'
                      : '失败'}
              </small>
              <ArrowRight />
            </a>
          ))}
        </div>
      ) : (
        <div className="lib-grid">
          <div className="lib-files">
            <div
              className="lib-drop"
              data-drag={drag}
              onDragOver={(e) => {
                e.preventDefault();
                hover(true);
              }}
              onDragLeave={() => hover(false)}
              onDrop={(e) => {
                e.preventDefault();
                hover(false);
                void upload(e.dataTransfer.files);
              }}
            >
              <input
                ref={input}
                type="file"
                accept=".geojson,.json,.tiff,.tif,.csv"
                hidden
                multiple
                onChange={(e) => void upload(e.target.files)}
              />
              <button disabled={!!busy} onClick={() => input.current?.click()}>
                <UploadCloud /> 导入文件或拖放至此
              </button>
              <small>GeoJSON · GeoTIFF · CSV</small>
            </div>
            {pendingImport && (
              <section className="mg-incoming">
                <strong>上一步选了 {initialFiles?.length} 份文件</strong>
                <p>{initialFiles?.map((f) => f.name).join('、')}</p>
                <p>确认后保存到个人数据集库。道路要有国省道标识，三期影像请核对年份再绑定。</p>
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={() => {
                    setPendingImport(false);
                    void upload(initialFiles ?? null);
                  }}
                >
                  确认导入这些文件
                </button>
                <button type="button" disabled={!!busy} onClick={() => setPendingImport(false)}>
                  跳过
                </button>
              </section>
            )}
            <div className="lib-search">
              <Search />
              <input
                placeholder="在当前分类查找名称、类型或字段"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
              <small>{assets.length}</small>
            </div>
            <div className="rs-seg lib-switch">
              <button className={!local ? 'on' : ''} onClick={() => showLocal(false)}>
                内置数据 · {assets.filter((a) => a.builtin).length}
              </button>
              <button className={local ? 'on' : ''} onClick={() => showLocal(true)}>
                我的数据 · {assets.filter((a) => !a.builtin).length}
              </button>
            </div>
            <div className="rs-scroll lib-list" key={String(local)}>
              <section>
                {query && !filtered.length && <p>本分类暂无匹配结果</p>}
                {!builtin && !assets.some((a) => !a.builtin) && <p>导入后可查看字段、版本和空间范围</p>}
                {filtered.map((a) => {
                  const Icon = icons[a.kind];
                  return (
                    <div key={a.id}>
                      <button
                        className={'lib-row ' + a.kind + (a.id === focus ? ' selected' : '')}
                        onClick={() => select(a.id === focus ? '' : a.id)}
                      >
                        <Icon />
                        <span>
                          {a.name}
                          <small>{describe(a)}</small>
                        </span>
                        {bound.includes(a.id) ? <Check /> : <small>v{a.version}</small>}
                      </button>
                      {chosen === a && (
                        <div className="lib-info">
                          <small>
                            v{a.version} · SHA-256 {a.digest.slice(0, 12)}
                          </small>
                          {a.width && (
                            <p>
                              {a.width} × {a.height} 像元
                            </p>
                          )}
                          {a.bounds && <p>范围 {a.bounds.map((v) => v.toFixed(4)).join(' / ')}</p>}
                          {a.sample && (
                            <div className="rs-scroll">
                              <table>
                                <thead>
                                  <tr>
                                    {Object.keys(a.sample[0]).map((k) => (
                                      <th key={k}>{k}</th>
                                    ))}
                                  </tr>
                                </thead>
                                <tbody>
                                  {a.sample.map((row, i) => (
                                    <tr key={i}>
                                      {Object.entries(row).map(([k, v]) => (
                                        <td key={k}>{v}</td>
                                      ))}
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                          {a.kind === 'raster' ? (
                            <div>
                              {['基期', '中期', '末期'].map((s, i) => (
                                <button key={i} onClick={() => selectRaster(i, a.id)}>
                                  {s}
                                </button>
                              ))}
                            </div>
                          ) : (
                            <button
                              onClick={() => {
                                bindAsset(a);
                                if (a.kind === 'roads') patch({ mode: 'compute' });
                              }}
                            >
                              绑定{types[a.kind]} <ArrowRight />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </section>
            </div>
          </div>
          <form
            className="lib-form"
            onSubmit={(e) => {
              e.preventDefault();
              void run();
            }}
          >
            <div className="rs-scroll lib-scroll">
              <div className="rs-row">
                <h3>{join ? '属性挂接' : '形态测度 · 固定六项'}</h3>
                <small>
                  {issues.some(Boolean) ? '请核对时期与栅格' : ready + ' / ' + bound.length + ' 份数据已选'}
                </small>
              </div>
              <div className="rs-seg">
                <button
                  type="button"
                  className={!join ? 'on' : ''}
                  onClick={() => patch({ mode: 'compute' })}
                >
                  源数据计算
                </button>
                <button type="button" className={join ? 'on' : ''} onClick={() => patch({ mode: 'join' })}>
                  CSV 指标挂接
                </button>
              </div>
              {!join && (
                <div className="mg-library">
                  <div className="mg-buttons">
                    <PracticeButton mode="morphology" />
                    {hasBuiltin && (
                      <button
                        type="button"
                        disabled={!!busy}
                        onClick={() => {
                          update(blankForm());
                          showLocal(true);
                          select('');
                          search('');
                          fail('');
                          tell('已清空当前绑定。导入文件后，逐项选择对应数据。');
                          setExclude('');
                        }}
                      >
                        改用自己的数据
                      </button>
                    )}
                  </div>
                  <p>选好区域边界、三期土地覆被和道路，再预览重算范围。只需个别指标可用「空间测度」。</p>
                  <FormNotes />
                  <SixTerms />
                  {hasBuiltin && (
                    <p className="mg-warning">
                      当前含潍坊内置数据。
                      {bound.some((id) => byId(id) && !byId(id)?.builtin)
                        ? '已混用个人文件，请核对范围。'
                        : '如要练习，请载入模拟数据。'}
                    </p>
                  )}
                </div>
              )}
              <label>
                <span>研究区名称</span>
                <input
                  required
                  maxLength={64}
                  value={data.title}
                  onChange={(e) => patch({ title: e.target.value })}
                />
              </label>
              <h4>研究单元</h4>
              <Select
                label="边界面"
                options={of('boundary')}
                value={data.boundary}
                onChange={(id) => (id ? bindAsset(byId(id)!) : patch({ boundary: '' }))}
              />
              {boundary && !boundary.builtin && (
                <div className="lib-columns">
                  {(['code', 'name', 'county'] as const).map((k, i) => (
                    <Select
                      key={k}
                      label={['唯一编码', '单元名称', '所属区县'][i]}
                      value={data[k]}
                      optional={i === 2}
                      options={boundary.fields}
                      onChange={(v) => patch({ [k]: v })}
                    />
                  ))}
                </div>
              )}
              {!(join && data.generic) && (
                <>
                  <h4>
                    {join ? '指标时期' : '土地覆被'} <small>年份从早到晚</small>
                  </h4>
                  {data.years.map((year, i) => (
                    <div className="lib-year" key={i}>
                      <label>
                        <span>{['基期', '中期', '末期'][i]}</span>
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={4}
                          aria-label={stages[i] + '年份'}
                          aria-invalid={!!issues[i]}
                          aria-describedby={'lib-year-note-' + i}
                          required
                          value={year || ''}
                          onChange={(e) =>
                            patch({
                              years: data.years.map((v, j) =>
                                i === j ? Number(e.target.value.replace(/\D/g, '')) : v,
                              ),
                            })
                          }
                        />
                      </label>
                      {!join && (
                        <Select
                          label={['基期栅格', '中期栅格', '末期栅格'][i]}
                          options={of('raster')}
                          value={data.rasters[i]}
                          onChange={(v) => selectRaster(i, v)}
                        />
                      )}
                      <small id={'lib-year-note-' + i} role={issues[i] ? 'alert' : undefined}>
                        {issues[i] ||
                          (!join && rasterFiles[i] && !rasterFiles[i]?.year
                            ? '无年份元数据，请对照原文件核实填写。'
                            : '')}
                      </small>
                    </div>
                  ))}
                </>
              )}
              {join ? (
                <>
                  <h4>属性绑定</h4>
                  <Select
                    label="指标表"
                    value={data.table}
                    options={of('table')}
                    onChange={(id) => (id ? bindAsset(byId(id)!) : patch({ table: '' }))}
                  />
                  <div className="rs-seg">
                    <button
                      type="button"
                      className={data.generic ? 'on' : ''}
                      onClick={() => patch({ generic: true })}
                    >
                      通用字段
                    </button>
                    <button
                      type="button"
                      className={!data.generic ? 'on' : ''}
                      onClick={() => patch({ generic: false })}
                    >
                      六项形态指标
                    </button>
                  </div>
                  {data.generic ? (
                    <p>
                      按编码一一挂接，自动识别数值和类别。
                      {table && '共 ' + (table.fields.length - 1) + ' 个属性列。'}
                    </p>
                  ) : (
                    <p>
                      按编码一一对应。六项指标单位与工作台一致，保留编码前导零。{' '}
                      <a
                        style={{ color: 'var(--accent)' }}
                        download="形态指标模板.csv"
                        href={
                          'data:text/csv;charset=utf-8,' +
                          encodeURIComponent(
                            '\uFEFF街镇代码,' + metrics.map((m) => fields[m].join(' / ')).join(',') + '\r\n',
                          )
                        }
                      >
                        下载 CSV 表头
                      </a>
                    </p>
                  )}
                  {table &&
                    (data.generic ? ['key'] : ['key', ...metrics]).map((k) => (
                      <Select
                        key={k}
                        label={k === 'key' ? '匹配编码' : fields[k as keyof typeof fields].join(' / ')}
                        value={data.mapping[k]}
                        options={table.fields}
                        onChange={(v) => patch({ mapping: { ...data.mapping, [k]: v } })}
                      />
                    ))}
                </>
              ) : (
                <>
                  <div className="lib-columns">
                    <label>
                      <span>建成类别</span>
                      <input
                        type="number"
                        required
                        value={Number.isFinite(data.built) ? data.built : ''}
                        placeholder="查图例填写"
                        onChange={(e) => patch({ built: e.target.valueAsNumber })}
                      />
                    </label>
                    <label>
                      <span>排除类别</span>
                      <input value={exclude} onChange={(e) => setExclude(e.target.value)} />
                    </label>
                  </div>
                  <h4>道路网络</h4>
                  <Select
                    label="车行道路"
                    options={of('roads')}
                    value={data.roads}
                    onChange={(id) => (id ? bindAsset(byId(id)!) : patch({ roads: '' }))}
                  />
                  {roads && !roads.builtin && (
                    <Select
                      label="国省道标识"
                      value={data.major}
                      options={roads.fields}
                      onChange={(v) => patch({ major: v })}
                    />
                  )}
                  <p>
                    矢量使用 WGS84 经纬度。三期单波段栅格使用同一米制网格。国省道标识为 1 或 true，其他道路为
                    0 或 false。
                  </p>
                </>
              )}
            </div>
            <footer>
              {join && <MatchPreview query={preview} />}
              {(error || busy || (!join && notice)) && (
                <p role={error ? 'alert' : 'status'}>{error || busy || notice}</p>
              )}
              <button
                type="button"
                disabled={!!busy}
                onClick={() => {
                  setPendingImport(false);
                  update(defaults);
                  showLocal(false);
                  search('');
                  select('');
                  setExclude('0, 10');
                  fail('');
                  tell('');
                }}
              >
                恢复内置
              </button>
              <button
                className="rs-primary"
                type="submit"
                disabled={!!busy || ready !== bound.length || issues.some(Boolean)}
              >
                {busy && <LoaderCircle />}
                {join ? '核对并挂接指标' : '预览重算范围'}
              </button>
            </footer>
          </form>
        </div>
      )}
    </dialog>
  );
}
