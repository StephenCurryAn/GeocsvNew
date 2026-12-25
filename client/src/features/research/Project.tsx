import { useEffect, useState } from 'react';
import { api, parseFile, runUrl, type Upload } from './regions/data';
import { Setup, Modal } from './regions/Setup';
import { Measure } from './regions/Measure';
import type { Binding } from './Library';
import { fields as builtins, metrics, type DataField } from './pivot';
import './project.css';
import { Audits, EventJoin } from './EventStudy';

type Source = { id: string; title: string; fields: DataField[]; created_at: string };
type Meta = {
  sources: Source[];
  versions: { id: string; created_at: string; action?: string; version?: string }[];
  categories: { category: string; n: number }[];
  tools: { id: string; name: string; expression: string; inputs: DataField[]; unit: string }[];
};
const names: Record<string, string> = {
  'Pothole in Street Complaint': '街道坑洞投诉',
  'Alley Pothole Complaint': '巷道坑洞投诉',
};
const presets = [
  ['比率', '[A] / [B]', ''],
  ['每万人', '[A] / [B] * 10000', '个/万人'],
  ['每百 km²', '[A] / [B] * 100', '个/100 km²'],
  ['占比', '[A] / [B] * 100', '%'],
  ['差值', '[A] - [B]', ''],
  ['变化率', '([A] - [B]) / [B] * 100', '%'],
  ['对数', 'log([A])', ''],
  ['平方根', 'sqrt([A])', ''],
  ['Z-score', 'zscore([A])', ''],
  ['Min-Max', 'minmax([A])', ''],
];
function projectFields(b?: Binding): DataField[] {
  return b?.fields?.length
    ? b.fields
    : metrics.map((key) => ({ key, label: builtins[key][0], unit: builtins[key][1], type: 'number' }));
}
export function Project({
  mappedField,
  id,
  binding,
  count,
  close,
  showLisa,
  onColor,
}: {
  id: string;
  mappedField?: string;
  binding?: Binding;
  count: number;
  close: () => void;
  showLisa: (key: string) => void;
  onColor: (key: string) => void;
}) {
  const fields = projectFields(binding),
    numbers = fields.filter((x) => x.type === 'number');
  const [meta, set] = useState<Meta>(),
    [error, fail] = useState(''),
    [busy, wait] = useState(false);
  const [tab, open] = useState(''),
    [search, query] = useState(''),
    [source, pick] = useState(''),
    [checked, check] = useState<string[]>([]);
  const [file, choose] = useState<Upload>(),
    [code, link] = useState(''),
    [partial, allow] = useState(false);
  const [boundary, load] = useState<File[]>(),
    [label, name] = useState(''),
    [unit, setUnit] = useState(''),
    [save, saveAs] = useState(false);
  const [expr, edit] = useState('[A] / [B]'),
    [slots, bind] = useState<string[]>(numbers.map((f) => f.key));
  const refresh = () =>
    api<Meta>('/projects/' + id)
      .then((x) => {
        set(x);
        return x;
      })
      .catch((e) => {
        fail(e.message);
        return undefined;
      });
  useEffect(() => {
    let alive = true;
    api<Meta>('/projects/' + id)
      .then((x) => {
        if (alive) set(x);
      })
      .catch((e) => {
        if (alive) fail(e.message);
      });
    return () => {
      alive = false;
    };
  }, [id]);
  const title = binding?.title || '潍坊市 · 城市形态',
    v = binding?.project?.version ?? 1;
  const path = '/projects/' + id;
  const selected = meta?.sources.find((x) => x.id === source);
  const variables = Array.from(new Set(Array.from(expr.matchAll(/\[([A-Z]+)\]/g), (m) => m[1]))).sort();
  const index = (v: string) => v.charCodeAt(0) - 65;
  const output = expr.replace(/\[([A-Z])\]/g, (_, c) => '[' + (slots[index(c)] || '') + ']');
  async function submit() {
    fail('');
    wait(true);
    try {
      let body: unknown;
      if (tab === '关联 CSV' && file) {
        const data = new FormData();
        data.append(
          'config',
          JSON.stringify({ kind: 'csv', keys: checked, code, partial, name: file.file.name }),
        );
        data.append('csv', file.file);
        body = data;
      } else if (tab === '计算字段') {
        if (/\[(?![A-Z]\])/.test(expr)) throw Error('用 [A]、[B] 等引用下方字段');
        body = { kind: 'formula', expression: output, label, unit, save };
      } else if (tab === '事件分类') body = { kind: 'categories', categories: checked, labels: names };
      else body = { kind: 'join', from: source, keys: checked };
      const result = await api<{ runId: string }>(path, body);
      location.assign(runUrl(result.runId) + '&data');
    } catch (e) {
      fail((e as Error).message);
      wait(false);
    }
  }
  const move = (t: string) => {
    open(t);
    check([]);
    query('');
    fail('');
  };
  async function begin(t: string) {
    if (!['点位统计', '线网与栅格'].includes(t)) {
      move(t);
      return;
    }
    wait(true);
    try {
      const response = await fetch('/api/research/regions/' + path.slice(1) + '/boundary');
      if (!response.ok) throw Error('无法读取研究边界');
      load([new File([await response.blob()], '当前研究边界.geojson', { type: 'application/geo+json' })]);
      move(t);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  async function done(newId: string) {
    const m = await refresh();
    const s = m?.sources.find((u) => u.id === newId);
    move('合并已有研究');
    pick(newId);
    check(s?.fields.filter((x) => !['区域面积', '区域名称'].includes(x.label)).map((x) => x.key) ?? []);
  }
  const box = (key: string, text: string, n?: number) => (
    <label className="pr-check" key={key}>
      <input
        type="checkbox"
        checked={checked.includes(key)}
        onChange={(e) => check(e.target.checked ? [...checked, key] : checked.filter((x) => x !== key))}
      />
      {text}
      <small>{n?.toLocaleString()}</small>
    </label>
  );
  const lookup = (k: string) => fields.find((f) => f.key === k)?.label ?? k;
  const match = (str: string) => str.toLowerCase().includes(search.toLowerCase());
  const groups = ['研究指标', '派生计算', '空间统计'];
  return (
    <aside className="rs-left rs-scroll pr-panel">
      <div className="pr-top">
        <strong>研究数据</strong>
        <button onClick={close}>返回图层</button>
      </div>
      <div className="pr-source">
        {title}
        <small>
          {count.toLocaleString()} 个单元 · v{v}
        </small>
      </div>
      <div className="pr-actions">
        <button disabled={busy} onClick={() => move('追加指标')}>
          ＋ 追加指标
        </button>
        <button onClick={() => move('计算字段')}>计算字段</button>
      </div>
      <Audits id={id} binding={binding} />
      <details>
        <summary>原始数据与版本</summary>
        <a href={runUrl(binding?.project?.root ?? id)}>{title} ↗</a>
        {binding?.refs?.map((x) => (
          <small key={x.id}>
            {x.name} · v{x.version}
          </small>
        ))}
        {Array.from(
          new Set(fields.map((x) => x.origin?.from).filter((k) => k && k !== binding?.project?.root)),
        ).map((k) => (
          <a key={k} href={runUrl(k!)}>
            {fields.find((x) => x.origin?.from === k)?.origin?.title} ↗
          </a>
        ))}
        {meta?.versions.map((x) => (
          <a key={x.id} href={runUrl(x.id) + '&data'}>
            {x.id === id ? '● ' : ''}v{x.version ?? 1} · {x.action ?? '原始运行'}
            <small>
              {new Date(x.created_at).toLocaleString()} · {x.id.slice(0, 6)}
            </small>
          </a>
        ))}
      </details>
      {groups.map((group, i) => {
        const list = fields.filter(
          (x) => (x.origin?.kind === 'lisa' ? 2 : x.origin?.kind === 'formula' ? 1 : 0) === i,
        );
        return list.length ? (
          <section key={group}>
            <h4>
              {group} · {list.length}
            </h4>
            {list.map((field) => {
              const o = field.origin;
              return (
                <details key={field.key}>
                  <summary
                    aria-current={field.key === mappedField ? 'true' : undefined}
                    title={field.key === mappedField ? '当前地图着色指标' : undefined}
                  >
                    {field.label}
                    <small>{field.unit || (field.type === 'number' ? '数值' : '分类')}</small>
                  </summary>
                  <p>
                    {o?.category || o?.title || title} · v{o?.version ?? 1}
                  </p>
                  {o?.expression && <p>{o.expression.replace(/\[([^\]]+)\]/g, (_, k) => lookup(k))}</p>}
                  {o?.column && (
                    <p>
                      {o.code} → {o.column} · {o.digest?.slice(0, 8)}
                    </p>
                  )}
                  {o?.options && (
                    <p>
                      {o.options.contiguity} · {o.options.permutations} 次 · seed {o.options.seed} ·{' '}
                      {o.correction} {o.alpha}
                    </p>
                  )}
                  {o?.from && <a href={runUrl(o.from) + '&data'}>打开来源研究 ↗</a>}
                  {o?.parent && <a href={runUrl(o.parent) + '&data'}>查看上游版本 ↗</a>}
                  {o?.prop === 'cluster' && <button onClick={() => showLisa(field.key)}>显示专题图</button>}
                  {field.type === 'number' && (
                    <button onClick={() => onColor(field.key)}>按此指标着色</button>
                  )}
                </details>
              );
            })}
          </section>
        ) : null;
      })}
      {error && !tab && <p role="alert">{error}</p>}
      {tab === '事件表挂接' ? (
        <EventJoin fields={fields} id={id} sources={meta?.sources ?? []} close={() => move('')} />
      ) : tab === '点位统计' && boundary ? (
        <Setup initialFiles={boundary} onDone={done} close={() => move('')} />
      ) : tab === '线网与栅格' && boundary ? (
        <Measure initial={{ areas: boundary[0] }} onDone={done} close={() => move('')} />
      ) : (
        tab && (
          <Modal title={tab} close={() => move('')}>
            <main className="pr-body">
              {tab === '追加指标' && (
                <div className="pr-choices">
                  {[
                    ['合并已有研究', '按编码与几何边界核对'],
                    ...(meta?.categories.length ? [['事件分类', '按已归属事件类别计数']] : []),
                    ['点位统计', '使用当前区域边界'],
                    ['线网与栅格', '密度、距离、占比与变化'],
                    ['关联 CSV', '按单元编码追加属性'],
                    ['事件表挂接', '一对多 CSV · 去重与匹配核查'],
                    ['计算字段', '公式与已保存工具'],
                  ].map(([t, h]) => (
                    <button key={t} disabled={busy} onClick={() => void begin(t)}>
                      {t}
                      <small>{h}</small>
                    </button>
                  ))}
                </div>
              )}
              {tab === '合并已有研究' && (
                <>
                  <select
                    aria-label="来源研究"
                    value={source}
                    onChange={(e) => {
                      pick(e.target.value);
                      check([]);
                    }}
                  >
                    <option value="">选择来源研究</option>
                    {meta?.sources.map((x) => (
                      <option value={x.id} key={x.id}>
                        {x.title} · {new Date(x.created_at).toLocaleString()}
                      </option>
                    ))}
                  </select>
                  {selected?.fields.map((x) => box(x.key, x.label))}
                  <small>仅合并编码集合与几何边界均一致的研究。</small>
                </>
              )}
              {tab === '事件分类' && (
                <>
                  <input
                    placeholder="搜索类别，例如 pothole"
                    value={search}
                    onChange={(e) => query(e.target.value)}
                  />
                  <div style={{ maxHeight: 340, overflow: 'auto' }}>
                    {meta?.categories
                      .filter((x) => match(x.category + (names[x.category] ?? '')))
                      .map((x) =>
                        box(x.category, [names[x.category], x.category].filter(Boolean).join(' · '), x.n),
                      )}
                  </div>
                </>
              )}
              {tab === '关联 CSV' && (
                <>
                  <input
                    type="file"
                    accept=".csv"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      choose(undefined);
                      check([]);
                      if (!f) return;
                      try {
                        const u = await parseFile(f, 'table');
                        choose(u);
                        link(u.columns[0]);
                      } catch (e) {
                        fail((e as Error).message);
                      }
                    }}
                  />
                  {file && (
                    <>
                      <label>
                        单元编码
                        <select
                          value={code}
                          onChange={(e) => {
                            link(e.target.value);
                            check([]);
                          }}
                        >
                          {file.columns.map((x) => (
                            <option key={x}>{x}</option>
                          ))}
                        </select>
                      </label>
                      {file.columns.filter((k) => k !== code).map((k) => box(k, k))}
                      <label className="pr-check">
                        <input type="checkbox" checked={partial} onChange={(e) => allow(e.target.checked)} />
                        允许部分匹配，缺失留空
                      </label>
                    </>
                  )}
                </>
              )}
              {tab === '计算字段' && (
                <>
                  <select
                    aria-label="公式工具"
                    value=""
                    onChange={(e) => {
                      const t = meta?.tools.find((x) => x.id === e.target.value);
                      if (!t) return;
                      name(t.name);
                      setUnit(t.unit);
                      edit(
                        t.expression.replace(
                          /\[([^\]]+)\]/g,
                          (_, k) =>
                            '[' + String.fromCharCode(65 + t.inputs.findIndex((x) => x.key === k)) + ']',
                        ),
                      );
                      bind(
                        t.inputs.map(
                          (x) => numbers.find((n) => n.key === x.key || n.label === x.label)?.key ?? '',
                        ),
                      );
                      saveAs(false);
                    }}
                  >
                    <option value="">已保存的公式工具</option>
                    {meta?.tools.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} · {t.inputs.map((x) => x.label).join(' / ')}
                      </option>
                    ))}
                  </select>
                  <div className="pr-chips">
                    {presets.map(([title, expression, u]) => (
                      <button
                        key={title}
                        onClick={() => {
                          edit(expression);
                          setUnit(u);
                          if (title === '每百 km²')
                            bind([slots[0], numbers.find((n) => n.label === '区域面积')?.key ?? slots[1]]);
                        }}
                      >
                        {title}
                      </button>
                    ))}
                  </div>
                  <input
                    aria-label="公式"
                    value={expr}
                    onChange={(e) => edit(e.target.value)}
                    placeholder="[A] / [B] * 100"
                  />
                  {variables.map((x) => (
                    <label key={x}>
                      {x}
                      <select
                        value={slots[index(x)] ?? ''}
                        onChange={(e) => {
                          const updated = slots.slice();
                          updated[index(x)] = e.target.value;
                          bind(updated);
                        }}
                      >
                        <option value="">选择数值指标</option>
                        {numbers.map((n) => (
                          <option key={n.key} value={n.key}>
                            {n.label} {n.unit}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                  <small>使用 [A] 至 [Z] 引用指标。全表计算，除零、缺测及无定义值留空。</small>
                  <div className="rg-pair">
                    <input placeholder="新指标名称" value={label} onChange={(e) => name(e.target.value)} />
                    <input placeholder="单位" value={unit} onChange={(e) => setUnit(e.target.value)} />
                  </div>
                  <label className="pr-check">
                    <input type="checkbox" checked={save} onChange={(e) => saveAs(e.target.checked)} />
                    同时另存为可复用公式工具
                  </label>
                </>
              )}
              {error && <p role="alert">{error}</p>}
            </main>
            {tab !== '追加指标' && (
              <footer>
                <button onClick={() => move('追加指标')}>返回</button>
                <button
                  className="rg-action"
                  disabled={busy || (tab === '计算字段' ? !label.trim() : !checked.length)}
                  onClick={() => void submit()}
                >
                  {busy ? '处理中…' : '追加到新版本'}
                </button>
              </footer>
            )}
          </Modal>
        )
      )}
    </aside>
  );
}
