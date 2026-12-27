import { useEffect, useMemo, useState } from 'react';
import { useChats } from './useChats';
import { PlannerShell } from './PlannerShell';
import { CalculationSteps, TableResults } from './CalculationSteps';
import { compareRows, type Comparison } from './observations';
import { Sources } from './Sources';
import { readSheet } from './readSheet';
import { PrepareTables, Sample } from './PrepareTables';
import { assign, emptyInputs, preview, type Inputs } from './prepare';
import { spatialReview, filteredLedger, type SpatialData } from './spatialReview';
import { makeReport } from './report';
import { Records } from './Results';
import './prepare.css';
import { Proposal } from './Proposal';
import {
  type Chat,
  type Report,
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
  const { chats, read, store, saveResult, context, manage, notice, saving, legacy, importLegacy, importing } =
    useChats();
  const [active, setActive] = useState<Chat>(emptyChat);
  const [assets, setAssets] = useState<Asset[]>();
  const [libraryFailed, setLibraryFailed] = useState(false);
  const plan = active.turns.at(-1)?.plan;
  const [templates, setTemplates] = useState<Template[]>([]);
  const [files, setFiles] = useState<Bound>({});

  const [cols, setCols] = useState<Columns>({});
  const [mapping, setMapping] = useState<Mapping>(mappings({}));
  const needsClass =
    !!files.firstGrid && plan?.roles.some((r) => r.id === 'firstGrid') && !mapping.targetClass.trim();
  const [error, fail] = useState('');
  const [busy, wait] = useState('');
  const [out, setOut] = useState<Outcome[]>([]);
  const [saveName, setSaveName] = useState('');
  const [saved, setSaved] = useState(false);
  const [inputs, setInputs] = useState<Inputs>(emptyInputs);
  const [raw, setRaw] = useState<SpatialData>({});
  const [date, setDate] = useState('');
  const [approved, approve] = useState(false);
  const [unsaved, setUnsaved] = useState<Report>();
  const bound = inputs.sheets.length > 0 || Object.keys(files).length > 0;
  const missing =
    plan?.roles.filter((r) => !r.builtin && (r.id === 'observations' ? !inputs.sheets.length : !files[r.id]))
      .length || 0;
  const review = useMemo(
    () =>
      plan?.table && plan.design && inputs.sheets.length
        ? preview(plan.table, plan.design.intent, inputs)
        : undefined,
    [plan, inputs],
  );
  const spatial = useMemo(
    () => (plan?.domain === 'custom' && !plan.table ? spatialReview(plan, raw, mapping, date) : undefined),
    [plan, raw, mapping, date],
  );
  const [comparisons, report] = useState<Comparison>();
  const issue =
    review?.issue ||
    spatial?.issue ||
    (needsClass ? '请核对类别编码' : '') ||
    (plan?.alternatives.length && !plan.selection.length ? '请选择至少一个统计口径' : '');
  const blocked = !!plan?.design?.blockers.length;
  const completed = !!comparisons || !!out.length;
  const ready = !blocked && !missing && !issue;
  const custom = plan?.domain === 'custom';
  const status = completed
    ? unsaved
      ? '完成 · 未保存'
      : '运行完成'
    : blocked
      ? '方案待调整'
      : missing
        ? missing + ' 项数据待绑定'
        : issue
          ? '数据待核对'
          : custom && !approved
            ? '待确认处理规则'
            : '可运行';
  const protect = bound || !!unsaved || saving || !!busy;
  useEffect(() => {
    if (!protect) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [protect]);
  function canLeave() {
    return (
      !(bound || unsaved) ||
      window.confirm(
        (unsaved ? '还有未保存的结果。' : '') +
          '切换后会清除本页文件和字段绑定，已保存的运行记录仍在原对话中。继续吗？',
      )
    );
  }
  async function archive(record: Report) {
    setUnsaved(record);
    wait('保存运行记录');
    try {
      const saved = await saveResult(active.id, record);
      setActive((c) =>
        c.id === active.id
          ? { ...c, results: [saved, ...(c.results ?? []).filter((r) => r.id !== saved.id)] }
          : c,
      );
      setUnsaved(undefined);
      fail('');
    } catch (e) {
      fail('结果未保存 · ' + (e as Error).message + '。可重试或下载摘要。');
    } finally {
      wait('');
    }
  }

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
    approve(false);
    if (plan?.table && next.table && next.table.variables.join('|') !== plan.table.variables.join('|'))
      remap(next);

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
    setInputs(emptyInputs());
    setRaw({});
    setDate('');
    approve(false);

    setFiles({});
    setCols({});
    setMapping(mappings({}));
  }
  function remap(next: Plan) {
    if (!next.table || !inputs.sheets.length) return;
    const bindings = inputs.bindings.map((b, i) =>
      next.table?.variables[i] === plan?.table?.variables[i] ? b : { ...b, field: '', unit: '' },
    );
    setInputs(assign(next.table, { ...inputs, bindings }, inputs.sheets));
  }
  function open(c = emptyChat()) {
    setUnsaved(undefined);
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
    if (!canLeave()) return;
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
    if (unsaved) {
      fail('请先重试保存或下载未保存的结果。');
      return;
    }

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
      const now = next.design?.intent;
      approve(false);
      if (plan?.domain !== next.domain || !!plan?.table !== !!next.table) {
        if (bound && !canLeave()) {
          setQ(question);
          return;
        }
        resetFiles();
      } else if (next.table) remap(next);
      // A changed scope invalidates approval, not the user's local files.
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
      const c = await columns(file, 'areas', (rows) => setRaw((p) => ({ ...p, areas: rows })));
      approve(false);
      setFiles((f) => ({ ...f, areas: file }));
      setCols((p) => ({ ...p, areas: c }));
      setMapping((m) => ({ ...m, code: 'code', name: 'name' }));
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait('');
    }
  }
  function updateInputs(next: Inputs) {
    setInputs(next);
    report(undefined);
    approve(false);
    fail('');
  }
  async function addSheets(files: File[]) {
    if (!plan?.table || !files.length) return;
    wait('读取数据表');
    try {
      if (inputs.sheets.length + files.length > 6) throw Error('最多同时导入 6 张表，请移除不用的表格');
      const incoming = await Promise.all(files.map(readSheet));
      updateInputs(assign(plan.table, inputs, [...inputs.sheets, ...incoming]));
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait('');
    }
  }
  async function bind(role: Role, file?: File) {
    if (!file) return;
    if (role === 'observations') return addSheets([file]);
    approve(false);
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
      const c = await columns(file, role, (rows) => setRaw((p) => ({ ...p, [role]: rows })));
      if (role === 'eventTable') setDate(c.find((k) => /^(日期|批准日期|date|year|年份)$/i.test(k)) || '');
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
    approve(false);
    setRaw((p) => ({ ...p, [role]: undefined }));
    if (role === 'eventTable') setDate('');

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
    if (!plan || !ready || unsaved || (custom && !approved)) return;
    if (missing) {
      fail('请补齐待绑定的数据角色');
      return;
    }
    fail('');
    setOut([]);
    report(undefined);
    wait('核对方案');
    try {
      const valid = await request<Plan>('/guide/confirm', { plan });
      if (valid.table && review?.data) {
        const data = review.data;
        wait('比较所选指标');
        const result = compareRows(valid.table, data.cols, data.rows).map((pair) => ({
          ...pair,
          xKey: data.details.find((d) => d.name === pair.left)!.field,
          yKey: data.details.find((d) => d.name === pair.right)!.field,
        }));
        report(result);
        const used = inputs.sheets.filter((s) => data.details.some((d) => d.id === s.id));
        const notes = used.map(
          (s) =>
            s.name +
            ' · 对齐列 ' +
            [s.key, s.object].filter(Boolean).join(' + ') +
            (s.sentinel ? ' · 缺失标记 ' + s.sentinel : ''),
        );
        await archive(
          makeReport(
            valid,
            used.map((s) => s.name),
            notes,
            [],
            data,
            result,
          ),
        );
        requestAnimationFrame(() =>
          document.querySelector('.gs-results')?.scrollIntoView({ block: 'nearest' }),
        );
        return;
      }
      const prepared: Bound = {};
      for (const { id } of valid.roles) if (files[id]) prepared[id] = files[id];
      if (prepared.eventTable && date && spatial?.events)
        prepared.eventTable = filteredLedger(prepared.eventTable, spatial.events);
      const results =
        valid.domain === 'custom'
          ? await executeCustom(valid, prepared, mapping, wait)
          : await executeBuiltin(valid, wait);
      setOut(results);
      await archive(
        makeReport(
          valid,
          valid.roles.flatMap((r) => (files[r.id] ? [files[r.id]!.name] : [])),
          spatial?.details ?? [],
          results,
        ),
      );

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
    if (!canLeave()) return;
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
        if (!settings && active.id === item.id && !canLeave()) return;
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
          if ((event.target as Element).closest('.guide-save,.prep-approval,.scope-editor')) return;
          approve(false);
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
            <Proposal plan={plan} change={setPlan} status={status} />
            {!!active.results?.length && (
              <a className="record-jump" href="#gp-records">
                查看 {active.results.length} 条运行记录{custom && !bound ? ' · 重新计算需绑定文件' : ''} ↓
              </a>
            )}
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
              <Sources plan={plan} />
              {custom && (
                <p className="gp-note prep-risk">
                  刷新或离开会清除本页绑定和预览。确认运行后，文件名、处理摘要与结果随对话保存在服务器，删除对话或到期后移除。
                  {plan.table
                    ? '本地 CSV 原文不上传，复算时需重新导入。'
                    : '空间文件需上传计算，生成的研究项目单独保留。此处不备份原文件。'}
                  数据集库中已有文件不受影响。
                </p>
              )}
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
                          : r.id === 'observations' && inputs.sheets.length
                            ? '已绑定 · ' + inputs.sheets.map((s) => s.name).join('、')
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
                          if (!busy)
                            void (r.id === 'observations'
                              ? addSheets([...e.dataTransfer.files])
                              : bind(r.id, e.dataTransfer.files[0]));
                        }}
                      >
                        <label>
                          {r.id === 'observations' ? '添加 CSV' : files[r.id] ? '更换' : '选择文件'}
                          <input
                            type="file"
                            accept={accept[r.id]}
                            multiple={r.id === 'observations'}
                            onChange={(e) => {
                              if (r.id === 'observations') void addSheets(Array.from(e.target.files || []));
                              else void bind(r.id, e.target.files?.[0]);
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
              {plan.table && inputs.sheets.length > 0 && (
                <PrepareTables table={plan.table} inputs={inputs} change={updateInputs} data={review?.data} />
              )}
              {!plan.table &&
                plan.roles.map(
                  (r) =>
                    raw[r.id] && (
                      <details className="prep" key={r.id}>
                        <summary>
                          {r.label} · {raw[r.id]!.length} 行 · 预览字段
                        </summary>
                        <Sample fields={cols[r.id] || []} rows={raw[r.id]!} />
                      </details>
                    ),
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
                  {raw.eventTable && plan.roles.some((r) => r.id === 'eventTable') && (
                    <label className="guide-field">
                      日期筛选列
                      <select value={date} onChange={(e) => setDate(e.target.value)}>
                        <option value="">已手工筛选</option>
                        {cols.eventTable?.map((k) => (
                          <option key={k}>{k}</option>
                        ))}
                      </select>
                    </label>
                  )}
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
                        onChange={(e) => {
                          const targetClass = e.target.value;
                          setMapping({ ...mapping, targetClass });
                          setPlan({
                            ...plan,
                            design: describe(plan, readIntent({ ...plan.design?.intent, targetClass })),
                          });
                        }}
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
              {custom && !plan.table && bound && (
                <div className="prep">
                  <h4>运行前核对</h4>
                  {spatial?.details.map((p, i) => (
                    <p key={i}>{p}</p>
                  ))}
                </div>
              )}
              {issue && <p className="gp-warning">{issue}</p>}
              <small>{plan.note}</small>
            </section>
            {!!plan.design?.questions.length && !comparisons && !out.length && (
              <section>
                <h3>
                  {plan.table && !plan.design.intent.uncertain?.length
                    ? '未指定的条件（可选）'
                    : '还需要确认'}
                </h3>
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
        {actionable && !completed && (
          <>
            {custom && ready && (
              <label className="prep-approval">
                <input type="checkbox" checked={approved} onChange={(e) => approve(e.target.checked)} />
                已核对范围、年份、对象、单位与上述处理规则，确认使用这些数据
              </label>
            )}
            <div className="guide-actions">
              <span>{issue || status}</span>
              <button
                type="button"
                className="guide-primary"
                disabled={!!busy || !ready || !!unsaved || (custom && !approved)}
                onClick={() => void run()}
              >
                {busy || '确认并运行'}
              </button>
            </div>
          </>
        )}
        <Records
          items={active.results ?? []}
          unsaved={unsaved}
          retry={() => unsaved && void archive(unsaved)}
        />
      </fieldset>
    </PlannerShell>
  );
}
