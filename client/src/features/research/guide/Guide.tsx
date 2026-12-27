import { useEffect, useState } from 'react';
import { useChats } from './useChats';
import { PlannerShell } from './PlannerShell';
import { CalculationSteps, ObservationColumns, TableResults } from './CalculationSteps';
import {
  checkColumns,
  initialColumns,
  compareRows,
  type ColumnSelection,
  type Comparison,
} from './observations';
import Papa from 'papaparse';
import { Proposal } from './Proposal';
import {
  type Chat,
  type AgentInfo,
  type AgentMode,
  requirements,
  tableFromQuestion,
  tablePlan,
  candidates,
  type Asset,
  plannerInput,
  describe,
  readIntent,
  request,
  steps,
  type Plan,
  type Role,
  type Template,
} from './guideData';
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
  observations: '.csv',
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
function emptyChat(): Chat {
  return { id: crypto.randomUUID(), turns: [] };
}
function remember(id?: string) {
  const query = location.search.split('&').filter((s) => !s.startsWith('chat='));
  if (id) query.push('chat=' + encodeURIComponent(id));
  history.replaceState(null, '', location.pathname + query.join('&') + location.hash);
}
function scrollToTurn() {
  window.requestAnimationFrame(() =>
    document.querySelector('.gp-turn:last-child')?.scrollIntoView({ block: 'start' }),
  );
}
export function Guide({ initialRunId }: { initialRunId?: string }) {
  const [question] = useState(() => sessionStorage.getItem(plannerInput) || '');
  const [q, setQ] = useState('');
  const [pending, setPending] = useState('');
  const [agent, configure] = useState<AgentInfo>();
  const [mode, setMode] = useState<AgentMode>(() =>
    sessionStorage.getItem('geocsv.planner.local') === '1' ? 'local' : 'auto',
  );
  const { chats, read, store, context, manage, notice, saving, legacy, importLegacy, importing } = useChats();
  const [active, setActive] = useState<Chat>(emptyChat);
  const [assets, setAssets] = useState<Asset[]>();
  const [libraryFailed, setLibraryFailed] = useState(false);
  const plan = active.turns.at(-1)?.plan;
  const [templates, setTemplates] = useState<Template[]>([]);
  const [files, setFiles] = useState<Bound>({});
  const missing = plan?.roles.filter((r) => !r.builtin && !files[r.id]).length || 0;
  const [cols, setCols] = useState<Columns>({});
  const [mapping, setMapping] = useState<Mapping>(mappings({}));
  const needsClass =
    !!files.firstGrid && plan?.roles.some((r) => r.id === 'firstGrid') && !mapping.targetClass.trim();
  const [error, fail] = useState('');
  const [busy, wait] = useState('');
  const [out, setOut] = useState<Outcome[]>([]);
  const [saveName, setSaveName] = useState('');
  const [saved, setSaved] = useState(false);
  const [observationFields, mapFields] = useState<ColumnSelection>({ key: '', values: [] });
  const [comparisons, report] = useState<Comparison>();
  const tableIssue = plan?.table && files.observations ? checkColumns(plan.table, observationFields) : '';
  const actionable = !!plan && (plan.domain !== 'custom' || !!plan.table || !!plan.design?.metrics.length);

  useEffect(() => {
    let alive = true;
    request<AgentInfo>('/guide/agent')
      .then((info) => {
        if (alive) configure(info);
      })
      .catch(() => {
        if (alive) configure({ configured: false });
      });
    fetch('/api/research/assets')
      .then((r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then((c) => {
        if (alive) setAssets(c.assets);
      })
      .catch(() => {
        if (alive) setLibraryFailed(true);
      });
    request<Template[]>('/guide/templates')
      .then((t) => {
        if (alive) setTemplates(t);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  function saveChat(chat: Chat, append = false) {
    setActive(chat);
    remember(chat.id);
    store(chat, append);
  }
  function setPlan(next: Plan) {
    const turn = active.turns.at(-1);
    if (!turn) return;
    if (next.domain !== 'custom') next = { ...next, design: describe(next, readIntent(next.design?.intent)) };
    if (next.agent) next = { ...next, agent: { ...next.agent, edited: true } };
    saveChat({ ...active, turns: [...active.turns.slice(0, -1), { ...turn, plan: next }] });
    setOut([]);
    report(undefined);
    setSaved(false);
    fail('');
  }
  function resetFiles() {
    mapFields({ key: '', values: [] });
    setFiles({});
    setCols({});
    setMapping(mappings({}));
  }
  function open(c = emptyChat()) {
    // Lift old correlation-only drafts on read. No model request or database rewrite on open.
    const last = c.turns.at(-1);
    if (
      last &&
      last.plan.domain === 'custom' &&
      !last.plan.table &&
      !last.plan.design?.metrics.length &&
      last.plan.steps.every((s) => s.id === 'correlation')
    ) {
      const i = readIntent(last.plan.design?.intent);
      const t = tableFromQuestion(last.question, i.region);
      if (t) c = { ...c, turns: [...c.turns.slice(0, -1), { ...last, plan: tablePlan(t, i, 'rules') }] };
    }
    remember(c.turns.length ? c.id : undefined);
    setActive(c);
    setQ('');
    setOut([]);
    report(undefined);
    setSaved(false);
    setSaveName('');
    fail('');
    resetFiles();
    const targetClass = c.turns.at(-1)?.plan.design?.intent.targetClass;
    if (targetClass) setMapping((m) => ({ ...m, targetClass }));
    scrollToTurn();
  }
  async function restore(id?: string) {
    if (!id) {
      open();
      return;
    }
    wait('读取对话');
    try {
      open(await read(id));
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait('');
    }
  }
  async function propose(input: string) {
    const question = input.trim();
    if (!question || busy) return;
    wait('正在规划…');
    setPending(question);
    setQ('');
    fail('');
    scrollToTurn();
    try {
      const next = await request<Plan>('/guide/plan', {
        question,
        previous: plan,
        mode,
        selected: plan?.roles.filter((r) => !!files[r.id]).map((r) => r.id),
        context: plan && mode !== 'local' ? await context(active.id) : undefined,
      });
      const old = plan?.design?.intent,
        now = next.design?.intent;
      if (
        plan?.table?.variables.join('|') !== next.table?.variables.join('|') ||
        old?.region !== now?.region ||
        old?.scale !== now?.scale ||
        old?.period !== now?.period ||
        (old?.cover && old.cover !== now?.cover) ||
        (old?.event && old.event !== now?.event) ||
        (old?.line && old.line !== now?.line) ||
        (old?.point && old.point !== now?.point) ||
        plan?.domain !== next.domain
      )
        resetFiles();
      if (now?.targetClass) setMapping((m) => ({ ...m, targetClass: now.targetClass }));
      saveChat({ ...active, turns: [...active.turns, { question, plan: next }] }, true);
      setOut([]);
      report(undefined);
      setSaved(false);
      setSaveName('');
    } catch (e) {
      fail((e as Error).message);
      setQ(question);
    } finally {
      setPending('');
      wait('');
      scrollToTurn();
    }
  }
  useEffect(() => {
    sessionStorage.removeItem(plannerInput);
    const id = new URLSearchParams(location.search).get('chat');
    if (!question && !id) return;
    const timer = window.setTimeout(() => (question ? void propose(question) : void restore(id!)), 0);
    return () => window.clearTimeout(timer);
    // Restore the URL or submit a question transferred from home once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  async function fromLibrary(id: Role, a: Asset) {
    wait('读取库中数据');
    try {
      if (a.bytes > 180 * 1024 * 1024) throw Error('文件超过 180 MB，请先裁剪到研究区');
      const r = await fetch('/api/research/assets/' + encodeURIComponent(a.id) + '/input');
      if (!r.ok) throw Error('无法读取原文件或版本已变更，请重新选择');
      await bind(id, new File([await r.blob()], a.name, { lastModified: 0 }));
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait('');
    }
  }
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
    wait('核对文件');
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
      if (role === 'observations' && file.size > 20 * 1024 * 1024)
        throw Error('请先筛选研究范围，指标表不能超过 20 MB');
      const c = await columns(file, role);
      if (role === 'observations' && plan?.table) mapFields(initialColumns(plan.table, c));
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
      setOut([]);
      report(undefined);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait('');
    }
  }
  function unbind(role: Role) {
    const f = { ...files },
      c = { ...cols };
    delete f[role];
    delete c[role];
    setFiles(f);
    setCols(c);
    setOut([]);
    report(undefined);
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
    report(undefined);
    wait('核对方案');
    try {
      const valid = await request<Plan>('/guide/confirm', { plan });
      if (valid.table && files.observations) {
        wait('比较所选指标');
        const parsed = Papa.parse<Record<string, string>>(await files.observations.text(), {
          header: true,
          skipEmptyLines: 'greedy',
        });
        if (parsed.errors.length || !parsed.data.length) throw Error('请检查 CSV 表头和各行列数');
        report(compareRows(valid.table, observationFields, parsed.data));
        requestAnimationFrame(() =>
          document.querySelector('.gs-results')?.scrollIntoView({ block: 'nearest' }),
        );
        return;
      }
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
    const chat = emptyChat();
    const plan = { ...t.plan, steps: t.plan.steps.map((s) => ({ ...s, label: steps[s.id] })) };
    plan.design = describe(plan, readIntent(plan.design?.intent));
    open(chat);
    saveChat({ ...chat, turns: [{ question: '使用模板 · ' + t.name, plan }] });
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
    <PlannerShell
      chats={chats}
      importLegacy={legacy ? importLegacy : undefined}
      importing={importing}
      active={active}
      templates={templates}
      open={restore}
      pick={pickTemplate}
      manage={async (item, settings) => {
        const ok = await manage(item, settings);
        if (ok && !settings && active.id === item.id) open();
      }}
      saving={saving}
      input={q}
      setInput={setQ}
      ask={propose}
      agent={agent}
      mode={mode}
      choose={(m) => {
        setMode(m);
        sessionStorage.setItem('geocsv.planner.local', m === 'local' ? '1' : '0');
      }}
      pending={pending}
      busy={busy}
      error={error || notice}
      runId={initialRunId}
    >
      <fieldset
        disabled={!!busy}
        onChangeCapture={(event) => {
          if ((event.target as Element).closest('.guide-save')) return;
          if (out.length) setOut([]);
          report(undefined);
          fail('');
        }}
      >
        {plan && (
          <>
            <div className="guide-title">
              <input
                id="guide-plan-title"
                maxLength={80}
                readOnly={plan.domain !== 'custom'}
                aria-label="方案标题"
                value={plan.title}
                onChange={(e) => setPlan({ ...plan, title: e.target.value })}
              />
              <small title={plan.agent?.model}>
                {
                  {
                    model: plan.agent?.provider || '云端规划',
                    bge: '本地语义',
                    rules: '本地规则',
                    template: '研究模板',
                  }[plan.source]
                }
                {plan.agent?.edited
                  ? ' · 已手动调整'
                  : plan.agent?.context
                    ? ' · 参考 ' + plan.agent.context + ' 轮对话'
                    : ''}
              </small>
            </div>
            {plan.agent?.fallback && <p className="gp-note">{plan.agent.fallback}，已按本地规则规划。</p>}
            {!actionable && (
              <>
                <p className="gp-answer">
                  {plan.design?.answer || '想了解什么现象？可以告诉我想比较的指标，或者你手头有哪些数据。'}
                </p>
                {plan.design?.intent.limitation && <p className="gp-note">{plan.design.intent.limitation}</p>}
              </>
            )}
          </>
        )}
        {plan && actionable && (
          <>
            <Proposal plan={plan} change={setPlan} missing={missing} />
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
            <CalculationSteps key={active.id + ':' + active.turns.length} plan={plan} change={setPlan} />
            <section id="gp-data" className={plan.domain === 'custom' ? '' : 'guide-ready'}>
              <h3>所需数据与来源</h3>
              {plan.domain === 'custom' && (
                <small>
                  {libraryFailed
                    ? '数据集库暂不可用，请从本地绑定。'
                    : !assets
                      ? '正在核对数据集库…'
                      : '库中候选按文件类型筛选，优先显示同名地区。请核对范围、年份和字段后绑定。'}
                </small>
              )}
              {initialRunId && !plan.table && plan.domain === 'custom' && !files.areas && (
                <div className="guide-role">
                  <small>可使用当前研究边界。大型边界可能超过 40 MB 上传限制。</small>
                  <button disabled={!!busy} onClick={() => void bindCurrent()}>
                    使用当前边界
                  </button>
                </div>
              )}
              {plan.roles.map((r) => {
                const options = candidates(assets || [], r.id, plan.design?.intent.region);
                return (
                  <div className="guide-role" key={r.id}>
                    <div>
                      <b>
                        {plan.domain === 'chicago'
                          ? r.id === 'areas'
                            ? '77 个社区边界'
                            : '311 服务请求 · 2024 年 1 月'
                          : r.id === 'eventTable' && plan.design?.intent.event === '征地'
                            ? '征地批次台账'
                            : r.id === 'firstGrid' && !plan.roles.some((a) => a.id === 'lastGrid')
                              ? '单期分类栅格'
                              : r.label}
                      </b>
                      {plan.domain !== 'chicago' && <small>{requirements(r.id, plan.design)}</small>}
                      {plan.design?.guidance?.tips[r.id] && (
                        <small className="gp-tip">{plan.design.guidance.tips[r.id]}</small>
                      )}
                      <small className="gp-status">
                        {r.builtin
                          ? '已就绪'
                          : files[r.id]
                            ? '已绑定 · ' + files[r.id]?.name
                            : '待绑定' + (assets && !options.length ? ' · 库中无同类上传文件' : '')}
                      </small>
                      {!r.builtin && options.length > 0 && (
                        <select
                          aria-label={r.label + '库中候选'}
                          value=""
                          onChange={(e) => {
                            const a = options.find((a) => a.id === e.target.value);
                            if (a) void fromLibrary(r.id, a);
                          }}
                        >
                          <option value="">从库中选择 · {options.length} 个候选</option>
                          {options.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name} · v{a.version} {a.fields.slice(0, 4).join(' / ')}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                    {!r.builtin && (
                      <div
                        className="guide-file"
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (!busy) void bind(r.id, e.dataTransfer.files[0]);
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
                );
              })}
              {plan.table && cols.observations && (
                <ObservationColumns
                  table={plan.table}
                  cols={cols.observations}
                  value={observationFields}
                  change={mapFields}
                />
              )}
              {!plan.table && plan.domain === 'custom' && (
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
                  {field(
                    'eventTable',
                    'eventCode',
                    plan.roles.some((r) => r.id === 'parentAreas') ? '子级编码列' : '台账区域编码',
                  )}
                  {plan.roles.some((r) => r.id === 'parentAreas') &&
                    field('eventTable', 'parentCode', '上级编码列')}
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
                  {files.firstGrid && plan.roles.some((r) => r.id === 'firstGrid') && (
                    <label className="guide-field">
                      目标类别编码
                      <input
                        value={mapping.targetClass}
                        onChange={(e) => setMapping({ ...mapping, targetClass: e.target.value })}
                      />
                    </label>
                  )}
                  {files.firstGrid && plan.roles.some((r) => r.id === 'firstGrid') && (
                    <label className="guide-field">
                      排除类别（可选，逗号分隔）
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
            {!!plan.design?.questions.length && !comparisons && !out.length && (
              <section>
                <h3>还需要确认</h3>
                {plan.design.questions.map((q) => (
                  <p key={q}>{q}</p>
                ))}
              </section>
            )}
            {!plan.design?.blockers.length && (
              <details key={active.id + active.turns.length} className="guide-save">
                <summary>保存为研究模板（可选）</summary>
                <p>
                  保留这套分析方法，之后可以换个城市或时间再用。模板不包含本次文件和计算结果，使用时需重新选择数据。
                </p>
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
            )}
          </>
        )}

        {plan?.table && comparisons && <TableResults table={plan.table} results={comparisons} />}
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
        {actionable && !comparisons && (
          <div className="guide-actions">
            <span>
              {out.length
                ? '运行完成，可打开结果查看地图与指标'
                : plan?.design?.blockers.length
                  ? '请先解决方案中的限制'
                  : missing
                    ? '还需绑定 ' + missing + ' 项数据'
                    : tableIssue
                      ? tableIssue
                      : needsClass
                        ? '请按图例填写目标类别编码'
                        : '核对口径后再运行'}
            </span>
            {plan && !out.length && (
              <button
                className="guide-primary"
                disabled={
                  !!busy ||
                  !!missing ||
                  !!needsClass ||
                  !!tableIssue ||
                  !!plan.design?.blockers.length ||
                  (plan.alternatives.length > 0 && !plan.selection.length)
                }
                onClick={() => void run()}
              >
                {busy || '确认并运行'}
              </button>
            )}
          </div>
        )}
      </fieldset>
    </PlannerShell>
  );
}
