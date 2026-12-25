import { useEffect, useState } from 'react';
import { Modal } from '../regions/Setup';
import { request, steps, updateSteps, type Plan, type Role, type Step, type Template } from './guideData';
import {
  columns,
  mappings,
  executeBuiltin,
  executeCustom,
  type Bound,
  type Columns,
  type Mapping,
  type Outcome,
} from './guideRun';
import './guide.css';

const accept: Record<Role, string> = {
  areas: '.geojson,.json',
  points: '.geojson,.json,.csv',
  lines: '.geojson,.json',
  firstGrid: '.tif,.tiff',
  lastGrid: '.tif,.tiff',
  population: '.csv',
  eventTable: '.csv',
  parentAreas: '.geojson,.json',
  ledger: '.csv',
  townUnits: '.geojson',
  villageUnits: '.geojson',
};
const localSteps: Step[] = [
  'count',
  'rate',
  'density',
  'change',
  'eventMatch',
  'rollup',
  'scaleCompare',
  'lisa',
  'correlation',
];

export function Guide({
  question,
  close,
  initialRunId,
}: {
  question: string;
  close: () => void;
  initialRunId?: string;
}) {
  const [q, setQ] = useState(question);
  const [plan, setPlan] = useState<Plan>();
  const [templates, setTemplates] = useState<Template[]>([]);
  const [files, setFiles] = useState<Bound>({});
  const [cols, setCols] = useState<Columns>({});
  const [mapping, setMapping] = useState<Mapping>(mappings({}));
  const [error, fail] = useState('');
  const [busy, wait] = useState('');
  const [out, setOut] = useState<Outcome[]>([]);
  const [saveName, setSaveName] = useState('');
  const [saved, setSaved] = useState(false);
  const [advanced, expand] = useState(false);

  useEffect(() => {
    let alive = true;
    request<Template[]>('/guide/templates')
      .then((t) => {
        if (alive) setTemplates(t);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  async function propose(question = q) {
    if (!question.trim()) return;
    wait('规划研究');
    fail('');
    setOut([]);
    setSaved(false);
    try {
      setPlan(await request<Plan>('/guide/plan', { question }));
      setFiles({});
      setCols({});
      setMapping(mappings({}));
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait('');
    }
  }
  useEffect(() => {
    if (!question.trim()) return;
    const timer = window.setTimeout(() => void propose(), 0);
    return () => window.clearTimeout(timer);
    // The initial question is submitted once when the guide opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  async function bindCurrent() {
    if (!initialRunId) return;
    wait('读取当前边界');
    fail('');
    try {
      const r = await fetch(
        '/api/research/regions/projects/' + encodeURIComponent(initialRunId) + '/boundary',
      );
      if (!r.ok) throw Error('无法读取当前研究边界');
      const json = await r.json();
      const file = new File([JSON.stringify(json)], '当前研究边界.geojson', { type: 'application/geo+json' });
      if (file.size > 40 * 1024 * 1024) throw Error('当前边界超过 40 MB，请使用裁剪后的边界文件');
      const c = await columns(file, 'areas');
      setFiles((f) => ({ ...f, areas: file }));
      setCols((p) => ({ ...p, areas: c }));
      setMapping((m) => ({ ...m, code: 'code', name: 'name' }));
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait('');
    }
  }
  async function bind(role: Role, file?: File) {
    if (!file) return;
    try {
      fail('');
      if (
        !new RegExp(
          '(' +
            accept[role]
              .split(',')
              .map((x) => x.replace('.', '\\.'))
              .join('|') +
            ')$',
          'i',
        ).test(file.name)
      )
        throw Error('文件格式不符合该角色要求');
      const c = await columns(file, role);
      const next = { ...cols, [role]: c };
      setCols(next);
      setFiles((f) => ({ ...f, [role]: file }));
      const automatic = mappings(next);
      const keep = { ...mapping };
      const keys: Partial<Record<Role, (keyof Mapping)[]>> = {
        areas: ['code', 'name', 'scaleMetric'],
        points: ['x', 'y', 'pointId', 'category'],
        population: ['popCode', 'population'],
        eventTable: ['eventId', 'eventCode', 'parentCode'],
        parentAreas: ['parentUnitCode', 'parentUnitName', 'parentMetric'],
      };
      for (const k of keys[role] ?? []) keep[k] = automatic[k];
      setMapping(keep);
    } catch (e) {
      fail((e as Error).message);
    }
  }
  function unbind(role: Role) {
    const f = { ...files },
      c = { ...cols };
    delete f[role];
    delete c[role];
    setFiles(f);
    setCols(c);
    setMapping(mappings(c));
  }
  function select(id: string) {
    if (!plan) return;
    setPlan({
      ...plan,
      selection: plan.selection.includes(id)
        ? plan.selection.filter((x) => x !== id)
        : [...plan.selection, id],
    });
  }
  async function run() {
    if (!plan) return;
    if (plan.roles.some((r) => !r.builtin && !files[r.id])) {
      fail('请补齐待绑定的数据角色');
      return;
    }
    fail('');
    setOut([]);
    wait('核对方案');
    try {
      const valid = await request<Plan>('/guide/confirm', { plan });
      const results =
        valid.domain === 'custom'
          ? await executeCustom(valid, files, mapping, wait)
          : await executeBuiltin(valid, wait);
      setOut(results);
      window.requestAnimationFrame(() =>
        document.querySelector('.guide-results')?.scrollIntoView({ block: 'nearest' }),
      );
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait('');
    }
  }
  async function save() {
    if (!plan) return;
    fail('');
    wait('保存模板');
    try {
      const t = await request<Template>('/guide/templates', { name: saveName, plan });
      setTemplates((a) => [t, ...a]);
      setSaved(true);
      setSaveName('');
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait('');
    }
  }
  function pickTemplate(t: Template) {
    setPlan({ ...t.plan, steps: t.plan.steps.map((s) => ({ ...s, label: steps[s.id] })) });
    setQ(t.name);
    setFiles({});
    setCols({});
    setMapping(mappings({}));
    setOut([]);
    fail('');
    setSaved(false);
  }
  function field(role: Role, key: keyof Mapping, label: string, optional = false) {
    if (!files[role] || !plan?.roles.some((x) => x.id === role)) return null;
    return (
      <label className="guide-field" key={key}>
        {label}
        <select value={mapping[key]} onChange={(e) => setMapping({ ...mapping, [key]: e.target.value })}>
          <option value="">{optional ? '无' : '请选择'}</option>
          {cols[role]?.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </label>
    );
  }
  return (
    <Modal title="研究规划向导" close={close}>
      <div
        className="guide-content"
        onChangeCapture={() => {
          if (out.length) setOut([]);
        }}
      >
        <form
          className="guide-question"
          onSubmit={(e) => {
            e.preventDefault();
            void propose();
          }}
        >
          <label htmlFor="guide-question">研究问题</label>
          <div>
            <input
              id="guide-question"
              value={q}
              maxLength={500}
              onChange={(e) => {
                setQ(e.target.value);
                setPlan(undefined);
                setOut([]);
              }}
              disabled={!!busy}
              placeholder="例如：分析各街道医疗设施密度与路网的关系"
            />
            <button className="guide-primary" disabled={!!busy || !q.trim()} type="submit">
              {busy === '规划研究' ? '正在规划…' : '生成方案'}
            </button>
          </div>
        </form>
        {!plan && !busy && (
          <section className="guide-examples">
            <h3>试一个研究问题</h3>
            {[
              '芝加哥街道与巷道坑洞热点是否一致？',
              '潍坊形态与征地分布有何关系？',
              '各街道教育设施密度与路网密度如何关联？',
            ].map((x) => (
              <button
                key={x}
                onClick={() => {
                  setQ(x);
                  void propose(x);
                }}
              >
                {x}
              </button>
            ))}
          </section>
        )}
        {!plan && templates.length > 0 && (
          <section>
            <h3>研究模板</h3>
            {templates.map((t) => (
              <button className="guide-template" key={t.id} onClick={() => pickTemplate(t)}>
                {t.name}
              </button>
            ))}
          </section>
        )}
        {plan && (
          <>
            <div className="guide-title">
              <label htmlFor="guide-plan-title">方案标题</label>
              <input
                id="guide-plan-title"
                readOnly={plan.domain !== 'custom'}
                aria-label="方案标题"
                value={plan.title}
                onChange={(e) => setPlan({ ...plan, title: e.target.value })}
              />
              <small>
                {{ model: '云端规划', bge: '本地语义', rules: '本地规则', template: '研究模板' }[plan.source]}
              </small>
            </div>
            {plan.domain === 'weifang' && (
              <label className="guide-field">
                台账年度
                <select
                  value={plan.year || 2020}
                  onChange={(e) => setPlan({ ...plan, year: Number(e.target.value) })}
                >
                  {Array.from({ length: 11 }, (_, i) => (
                    <option key={i + 2016}>{i + 2016}</option>
                  ))}
                </select>
              </label>
            )}
            {plan.alternatives.length > 0 && (
              <section>
                <h3>{plan.domain === 'chicago' ? '选择统计口径' : '选择空间尺度'}</h3>
                <div className="guide-options">
                  {plan.alternatives.map((a) => (
                    <label key={a.id}>
                      <input
                        type="checkbox"
                        checked={plan.selection.includes(a.id)}
                        onChange={() => select(a.id)}
                      />
                      <span>
                        {a.label}
                        {a.n !== undefined ? ' · ' + a.n.toLocaleString() : ''}
                      </span>
                    </label>
                  ))}
                </div>
                <small>可同时选择多个口径，分别生成研究结果。</small>
              </section>
            )}
            <section className={plan.domain === 'custom' ? '' : 'guide-ready'}>
              <h3>数据角色</h3>
              {initialRunId && plan.domain === 'custom' && !files.areas && (
                <div className="guide-role">
                  <small>可使用当前研究边界。大型边界可能超过 40 MB 上传限制。</small>
                  <button disabled={!!busy} onClick={() => void bindCurrent()}>
                    使用当前边界
                  </button>
                </div>
              )}
              {plan.roles.map((r) => (
                <div className="guide-role" key={r.id}>
                  <div>
                    <b>
                      {plan.domain === 'chicago'
                        ? r.id === 'areas'
                          ? '77 个社区边界'
                          : '311 服务请求 · 2024 年 1 月'
                        : r.label}
                    </b>
                    <small>
                      {r.builtin ? '已就绪' : files[r.id] ? '已绑定 · ' + files[r.id]?.name : '待绑定'}
                    </small>
                  </div>
                  {!r.builtin && (
                    <div
                      className="guide-file"
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        void bind(r.id, e.dataTransfer.files[0]);
                      }}
                    >
                      <label>
                        {files[r.id] ? '更换' : '选择文件'}
                        <input
                          type="file"
                          accept={accept[r.id]}
                          onChange={(e) => {
                            void bind(r.id, e.target.files?.[0]);
                            e.target.value = '';
                          }}
                        />
                      </label>
                      {files[r.id] && <button onClick={() => unbind(r.id)}>移除</button>}
                    </div>
                  )}
                </div>
              ))}
              {plan.domain === 'custom' && (
                <div className="guide-fields">
                  {field('areas', 'code', '区域编码')}
                  {field('areas', 'name', '区域名称', true)}
                  {field('points', 'pointId', '点位编号', true)}
                  {field('points', 'category', '点位类别', true)}
                  {files.points && /\.csv$/i.test(files.points.name) && (
                    <>
                      {field('points', 'x', '经度')}
                      {field('points', 'y', '纬度')}
                    </>
                  )}
                  {field('eventTable', 'eventId', '事件主键')}
                  {field('eventTable', 'eventCode', '子级编码列')}
                  {field('eventTable', 'parentCode', '上级编码列')}
                  {field('parentAreas', 'parentUnitCode', '上级区域编码')}
                  {field('parentAreas', 'parentUnitName', '上级区域名称', true)}
                  {plan.steps.some((s) => s.id === 'scaleCompare' && s.enabled) && (
                    <>
                      {field('areas', 'scaleMetric', '子级数值对照指标')}
                      {field('parentAreas', 'parentMetric', '上级数值对照指标')}
                    </>
                  )}
                  {field('population', 'popCode', '人口表编码')}
                  {field('population', 'population', '人口数')}
                  {files.firstGrid && (
                    <label className="guide-field">
                      目标类别编码
                      <input
                        value={mapping.targetClass}
                        onChange={(e) => setMapping({ ...mapping, targetClass: e.target.value })}
                      />
                    </label>
                  )}
                  {files.firstGrid && (
                    <label className="guide-field">
                      排除类别
                      <input
                        value={mapping.ignore}
                        onChange={(e) => setMapping({ ...mapping, ignore: e.target.value })}
                      />
                    </label>
                  )}
                </div>
              )}
              <small>{plan.note}</small>
            </section>
            <section>
              <div className="guide-section-head">
                <h3>计算步骤</h3>
                {plan.domain !== 'weifang' && (
                  <button onClick={() => expand(!advanced)}>{advanced ? '收起编辑' : '编辑步骤'}</button>
                )}
              </div>
              <ol className="guide-chain">
                {plan.steps
                  .filter((s) => s.enabled)
                  .map((s) => (
                    <li key={s.id}>{s.label}</li>
                  ))}
              </ol>
              {advanced && (
                <div className="guide-options">
                  {localSteps
                    .filter((s) => plan.domain !== 'chicago' || ['count', 'lisa', 'correlation'].includes(s))
                    .map((id) => (
                      <label key={id}>
                        <input
                          type="checkbox"
                          checked={plan.steps.some((s) => s.id === id && s.enabled)}
                          onChange={(e) => setPlan(updateSteps(plan, id, e.target.checked))}
                        />
                        {steps[id]}
                      </label>
                    ))}
                </div>
              )}
            </section>
            <details className="guide-save">
              <summary>另存跨城市模板</summary>
              <div>
                <input
                  value={saveName}
                  onChange={(e) => setSaveName(e.target.value)}
                  placeholder="模板名称"
                />
                <button disabled={!!busy || !saveName.trim()} onClick={() => void save()}>
                  保存
                </button>
              </div>
              {saved && (
                <small>
                  {plan.domain === 'weifang'
                    ? '已保存双尺度模板。请重新绑定两级边界与带编码的事件表。'
                    : '模板已保存，可重新绑定其他城市的数据。'}
                </small>
              )}
            </details>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        {out.length > 0 && (
          <section className="guide-results">
            <h3>打开研究结果</h3>
            {out.length > 1 &&
              plan?.domain === 'chicago' &&
              plan.steps.some((s) => s.id === 'lisa' && s.enabled) && (
                <a className="guide-result" href={out[out.length - 1].url + '&compare&definitions'}>
                  双屏对比 →
                </a>
              )}
            {out.map((o) => (
              <a className="guide-result" key={o.runId} href={o.url}>
                {o.label} → {o.stats && <small>{o.stats}</small>}
              </a>
            ))}
          </section>
        )}
        <div className="guide-actions">
          <button onClick={close} disabled={!!busy}>
            关闭
          </button>
          {plan && !out.length && (
            <button
              className="guide-primary"
              disabled={!!busy || (plan.alternatives.length > 0 && !plan.selection.length)}
              onClick={() => void run()}
            >
              {busy || '确认并运行'}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
