import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Download,
  FolderOpen,
  GitBranch,
  Grid2X2,
  History,
  LayoutTemplate,
  LoaderCircle,
  Moon,
  Network,
  Play,
  Save,
  Split,
  Sparkles,
  Sun,
  Upload,
  X,
} from 'lucide-react';
import { useWorkbenchAppearance } from '../../../layouts/WorkbenchTheme';
import { fields, initial, signed, type Pack, type Plan, type View } from '../pivot';
import { Library, type Binding } from '../Library';
import { Canvas } from './Canvas';
import { Inspector } from './Inspector';
import { Copilot, type Turn } from './Copilot';
import { BranchCompare } from './Compare';
import {
  params,
  names,
  branches,
  add,
  remove,
  fork,
  sameGraph,
  request,
  preset,
  validOutputs,
  download,
  type Branch,
  type Graph,
  type Document,
  type Step,
  type Output,
  type Template,
} from './model';
import './editor.css';

const empty: Document = { graph: null, outputs: {}, revision: 0, history: [] };
type Props = {
  draft: string;
  fromStudio: boolean;
  preferred?: string;
  pack: Pack;
  runId: string;
  title: string;
  plan: Plan;
  code: string;
  view: View;
  binding?: Binding;
  close: () => void;
  apply: (plan: Plan, codes: string[], focus: string, id: string) => void;
};
const prebuilt = [
  { name: '分组敏感性', description: '对比三分位与四分位，检查小样本格。', graph: preset() },
  { name: '均值与中位数', description: '固定行列分组，比较两种汇总方式。', graph: preset(initial, 'median') },
  {
    name: '路网覆盖检验',
    description: '在第二条分支排除路网密度为零的单元。',
    graph: preset(initial, 'roads'),
  },
];
type Past = { node: Step; output: Output };
type Run = { id: string; title: string; date: string; count: number; revision: number };

const first = (graph: Graph) => branches(graph)[0]?.id ?? graph.nodes[0].id;
export default function Workflow({
  draft,
  fromStudio,
  preferred,
  pack,
  runId,
  title,
  plan,
  code,
  view,
  binding,
  close,
  apply,
}: Props) {
  const { dark, changeMode } = useWorkbenchAppearance();
  const [doc, save] = useState(empty),
    [g, draw] = useState(() => preset(plan)),
    [selected, select] = useState('pivot0');
  const [undo, push] = useState<Graph[]>([]),
    [redo, queue] = useState<Graph[]>([]),
    [fit, refit] = useState(0);
  const [startAI] = useState(() => new URLSearchParams(location.search).has('copilot'));
  const [pair, setPair] = useState<string[]>(),
    [input, compose] = useState(draft);
  const [turns, setTurns] = useState<Turn[]>([]),
    [semantic, model] = useState(false);
  const [tab, setTab] = useState<'flow' | 'compare' | 'history' | 'copilot'>(startAI ? 'copilot' : 'flow'),
    [templates, show] = useState(false),
    [catalog, library] = useState(false),
    [list, setList] = useState<Template[]>([]),
    [runs, setRuns] = useState<Run[]>([]);
  const [rebind, setRebind] = useState<string>();
  const [past, inspect] = useState<Past>(),
    [name, rename] = useState(''),
    [busy, wait] = useState('正在读取流程'),
    [error, fail] = useState(''),
    [note, tell] = useState(''),
    [ready, setReady] = useState(false);
  const [focusCode, track] = useState(code),
    [action, confirm] = useState<{ text: string; yes: () => void }>();
  function go(next: typeof tab) {
    setTab(next);
    const url = new URL(location.href);
    if (next === 'copilot') url.searchParams.set('copilot', '');
    else url.searchParams.delete('copilot');
    history.replaceState(history.state, '', url);
  }
  const upload = useRef<HTMLInputElement>(null);
  const focus = pack.rows.find((r) => r.code === focusCode) ?? pack.rows[0];
  const n = g.nodes.find((s) => s.id === selected) ?? g.nodes[0],
    out = validOutputs(g, doc);
  const count = Object.keys(out).length,
    locked = !!busy || !ready;
  const changed = doc.graph ? !sameGraph(doc.graph, g) : undo.length > 0;
  const failed = (e: unknown) => fail(e instanceof Error ? e.message : '工作流服务不可用');
  const [presetId] = useState(() => new URLSearchParams(location.search).get('template'));
  useEffect(() => {
    let dead = false;
    async function load() {
      try {
        const [d, t, r, chat] = await Promise.all([
          request<Document>(runId),
          request<{ templates: Template[] }>('templates'),
          request<{ flows: Run[] }>(''),
          request<{ turns: Turn[]; semantic: boolean }>(runId + '/dialogue'),
        ]);
        if (dead) return;
        save(d);
        setTurns(chat.turns);
        model(chat.semantic);
        setList(t.templates);
        setRuns(r.flows);
        const saved = t.templates.find((item) => item.id === presetId);
        const graph = saved?.graph ?? d.graph;
        if (presetId) {
          const url = new URL(location.href);
          url.searchParams.delete('template');
          history.replaceState(history.state, '', url);
          if (!saved) fail('找不到指定模板，已打开当前研究区的流程');
          else if (d.graph && !sameGraph(d.graph, saved.graph)) push([d.graph]);
        }
        if (graph) {
          draw(graph);
          const recent = chat.turns[0];
          if (fromStudio && !saved) {
            const available = branches(graph);
            const goal =
              available.find((s) => s.id === preferred) ??
              available.find((s) => Object.entries(plan).every(([k, v]) => s.params[k as keyof Plan] === v));
            select(goal?.id ?? first(graph));
          } else if (startAI && recent && d.outputs[recent.b.node]?.id === recent.b.artifact && !saved) {
            select(recent.b.node);
            track(recent.focus);
            if (recent.a.node !== recent.b.node && d.outputs[recent.a.node]?.id === recent.a.artifact)
              setPair([recent.a.node, recent.b.node]);
          } else select(first(graph));
          refit((f) => f + 1);
        }
        if (saved) tell('模板已绑定当前数据，运行或保存后写入本次流程');
        if (!d.graph && !saved) tell('已按工作台参数建立两条分支，点击「运行流程」开始计算');
        setReady(true);
      } catch (e) {
        if (!dead) failed(e);
      } finally {
        if (!dead) wait('');
      }
    }
    void load();
    return () => {
      dead = true;
    };
  }, [runId, presetId, startAI, fromStudio, preferred, plan]);
  useEffect(() => {
    if (!changed) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [changed]);
  function change(next: Graph, fitView = false, chosen = n.id) {
    if (locked || sameGraph(g, next)) return;
    if (next.nodes.length > 64) {
      fail('最多支持 64 个节点');
      return;
    }
    push((prev) => [...prev.slice(-39), g]);
    queue([]);
    draw(next);
    select(next.nodes.some((s) => s.id === chosen) ? chosen : first(next));
    fail('');
    tell('');
    if (fitView) refit((f) => f + 1);
  }
  function travel(back: boolean) {
    const stack = back ? undo : redo,
      last = stack.at(-1);
    if (!last || locked) return;
    (back ? push : queue)(stack.slice(0, -1));
    (back ? queue : push)((prev) => [...prev, g]);
    draw(last);
    select(last.nodes.some((s) => s.id === selected) ? selected : first(last));
    refit((f) => f + 1);
    fail('');
    tell('');
  }
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (catalog || locked) return;
      if (e.key === 'Escape') {
        if (action) confirm(undefined);
        else if (templates) show(false);
        return;
      }
      if (
        action ||
        templates ||
        tab !== 'flow' ||
        !(e.ctrlKey || e.metaKey) ||
        (e.target instanceof HTMLElement && e.target.closest('input,select,textarea,[contenteditable]'))
      )
        return;
      const key = e.key.toLowerCase();
      if (key === 'z' || key === 'y') {
        e.preventDefault();
        travel(key === 'z' && !e.shiftKey);
      }
      if (key === 's') {
        e.preventDefault();
        if (changed || !doc.graph) void execute('save');
      }
      if (key === 'enter') {
        e.preventDefault();
        void execute('all');
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  function create([next, key]: [Graph, string]) {
    change(next, true, key);
  }
  function duplicate() {
    const branch = branches(g).find((s) => s.id === (n.kind === 'diagnosis' ? n.parent : n.id));
    if (branch) create(fork(g, branch));
  }
  function addPivot() {
    const source = ['source', 'filter'].includes(n.kind)
      ? n
      : (g.nodes.find((s) => s.id === n.parent && s.kind === 'filter') ??
        g.nodes.find((s) => s.kind === 'source')!);
    create(add(g, source, 'pivot'));
  }
  function replace(step: Step) {
    change({ nodes: g.nodes.map((s) => (s.id === step.id ? step : s)) });
  }
  function loadGraph(graph: Graph) {
    change(graph, true, first(graph));
    show(false);
    go('flow');
    tell('模板已展开，可编辑后运行。已有结果保留在运行记录中。');
  }
  function leave(fn: () => void) {
    if (changed) confirm({ text: '离开会丢弃未保存的改动，是否继续？', yes: fn });
    else fn();
  }
  async function execute(mode: 'save' | 'all' | 'step' | 'downstream', key = n.id) {
    if (locked) return;
    const saving = mode === 'save';
    wait(saving ? '正在保存' : '正在执行');
    fail('');
    tell('');
    try {
      const body = { graph: g, revision: doc.revision };
      const result = await request<Document>(
        runId + (saving ? '' : '/execute'),
        saving ? body : { ...body, target: mode === 'all' ? 'all' : key, mode },
        saving ? 'PUT' : 'POST',
      );
      save(result);
      draw(result.graph!);
      const ran = result.executed?.length || 0;
      const remain = g.nodes.length - Object.keys(result.outputs).length;
      tell(
        saving
          ? '流程已保存 · v' + result.revision
          : '执行 ' +
              ran +
              ' 步 · 复用 ' +
              (g.nodes.length - ran - remain) +
              ' 步' +
              (remain ? ' · 待重算 ' + remain + ' 步' : ''),
      );
    } catch (e) {
      failed(e);
    } finally {
      wait('');
    }
  }
  async function saveTemplate(label: string, graph: Graph) {
    if (!label.trim() || locked) return;
    wait('保存模板');
    fail('');
    try {
      const saved = await request<Template>('templates', { name: label.trim(), graph });
      setList((current) => [saved, ...current]);
      rename('');
      tell('模板已保存 · ' + saved.name);
    } catch (e) {
      failed(e);
    } finally {
      wait('');
    }
  }
  async function importFile(file: File) {
    try {
      if (file.size > 100000) throw Error('模板文件过大');
      const value = JSON.parse(await file.text());
      if (value.version !== 1 || typeof value.name !== 'string' || !value.graph)
        throw Error('请选择 GeoCSV 工作流模板 v1');
      await saveTemplate(value.name, value.graph);
    } catch (e) {
      failed(e);
    }
  }
  function useBranch(p: Branch) {
    const codes = out[p.id]?.cells?.flatMap((c) => c.codes) ?? [];
    if (codes.length)
      leave(() => apply(p.params, codes, codes.includes(focus.code) ? focus.code : codes[0], p.id));
  }
  async function openArtifact(key: string) {
    wait('读取历史结果');
    fail('');
    try {
      inspect(await request<Past>(runId + '/artifacts/' + key));
    } catch (e) {
      failed(e);
    } finally {
      wait('');
    }
  }
  const historyStep = past && g.nodes.find((s) => s.id === past.node.id && s.kind === past.node.kind);
  return (
    <div className={'research wf ' + (dark ? 'dark' : '')} data-revision={doc.revision}>
      <header className="wf-top">
        <button className="wf-back" onClick={() => leave(close)} disabled={!!busy} title="返回场景工作台">
          <ArrowLeft />
        </button>
        <strong>
          <Network />
          分析工作流
        </strong>
        <span className="wf-project">
          {title}
          <small> {pack.rows.length} 个单元</small>
        </span>
        <nav>
          {(['flow', 'copilot', 'compare', 'history'] as const).map((id, i) => {
            const Icon = [GitBranch, Sparkles, Split, History][i];
            return (
              <button
                key={id}
                disabled={!!busy}
                className={tab === id ? 'active' : ''}
                onClick={() => go(id)}
              >
                <Icon />
                {['流程画布', 'AI 研究', '分支对比', '运行记录'][i]}
              </button>
            );
          })}
        </nav>
        <div className="wf-actions">
          <button title="切换深浅主题" onClick={() => changeMode(dark ? 'light' : 'dark')}>
            {dark ? <Sun /> : <Moon />}
          </button>
          <button onClick={() => show(true)} disabled={locked}>
            <LayoutTemplate />
            模板
          </button>
          <button
            title="保存流程 · Ctrl + S"
            onClick={() => execute('save')}
            disabled={locked || (!changed && !!doc.graph)}
          >
            <Save />
            保存
          </button>
          <button
            className="wf-primary"
            onClick={() => execute('all')}
            disabled={locked}
            title="只执行待更新的节点 · Ctrl + Enter"
          >
            <Play />
            运行流程
          </button>
        </div>
      </header>
      <div className="wf-content">
        {tab === 'flow' && (
          <>
            <Canvas
              g={g}
              outputs={out}
              pastOutputs={doc.outputs}
              focus={focus}
              selected={n.id}
              pack={pack}
              title={title}
              locked={locked}
              select={select}
              change={change}
              run={(key) => {
                select(key);
                void execute('step', key);
              }}
              notice={fail}
              canUndo={!!undo.length}
              canRedo={!!redo.length}
              undo={() => travel(true)}
              redo={() => travel(false)}
              fork={duplicate}
              newPivot={addPivot}
              insert={() => create(add(g, n, 'filter'))}
              compare={() => go('compare')}
              fit={fit}
            />
            <Inspector
              g={g}
              n={n}
              rows={pack.rows}
              out={out}
              runId={runId}
              focus={focus}
              pick={track}
              choose={select}
              edit={replace}
              locked={locked}
              run={execute}
              add={() => create(add(g, n, n.kind === 'pivot' ? 'diagnosis' : 'pivot'))}
              apply={useBranch}
              data={() => leave(() => library(true))}
              drop={() =>
                confirm({
                  text:
                    n.kind === 'filter'
                      ? '移除筛选后，下游将重新连接其上游。'
                      : '确认移除此节点和依赖它的下游节点？',
                  yes: () => change(remove(g, n), true, n.parent),
                })
              }
            />
          </>
        )}
        {tab === 'copilot' && (
          <Copilot
            g={g}
            runId={runId}
            revision={doc.revision}
            pack={pack}
            view={view}
            dark={dark}
            focus={focus}
            setFocus={track}
            outputs={out}
            selected={n}
            select={select}
            turns={turns}
            semantic={semantic}
            input={input}
            compose={compose}
            locked={locked}
            wait={wait}
            ready={!changed && !!doc.graph && count === g.nodes.length}
            prepare={() => execute('all')}
            receive={(d, t) => {
              if (d.executed?.length) {
                push((prev) => [...prev.slice(-39), g]);
                queue([]);
                draw(d.graph!);
                save(d);
                refit((f) => f + 1);
              }
              setTurns((current) => [t, ...current].slice(0, 60));
              select(t.b.node);
              track(t.focus);
              fail('');
              if (t.a.node !== t.b.node) setPair([t.a.node, t.b.node]);
              tell(
                t.executed.length
                  ? '已执行 ' + t.executed.length + ' 步 · 已保留原分支'
                  : '已读取现有结果 · 未重复计算',
              );
            }}
            apply={useBranch}
            canvas={() => go('flow')}
            compare={(a, b) => {
              setPair([a, b]);
              go('compare');
            }}
            inspect={(id) => {
              go('history');
              void openArtifact(id);
            }}
          />
        )}
        {tab === 'compare' && (
          <BranchCompare
            pairIds={pair?.every((id) => branches(g).some((b) => b.id === id)) ? pair : undefined}
            g={g}
            outputs={out}
            pack={pack}
            view={view}
            dark={dark}
            focus={focus}
            setFocus={track}
            apply={useBranch}
            back={() => go('flow')}
          />
        )}
        {tab === 'history' && (
          <div className="wf-history">
            <aside className="rs-scroll">
              <h3>
                <FolderOpen />
                已保存的流程
              </h3>
              <p>每个数据版本独立保存一张画布</p>
              {[
                ...(doc.graph
                  ? [{ id: runId, title, count: g.nodes.length, revision: doc.revision, date: '' }]
                  : []),
                ...runs.filter((r) => r.id !== runId),
              ].map((r) => (
                <button
                  key={r.id}
                  className={r.id === runId ? 'active' : ''}
                  onClick={() => leave(() => location.assign('?studio&flow&run=' + r.id))}
                >
                  <strong>
                    {r.title} · v{r.revision}
                  </strong>
                  <small>
                    {r.count} 步 · {r.id.slice(0, 8)}
                  </small>
                </button>
              ))}
            </aside>
            <section className="rs-scroll">
              <h2>节点运行记录</h2>
              <p>按时间倒序 · 最近 500 条</p>
              {!doc.history.length && <p>运行流程后，在这里查看每次执行的参数和结果。</p>}
              {doc.history.map((h) => (
                <button
                  key={h.id}
                  disabled={!!busy}
                  className={past?.output.id === h.artifact ? 'active' : ''}
                  onClick={() => openArtifact(h.artifact)}
                >
                  <CheckCircle2 />
                  <span>
                    {names[h.kind]} <small>{h.node}</small>
                  </span>
                  <b>{h.count} 个单元</b>
                  <small>{new Date(h.createdAt).toLocaleString()}</small>
                  <ArrowUpRight />
                </button>
              ))}
            </section>
            <aside className="rs-scroll">
              {!past ? (
                <p>选择记录查看当时的结果</p>
              ) : (
                <>
                  <h3>{names[past.node.kind]}</h3>
                  <p>{params(past.node)}</p>
                  <small>结果 #{past.output.id.slice(0, 8)}</small>
                  {past.output.upstream && (
                    <button onClick={() => openArtifact(past.output.upstream!)}>
                      追溯上游 #{past.output.upstream.slice(0, 8)} <ArrowUpRight />
                    </button>
                  )}
                  <p>样本数 {past.output.count}</p>
                  {past.node.kind === 'pivot' && (
                    <p>
                      {fields[past.node.params.row][0]} × {fields[past.node.params.col][0]} ·{' '}
                      {fields[past.node.params.metric].join(' / ')}
                    </p>
                  )}
                  {past.output.cells?.map((c) => (
                    <div key={c.id} className="wf-stat">
                      <span>
                        格 {c.id} · n={c.codes.length}
                      </span>
                      <b>{past.node.kind === 'pivot' && signed(c.value, past.node.params.metric)}</b>
                    </div>
                  ))}
                  {past.output.flags && <p>预警格 {past.output.flags.join('、') || '无'}</p>}
                  {historyStep && historyStep.kind !== 'source' && (
                    <button
                      className="wf-wide"
                      onClick={() => {
                        replace({ ...historyStep, params: past.node.params } as Step);
                        select(historyStep.id);
                        go('flow');
                      }}
                    >
                      恢复该步参数 <ArrowRight />
                    </button>
                  )}
                  <button onClick={() => download('节点结果', past)}>
                    <Download />
                    下载节点结果
                  </button>
                </>
              )}
            </aside>
          </div>
        )}
      </div>
      <footer className="wf-status">
        <span>
          <i />
          {count} / {g.nodes.length} 已完成
        </span>
        <span>{changed ? '有未保存改动' : doc.graph ? '已保存 v' + doc.revision : '新流程'}</span>
        {busy ? (
          <span>
            <LoaderCircle />
            {busy}
          </span>
        ) : error ? (
          <span role="alert">{error}</span>
        ) : (
          <span role="status">
            {note ||
              (tab === 'copilot'
                ? '追问继承当前分支 · 结果按数据版本保存'
                : '拖动端口重连输入 · 拖动空白处平移 · 滚轮缩放')}
          </span>
        )}
        <small>数据版本 {runId.slice(0, 8)}</small>
      </footer>
      {templates && (
        <div
          className="wf-shade"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) show(false);
          }}
        >
          <section role="dialog" aria-label="分析模板" className="wf-templates rs-scroll">
            <div>
              <h2>
                <LayoutTemplate />
                分析模板
              </h2>
              <button title="关闭模板" onClick={() => show(false)}>
                <X />
              </button>
            </div>
            <p>模板保留节点、参数和连接。套用时使用当前研究区的六项指标。</p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void saveTemplate(name, g);
              }}
            >
              <input
                aria-label="模板名称"
                maxLength={80}
                placeholder="为当前流程命名"
                value={name}
                onChange={(e) => rename(e.target.value)}
              />
              <button disabled={locked || !name.trim()} className="wf-primary">
                另存为模板
              </button>
            </form>
            {error && <p role="alert">{error}</p>}
            <h3>内置方法</h3>
            {prebuilt.map((t) => (
              <button key={t.name} className="wf-preset" onClick={() => loadGraph(t.graph)}>
                <Grid2X2 />
                <span>
                  {t.name}
                  <small>{t.description}</small>
                </span>
                <ArrowRight />
              </button>
            ))}
            <div>
              <h3>我的模板 · {list.length}</h3>
              <input
                type="file"
                ref={upload}
                hidden
                accept=".json"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void importFile(file);
                  e.target.value = '';
                }}
              />
              <button onClick={() => upload.current?.click()}>
                <Upload />
                导入 JSON
              </button>
            </div>
            {list.map((t) => (
              <div className="wf-saved" key={t.id}>
                <span>
                  {t.name}
                  <small>
                    {t.graph.nodes.length} 步 · {new Date(t.createdAt).toLocaleString()}
                  </small>
                </span>
                <button
                  title="导出模板"
                  onClick={() => download(t.name, { version: 1, name: t.name, graph: t.graph })}
                >
                  <Download />
                </button>
                <button onClick={() => loadGraph(t.graph)}>套用</button>
                <button
                  title="在新数据上运行模板"
                  onClick={() =>
                    leave(() => {
                      setRebind(t.id);
                      show(false);
                      library(true);
                    })
                  }
                >
                  换数据
                </button>
              </div>
            ))}
            <p>套用会替换画布草稿，可撤销。选择数据源节点可重新绑定其他研究区。</p>
          </section>
        </div>
      )}
      {action && (
        <div className="wf-shade">
          <section className="wf-confirm" role="alertdialog">
            <h3>{action.text}</h3>
            <button onClick={() => confirm(undefined)}>取消</button>
            <button
              className="wf-primary"
              onClick={() => {
                confirm(undefined);
                action.yes();
              }}
            >
              继续
            </button>
          </section>
        </div>
      )}
      {catalog && (
        <Library
          initial={binding}
          workflow
          template={rebind}
          close={() => {
            library(false);
            setRebind(undefined);
          }}
        />
      )}
    </div>
  );
}
