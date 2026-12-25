import { useState, useEffect } from 'react';
import { api, parseFile, runUrl, type Upload } from './regions/data';
import { Modal } from './regions/Setup';
import type { Binding } from './Library';
import type { DataField } from './pivot';
import './events.css';
type Report = {
  total: number;
  matched: number;
  events: number;
  linked: number;
  exact: number;
  partial: number;
  ambiguous: number;
  issues: { row: number; id: string; place: string; status: string; parent?: string }[];
  rollup?: { code: string; records: number; events: number }[];
  bias?: { cut: number; highLinked: number; highMissed: number; unlocated: number };
  compare?: {
    scale: string;
    label: string;
    n: number;
    active: number;
    links: number;
    spearman: number | null;
  }[];
  group?: {
    n: number;
    area: number;
    allArea: number;
    links: number;
    distinct: number;
    density: number;
    areaShare: number;
    linkShare: number;
    road: number[];
    base: number[];
  };
};
const pct = (a: number, b: number) => (b ? ((100 * a) / b).toFixed(1) + '%' : '—');
const fmt = (v: number | null) => v?.toFixed(2) ?? '—';
function Results({ r }: { r: Report }) {
  const b = r.bias,
    miss = r.events - r.linked;
  function download() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' }));
    a.download = '事件匹配审计.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  return (
    <section className="ev-results">
      <div className="ev-score">
        <span>
          命中记录{' '}
          <b>
            {r.matched} / {r.total}
          </b>{' '}
          {pct(r.matched, r.total)}
        </span>
        <span>
          事件覆盖{' '}
          <b>
            {r.linked} / {r.events}
          </b>{' '}
          {pct(r.linked, r.events)}
        </span>
      </div>
      <small>
        精确 {r.exact} · 规范化 {r.matched - r.exact} · 歧义 {r.ambiguous} · 部分命中事件 {r.partial}
      </small>
      {b && (
        <p>
          未命中的 {miss} 个事件中，{b.highMissed} 个（{pct(b.highMissed, miss)}）涉及高
          {r.compare ? '路网街镇' : '值上级区域'}。已命中组为 {b.highLinked} / {r.linked}（
          {pct(b.highLinked, r.linked)}）。
          <br />
          <small>
            上级指标正值三分位 &gt; {b.cut}，按事件全部行判定至少一次涉及。上级指标缺失 {b.unlocated} 行。
          </small>
        </p>
      )}
      {r.rollup && !r.compare && (
        <details>
          <summary>按已匹配行上卷 · {r.rollup.length} 个上级单元</summary>
          <div className="ev-list">
            <table>
              <thead>
                <tr>
                  <th>上级编码</th>
                  <th>命中记录</th>
                  <th>重新去重事件</th>
                </tr>
              </thead>
              <tbody>
                {r.rollup.map((h) => (
                  <tr key={h.code}>
                    <td>{h.code}</td>
                    <td>{h.records}</td>
                    <td>{h.events}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
      <details>
        <summary>核查清单 · {r.issues.length} 行</summary>
        <div className="ev-list">
          <table>
            <thead>
              <tr>
                <th>序号</th>
                <th>事件键</th>
                <th>位置</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              {r.issues.slice(0, 200).map((h) => (
                <tr key={h.row}>
                  <td>{h.row}</td>
                  <td>{h.id || '—'}</td>
                  <td>{h.place}</td>
                  <td>{h.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <small>按数据行编号，最多预览 200 条。</small> <button onClick={download}>下载完整报告</button>
      </details>
    </section>
  );
}
type Source = { id: string; title: string; fields: DataField[] };
export function EventJoin({
  id,
  fields,
  sources,
  close,
}: {
  id: string;
  fields: DataField[];
  sources?: Source[];
  close: () => void;
}) {
  const [availableSources, store] = useState<Source[]>([]);
  useEffect(() => {
    if (!sources)
      api<{ sources: Source[] }>('/projects/' + id)
        .then((m) => store(m.sources))
        .catch((e) => fail(e.message));
  }, [id, sources]);
  const choices = sources ?? availableSources;
  const [file, load] = useState<Upload>(),
    [event, key] = useState(''),
    [code, link] = useState(''),
    [byName, by] = useState(false);
  const [levels, set] = useState([{ column: '', field: 'name' }]),
    [parent, setParent] = useState(''),
    [parentRun, run] = useState(''),
    [parentMetric, metric] = useState('');
  const [report, show] = useState<Report>(),
    [error, fail] = useState(''),
    [busy, wait] = useState(false);
  const columns = file?.columns.map((k) => <option key={k}>{k}</option>);
  const available = [
    { key: 'name', label: '单元名称' },
    { key: 'county', label: '区县' },
    { key: 'town', label: '街镇' },
    ...fields.filter((f) => f.type === 'category'),
  ];
  async function go(preview: boolean) {
    if (!file) return;
    wait(true);
    fail('');
    try {
      const data = new FormData();
      data.append('csv', file.file);
      data.append(
        'config',
        JSON.stringify({
          kind: 'events',
          name: file.file.name,
          preview,
          mapping: { event, code: byName ? '' : code, levels, parent },
          parentRun,
          parentMetric,
        }),
      );
      const res = await api<Report & { runId: string }>('/projects/' + id, data);
      if (preview) show(res);
      else location.assign(runUrl(res.runId) + '&data');
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <Modal title="一对多事件挂接" close={close}>
      <main className="pr-body ev-body">
        <fieldset disabled={busy} onChange={() => show(undefined)}>
          <input
            aria-label="上传事件 CSV"
            type="file"
            accept=".csv"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              load(undefined);
              fail('');
              try {
                const u = await parseFile(f, 'population');
                load(u);
                key(u.columns.find((k) => /^(project_key|key|事件编号|event_id)$/i.test(k)) ?? '');
                link(u.columns.find((k) => /^(code|unit_id|单元编码)$/i.test(k)) ?? '');
                setParent('');
                set([{ column: '', field: 'name' }]);
              } catch (err) {
                fail((err as Error).message);
              }
            }}
          />
          {file && (
            <>
              <div className="rg-pair">
                <label>
                  事件主键
                  <select value={event} onChange={(e) => key(e.target.value)}>
                    <option value="">选择编号列</option>
                    {columns}
                  </select>
                </label>
                <label>
                  匹配方式
                  <select value={byName ? 'name' : 'code'} onChange={(e) => by(e.target.value === 'name')}>
                    <option value="code">单元编码</option>
                    <option value="name">分级地名</option>
                  </select>
                </label>
              </div>
              {byName ? (
                <>
                  {levels.map((l, i) => (
                    <div className="rg-pair" key={i}>
                      <select
                        aria-label={'地名列' + i}
                        value={l.column}
                        onChange={(e) =>
                          set(levels.map((a, j) => (j === i ? { ...a, column: e.target.value } : a)))
                        }
                      >
                        <option value="">事件表地名列</option>
                        {columns}
                      </select>
                      <select
                        aria-label={'单元字段' + i}
                        value={l.field}
                        onChange={(e) =>
                          set(levels.map((a, j) => (j === i ? { ...a, field: e.target.value } : a)))
                        }
                      >
                        {available.map((f) => (
                          <option value={f.key} key={f.key}>
                            {f.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                  <div>
                    <button
                      disabled={levels.length >= 5}
                      onClick={() => set([...levels, { column: '', field: 'name' }])}
                    >
                      ＋ 增加上级限定
                    </button>{' '}
                    <button disabled={levels.length === 1} onClick={() => set(levels.slice(0, -1))}>
                      移除末行
                    </button>
                  </div>
                  <small>先核对全部层级，组织后缀仅在原名未命中时归一。重名歧义不自动指派。</small>
                </>
              ) : (
                <label>
                  单元编码列
                  <select value={code} onChange={(e) => link(e.target.value)}>
                    <option value="">选择单元编码</option>
                    {columns}
                  </select>
                </label>
              )}
              <label>
                上级区域偏差检查
                <select value={parent} onChange={(e) => setParent(e.target.value)}>
                  <option value="">无上级编码，仅核查命中情况</option>
                  {columns}
                </select>
              </label>
              {parent && (
                <div className="rg-pair">
                  <select
                    value={parentRun}
                    onChange={(e) => {
                      run(e.target.value);
                      metric('');
                    }}
                  >
                    <option value="">上级研究</option>
                    {choices.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.title} · {s.id.slice(0, 5)}
                      </option>
                    ))}
                  </select>
                  <select value={parentMetric} onChange={(e) => metric(e.target.value)}>
                    <option value="">上级指标</option>
                    {choices
                      .find((s) => s.id === parentRun)
                      ?.fields.filter((f) => f.type === 'number')
                      .map((f) => (
                        <option key={f.key} value={f.key}>
                          {f.label}
                        </option>
                      ))}
                  </select>
                </div>
              )}
            </>
          )}
        </fieldset>
        {report && <Results r={report} />}
        {error && <p role="alert">{error}</p>}
      </main>
      <footer>
        <button disabled={!file || busy} onClick={() => go(true)}>
          核查匹配
        </button>
        <button className="rg-action" disabled={!report?.matched || busy} onClick={() => go(false)}>
          追加到新版本
        </button>
      </footer>
    </Modal>
  );
}
export function Audits({ id, binding: b }: { id: string; binding?: Binding }) {
  const [open, show] = useState(''),
    [report, set] = useState<Report>(),
    [error, fail] = useState(''),
    [busy, wait] = useState(false);
  const [year, choose] = useState(b?.year ?? 2020);
  useEffect(() => {
    if (!open) return;
    let live = true;
    api<Report>('/projects/' + id + '/audit/' + open)
      .then((r) => {
        if (live) set(r);
      })
      .catch((e) => {
        if (live) fail(e.message);
      });
    return () => {
      live = false;
    };
  }, [id, open]);
  async function navigate(scale: string, target = year) {
    wait(true);
    fail('');
    try {
      const result = await api<{ runId: string }>('/weifang', { year: target, scale });
      location.assign(runUrl(result.runId) + '&data');
    } catch (e) {
      fail((e as Error).message);
      wait(false);
    }
  }
  const g = report?.group;
  return (
    <>
      {Object.keys(b?.audits ?? {}).map((k) => (
        <button
          className="ev-open"
          key={k}
          onClick={() => {
            set(undefined);
            show(k);
            fail('');
          }}
        >
          {b?.reference && k === 'extra_0000000000000018'
            ? '双尺度对照与匹配审计'
            : (b?.fields?.find((f) => f.key === k)?.label ?? '事件') + ' · 匹配审计'}{' '}
          ↗
        </button>
      ))}
      {open && (
        <Modal
          title={report?.compare ? '潍坊征地 · ' + b?.year + ' 年村级匹配审计' : '事件匹配审计'}
          close={() => show('')}
        >
          <main className="ev-body">
            {!report && !error && '读取核查记录…'}
            {report && <Results r={report} />}
            {report?.compare && g && (
              <>
                <h3>路网密度与批次密度</h3>
                <table>
                  <thead>
                    <tr>
                      <th>尺度与样本</th>
                      <th>单元</th>
                      <th>有关联</th>
                      <th>关联次数</th>
                      <th>Spearman ρ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.compare.map((r) => (
                      <tr key={r.scale} className={r.scale === b?.scale ? 'ev-active' : ''}>
                        <td>
                          <button disabled={busy} onClick={() => navigate(r.scale, b?.year)}>
                            {r.label} ↗
                          </button>
                        </td>
                        <td>{r.n.toLocaleString()}</td>
                        <td>{r.active}</td>
                        <td>{r.links}</td>
                        <td>
                          <b>{r.spearman?.toFixed(3) ?? '—'}</b>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <small>同源仅用落村行，在各级单元内重新去重。两项密度共用面积分母。</small>
                <h3>高路网 × 高建成村居 · {g.n.toLocaleString()} 个</h3>
                <div className="ev-score">
                  <span>
                    参考面积 <b>{fmt(g.areaShare)}%</b> {fmt(g.area)} km²
                  </span>
                  <span>
                    关联份额 <b>{fmt(g.linkShare)}%</b> {g.links} 次 · {g.distinct} 批
                  </span>
                </div>
                <p>
                  每百 km² 关联 <b>{fmt(g.density)}</b> 次 · 路网 &gt; {g.road[1]} km/km²，建成 &gt;{' '}
                  {g.base[1]}%
                </p>
                <small>参考面与道路跨年共用。零关联不代表未征地，参考面积不代表征收面积。</small>
              </>
            )}
            {error && <p role="alert">{error}</p>}
          </main>
          {report?.compare && (
            <footer>
              切换年度
              <select value={year} onChange={(e) => choose(+e.target.value)}>
                {Array.from({ length: 11 }, (_, i) => (
                  <option key={i}>{2016 + i}</option>
                ))}
              </select>
              <button className="rg-action" disabled={busy} onClick={() => navigate(b?.scale ?? 'village')}>
                {busy ? '加载中…' : '打开该年度'}
              </button>
            </footer>
          )}
        </Modal>
      )}
    </>
  );
}
