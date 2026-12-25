import { useEffect, useState } from 'react';
import { api, runUrl } from './data';
import { Modal } from './Setup';
import type { DataField } from '../pivot';

type Options = { field: string; contiguity: 'queen' | 'rook'; permutations: number; seed: number };
type Local = {
  id: string;
  name: string;
  value: number;
  i: number;
  expected_i: number;
  z: number;
  lag_z: number;
  neighbor_count: number;
  p: number | null;
  quadrant: string | null;
  bh: number | null;
};
type Result = {
  field: DataField;
  algorithm_version: string;
  global_i: number;
  global_expected_i: number;
  global_p: number | null;
  s0: number;
  excluded_value_ids: string[];
  local: Local[];
};
export type Study = { id: string; runId: string; options: Options; result: Result };

async function request<T>(url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch('/api/research/moran-study/' + url, {
    method: body ? 'POST' : 'GET',
    signal,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({ error: '服务器返回格式错误' }));
  if (!res.ok) throw Error(data.error || '空间统计失败');
  return data;
}
const fmt = (value: number | null | undefined) => (value == null ? '—' : value.toFixed(4));
function download(study: Study, topic: Topic) {
  const { result } = study;
  const cell = (v: unknown) => {
    let s = v == null ? '' : String(v);
    if (typeof v === 'string' && /^[=+@\-\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  };
  const rows: unknown[][] = [
    [
      'id',
      '名称',
      result.field.label,
      '局部 I',
      '期望 I',
      'z',
      '空间滞后 z',
      '邻居数',
      '置换 p',
      '象限',
      'BH 校正 p',
      '集聚类型',
      '校正规则',
      'α',
      '邻接',
      '置换次数',
      '随机种子',
    ],
    ...result.local.map((r) => [
      r.id,
      r.name,
      r.value,
      r.i,
      r.expected_i,
      r.z,
      r.lag_z,
      r.neighbor_count,
      r.p,
      r.quadrant,
      r.bh,
      topic.clusters[r.id],
      topic.correction,
      topic.alpha,
      study.options.contiguity,
      study.options.permutations,
      study.options.seed,
    ]),
  ];
  const blob = new Blob(['\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n')], {
    type: 'text/csv;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'moran-lisa-' + study.id + '.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export type Topic = {
  field?: string;
  weights?: string;
  clusters: Record<string, string>;
  label: string;
  I?: number;
  p?: number | null;
  alpha?: number;
  correction?: string;
  permutations?: number;
  save?: () => Promise<void>;
};

export function MoranStudy({
  runId,
  close,
  preview,
}: {
  runId: string;
  close: () => void;
  preview?: (t: Topic) => void;
}) {
  const [alpha, level] = useState(0.05),
    [correction, correct] = useState('raw');

  const [fields, setFields] = useState<DataField[]>([]);
  const [count, setCount] = useState(0);
  const [options, setOptions] = useState<Options>({
    field: '',
    contiguity: 'queen',
    permutations: 199,
    seed: 42,
  });
  const [study, setStudy] = useState<Study>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [page, setPage] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setFields([]);
    setStudy(undefined);
    setError('');
    setPage(0);
    request<{ fields: DataField[]; count: number }>(runId, undefined, controller.signal)
      .then((data) => {
        setFields(data.fields);
        setCount(data.count);
        setOptions((o) => ({ ...o, field: data.fields[0]?.key ?? '' }));
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [runId]);
  async function calculate() {
    setBusy(true);
    setError('');
    try {
      const next = await request<Study>(runId, options);
      setStudy(next);
      setPage(0);
    } catch (e) {
      setError(e instanceof Error ? e.message : '计算失败');
    } finally {
      setBusy(false);
    }
  }
  const result = study?.result;
  function topic(s: Study): Topic {
    const clusters = Object.fromEntries(
      s.result.local.map((r) => {
        const p = correction === 'bh' ? r.bh : r.p;
        return [
          r.id,
          !r.neighbor_count
            ? '孤岛'
            : p == null
              ? '未检验'
              : p <= alpha && r.quadrant
                ? r.quadrant
                : '不显著',
        ];
      }),
    );
    return {
      clusters,
      label: s.result.field.label,
      field: s.options.field,
      weights: s.options.contiguity,
      I: s.result.global_i,
      p: s.result.global_p,
      alpha,
      correction,
      permutations: s.options.permutations,
      save: async () => {
        const next = await api<{ runId: string }>('/projects/' + runId, {
          kind: 'lisa',
          study: s.id,
          alpha,
          correction,
        });
        location.assign(runUrl(next.runId) + '&data&lisa');
      },
    };
  }
  const active =
    study && Object.entries(study.options).every(([k, v]) => options[k as keyof Options] === v)
      ? topic(study)
      : undefined;
  const m = active ? (result?.local.filter((x) => x.p != null).length ?? count) : count;
  return (
    <Modal title="空间集聚 · Moran / LISA" close={close}>
      <main>
        <form
          className="pr-study"
          onSubmit={(e) => {
            e.preventDefault();
            void calculate();
          }}
        >
          <div className="rg-pair">
            <label className="rg-field">
              数值字段
              <select
                required
                value={options.field}
                disabled={busy}
                onChange={(e) => setOptions({ ...options, field: e.target.value })}
              >
                {!fields.length && <option value="">无数值字段</option>}
                {fields.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label}
                    {f.unit ? ' · ' + f.unit : ''}
                  </option>
                ))}
              </select>
            </label>
            <label className="rg-field">
              邻接方法
              <select
                value={options.contiguity}
                disabled={busy}
                onChange={(e) =>
                  setOptions({ ...options, contiguity: e.target.value as Options['contiguity'] })
                }
              >
                <option value="queen">Queen · 共边或共点</option>
                <option value="rook">Rook · 共边</option>
              </select>
            </label>
          </div>
          <div className="rg-pair">
            <label className="rg-field">
              置换次数
              <input
                type="number"
                min="0"
                max="9999"
                list="perm-options"
                required
                value={options.permutations}
                disabled={busy}
                onChange={(e) => setOptions({ ...options, permutations: Number(e.target.value) })}
              />
            </label>
            <label className="rg-field">
              随机种子
              <input
                type="number"
                min="0"
                max="2147483647"
                required
                value={options.seed}
                disabled={busy}
                onChange={(e) => setOptions({ ...options, seed: Number(e.target.value) })}
              />
            </label>
          </div>
          <datalist id="perm-options">
            {[199, 999, 9999].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </datalist>
          <div className="rg-pair">
            <label className="rg-field">
              局部显著性 α
              <select value={alpha} onChange={(e) => level(+e.target.value)}>
                {[0.01, 0.05, 0.1].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
            <label className="rg-field">
              多重检验
              <select value={correction} onChange={(e) => correct(e.target.value)}>
                <option value="raw">未校正</option>
                <option value="bh">BH · FDR</option>
              </select>
            </label>
          </div>
          {correction === 'bh' &&
            m > 0 &&
            options.permutations > 0 &&
            1 / (options.permutations + 1) > alpha / m && (
              <p>
                最小伪 p 值 {(1 / (options.permutations + 1)).toPrecision(2)} 高于 BH 首个阈值{' '}
                {(alpha / m).toPrecision(2)}。少量热点可能难以检出，建议增加置换次数。
              </p>
            )}
          <button className="rg-action" type="submit" disabled={busy || !options.field}>
            {busy ? '计算中…' : '计算空间自相关'}
          </button>
          <small style={{ display: 'block', marginTop: 10 }}>
            版本全表 {count} 个单元，忽略临时选区和分支筛选。缺失值不参与计算，权重按行标准化。
          </small>
        </form>
        {error && <p role="alert">{error}</p>}
        {result && study && active && (
          <section className="pr-locals" style={{ marginTop: 18 }}>
            <h3>全局结果 · {result.field.label}</h3>
            <small>
              {study.options.contiguity === 'queen' ? 'Queen' : 'Rook'} · {study.options.permutations} 次置换
              · 种子 {study.options.seed}
            </small>
            <div className="rg-pair">
              <span>
                Moran’s I <b>{fmt(result.global_i)}</b>
              </span>
              <span>
                期望值 <b>{fmt(result.global_expected_i)}</b>
              </span>
              <span>
                置换 p <b>{fmt(result.global_p)}</b>
              </span>
              <span>
                有效单元 <b>{result.local.length}</b>
              </span>
            </div>
            <small>
              排除缺测 {result.excluded_value_ids.length} 个。显著 HH{' '}
              {Object.values(active.clusters).filter((x) => x === 'HH').length} 个 ·{' '}
              {correction === 'bh' ? 'BH 校正' : '未校正'}。
            </small>
            <h3>局部结果</h3>
            <div style={{ overflow: 'auto', maxHeight: 300 }}>
              <table style={{ width: '100%', whiteSpace: 'nowrap', fontSize: 12 }}>
                <thead>
                  <tr>
                    <th>单元</th>
                    <th>局部 I</th>
                    <th>p</th>
                    <th>邻居</th>
                    <th>象限</th>
                    <th>校正 p</th>
                    <th>集聚</th>
                  </tr>
                </thead>
                <tbody>
                  {result.local.slice(page * 50, (page + 1) * 50).map((r) => (
                    <tr key={r.id}>
                      <td>{r.name}</td>
                      <td>{fmt(r.i)}</td>
                      <td>{fmt(r.p)}</td>
                      <td>{r.neighbor_count}</td>
                      <td>{r.quadrant ?? '—'}</td>
                      <td>{fmt(r.bh)}</td>
                      <td>{active.clusters[r.id]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="rg-pair" style={{ marginTop: 8 }}>
              <button disabled={!page} onClick={() => setPage(page - 1)}>
                上一页
              </button>
              <span>
                {page + 1} / {Math.max(1, Math.ceil(result.local.length / 50))}
              </span>
              <button disabled={(page + 1) * 50 >= result.local.length} onClick={() => setPage(page + 1)}>
                下一页
              </button>
              <button onClick={() => download(study, active)}>下载 CSV</button>
            </div>
          </section>
        )}
      </main>
      <footer>
        <button onClick={close}>关闭</button>
        {active && preview && (
          <button
            onClick={() => {
              preview(active);
              close();
            }}
          >
            预览专题图
          </button>
        )}
        {active && (
          <button
            className="rg-action"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              active.save?.().catch((e) => {
                setError(e.message);
                setBusy(false);
              });
            }}
          >
            上图并写入研究表
          </button>
        )}
      </footer>
    </Modal>
  );
}
