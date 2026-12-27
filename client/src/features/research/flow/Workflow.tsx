import { studyPeriod } from '../studyScope';
import { categoryComparison } from './categoryCompare';
import { Measure } from '../regions/Measure';
import { Project } from '../Project';
import { layout } from './model';
import { lisaColors } from '../regions/lisaColors';
import { MoranStudy, type Topic } from '../regions/MoranStudy';
import { RegionalResult } from '../regions/Result';
import type { Region } from '../regions/data';
import type { ReactNode } from 'react';
import type { Map as GLMap } from 'maplibre-gl';
import { StudioMap } from '../StudioMap';
import { scale, fieldInfo, defaultPlan, type Unit } from '../pivot';
import { getCell, tag } from './model';
import { Bottom } from './Bottom';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, ArrowUpRight, CheckCircle2, Download, Grid2X2, Upload, X } from 'lucide-react';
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
import './workspace.css';

const empty: Document = { graph: null, outputs: {}, revision: 0, history: [] };
import type { Shot } from '../scenes/model';
type Props = {
  review?: Shot;
  layers: ReactNode;
  maps: Set<GLMap>;
  right: boolean;
  templatesKey: number;
  evidenceKey: number;
  onSave: (
    p: Plan,
    units: Unit[],
    code: string,
    branch: string,
    artifact: string,
    extra?: Partial<Shot>,
  ) => void;
  drawView: (v: Partial<View>) => void;
  onTrack: (c: string) => void;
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
  preferredArtifact?: string;
  suspended: boolean;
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
  review,
  fromStudio,
  preferred,
  preferredArtifact,
  suspended,
  pack,
  runId,
  title,
  plan,
  code,
  view,
  binding,
  layers,
  maps,
  right,
  templatesKey,
  evidenceKey,
  onSave,
  drawView,
  onTrack: track,
}: Props) {
  const { dark } = useWorkbenchAppearance();
  const region = binding?.mode === 'region' ? (binding as unknown as Region) : undefined;
  const spatial = binding?.mode === 'spatial';
  const density = binding?.fields?.find((f) => f.label === '每百平方公里点位数');
  const paramsUrl = new URLSearchParams(location.search);
  const [data, openData] = useState(paramsUrl.has('data'));
  const [topicKey, showTopic] = useState(review?.topicKey ?? binding?.project?.lisaKey ?? '');
  const [preview, showPreview] = useState<Topic>();
  const [savingTopic, writing] = useState(false);
  const [panel, setPanel] = useState(paramsUrl.has('moran') ? 'moran' : '');
  const [doc, save] = useState(empty),
    [g, draw] = useState(() => {
      const graph = preset(binding?.generic ? (defaultPlan(binding.fields ?? []) ?? plan) : plan);
      if (binding?.reference) {
        const links = binding.fields?.find((f) => f.origin?.prop === 'links');
        if (links)
          for (const [i, b] of branches(graph).entries())
            b.params = {
              row: 'road',
              col: 'base',
              metric: links.key as Plan['metric'],
              k: 3,
              stat: i ? 'distinctEvents' : 'sum',
            };
      }
      if (region && binding?.fields) {
        const f = binding.fields;
        for (const [i, b] of branches(graph).entries()) {
          b.params = {
            ...b.params,
            k: 4,
            row: f.find((field) => field.label === '区域面积')!.key as Plan['row'],
            col: '__all' as Plan['col'],
            metric: (i
              ? region.config.population
                ? f[2].key
                : (density?.key ?? f[0].key)
              : f[0].key) as Plan['metric'],
            stat: i ? 'mean' : 'sum',
          };
        }
      }
      return graph;
    }),
    [selected, select] = useState('pivot0');
  const [undo, push] = useState<Graph[]>([]),
    [redo, queue] = useState<Graph[]>([]),
    [fit, refit] = useState(0);
  const [startAI] = useState(() => new URLSearchParams(location.search).has('copilot'));
  const [shown, showPair] = useState<string[]>([]);
  const [category, chooseCategory] = useState(review?.category);
  const [pair, setPair] = useState<string[] | undefined>(review?.pair),
    [input, compose] = useState(draft);
  const [turns, setTurns] = useState<Turn[]>([]),
    [semantic, model] = useState(false),
    [provider, setProvider] = useState<string>();
  const [tab, setTab] = useState<'flow' | 'compare' | 'history' | 'map'>(
      new URLSearchParams(location.search).has('compare')
        ? 'compare'
        : startAI || !new URLSearchParams(location.search).has('flow')
          ? 'map'
          : 'flow',
    ),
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
  const focusCode = code,
    [action, confirm] = useState<{ text: string; yes: () => void }>();
  const go = useCallback((next: typeof tab) => {
    setTab(next);
    const url = new URL(location.href);
    if (next === 'flow') url.searchParams.set('flow', '');
    else url.searchParams.delete('flow');
    url.searchParams.delete('copilot');
    if (next === 'compare') url.searchParams.set('compare', '');
    else url.searchParams.delete('compare');
    history.replaceState(history.state, '', url);
  }, []);
  const upload = useRef<HTMLInputElement>(null);
  const focus = pack.rows.find((r) => r.code === focusCode) ?? pack.rows[0];
  const n = g.nodes.find((s) => s.id === selected) ?? g.nodes[0],
    out = validOutputs(g, doc);
  const count = Object.keys(out).length,
    locked = !!busy || !ready;
  const changed = doc.graph ? !sameGraph(doc.graph, g) : undo.length > 0;
  const failed = (e: unknown) => fail(e instanceof Error ? e.message : '工作流服务不可用');
  const compatible = useCallback(
    (graph: Graph) => {
      return graph.nodes.every((n) =>
        (n.kind === 'filter'
          ? [n.params.field]
          : n.kind === 'pivot'
            ? [n.params.row, n.params.col, n.params.metric]
            : []
        ).every(
          (k) =>
            String(k) === '__selection' ||
            String(k) === '__all' ||
            binding?.fields?.some((f) => f.key === k) ||
            (!binding?.generic && Object.hasOwn(fields, k)),
        ),
      );
    },
    [binding],
  );
  const firstPlan = useRef(g);
  const [presetId] = useState(() => new URLSearchParams(location.search).get('template'));
  useEffect(() => {
    let dead = false;
    async function load() {
      try {
        const [current, t, r, chat] = await Promise.all([
          request<Document>(runId),
          request<{ templates: Template[] }>('templates'),
          request<{ flows: Run[] }>(''),
          request<{ turns: Turn[]; semantic: boolean; provider?: string }>(runId + '/dialogue'),
        ]);
        if (dead) return;
        let seed = firstPlan.current;
        const project = binding?.project;
        if (!current.graph && project) {
          const previous = project.graph === undefined ? await request<Document>(project.parent) : project;
          if (dead) return;
          if (previous.graph && compatible(previous.graph)) seed = previous.graph;
          const event = binding.fields?.find(
            (f) =>
              f.origin?.kind === 'events' &&
              f.origin?.prop === 'links' &&
              f.origin.version === project.version,
          );
          if (event && seed.nodes.length < 64) {
            const first = branches(seed)[0]?.params;
            const parent = seed.nodes.find((n) => n.kind === 'source')!.id;
            if (first)
              seed = layout({
                nodes: [
                  ...seed.nodes,
                  {
                    kind: 'pivot',
                    id: 'events' + project.version,
                    x: 0,
                    y: 0,
                    parent,
                    params: { ...first, metric: event.key as Plan['metric'], stat: 'distinctEvents' },
                  },
                ],
              });
          }
          for (const lisa of binding.fields ?? []) {
            if (
              lisa.origin?.prop !== 'cluster' ||
              !lisa.origin.options ||
              seed.nodes.length >= 64 ||
              branches(seed).some((b) => b.params.row === lisa.key || b.params.col === lisa.key)
            )
              continue;
            const parent = seed.nodes.find((n) => n.kind === 'source')!.id;
            const field = lisa.origin!.options!.field;
            const metric = binding.fields?.some((f) => f.key === field)
              ? field
              : branches(seed)[0]?.params.metric;
            const sum = /^(个|条|次|人|户|件|批)$/.test(
              binding.fields?.find((f) => f.key === metric)?.unit ?? '',
            );
            if (metric)
              seed = layout({
                nodes: [
                  ...seed.nodes,
                  {
                    kind: 'pivot',
                    id: 'lisa' + lisa.origin.version,
                    parent,
                    x: 0,
                    y: 0,
                    params: {
                      row: lisa.key as Plan['row'],
                      col: '__all' as Plan['col'],
                      metric: metric as Plan['metric'],
                      stat: sum ? 'sum' : 'mean',
                      k: 4,
                    },
                  },
                ],
              });
          }
        }
        const d =
          !current.graph && !presetId && binding?.generic && !fromStudio
            ? await request<Document>(
                runId + '/execute',
                { graph: seed, revision: current.revision, target: 'all', mode: 'all' },
                'POST',
              ).catch((e) => {
                if (!dead) failed(e);
                return current;
              })
            : current;
        if (dead) return;
        save(d);
        setTurns(chat.turns);
        model(chat.semantic);
        setProvider(chat.provider);
        setList(t.templates);
        setRuns(r.flows);
        const saved = t.templates.find((item) => item.id === presetId && compatible(item.graph));
        const graph = saved?.graph ?? d.graph;
        if (review?.pair && review.camera)
          setTimeout(() => maps.forEach((m) => m.jumpTo(review.camera)), 600);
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
            if (preferredArtifact && (!goal || d.outputs[goal.id]?.id !== preferredArtifact)) {
              const archived = await request<Past>(runId + '/artifacts/' + preferredArtifact);
              if (dead) return;
              inspect(archived);
              setTab('history');
              tell('该分支已更新，显示保存时的节点结果');
            }
          } else if (startAI && recent && d.outputs[recent.b.node]?.id === recent.b.artifact && !saved) {
            select(recent.b.node);
            track(recent.focus);
            if (recent.a.node !== recent.b.node && d.outputs[recent.a.node]?.id === recent.a.artifact)
              setPair([recent.a.node, recent.b.node]);
          } else
            select(
              branches(graph).find((x) => x.id === 'events' + binding?.project?.version)?.id ??
                branches(graph).find((x) => x.params.row === binding?.project?.lisaKey)?.id ??
                first(graph),
            );
          refit((f) => f + 1);
        }
        if (saved) tell('模板已绑定当前数据，运行或保存后写入本次流程');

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
  }, [
    runId,
    binding,
    presetId,
    startAI,
    fromStudio,
    preferred,
    plan,
    preferredArtifact,
    compatible,
    track,
    review,
    maps,
  ]);
  useEffect(() => {
    if (!changed) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [changed]);
  useEffect(() => {
    if (note) {
      const timer = setTimeout(() => tell(''), 3500);
      return () => clearTimeout(timer);
    }
  }, [note]);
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
    const step = next.nodes.find((s) => s.id === key);
    if (binding?.generic && step) {
      const p = defaultPlan(binding.fields ?? []);
      if (!p) return fail('透视需要两列且至少一列为数值');
      if (step.kind === 'filter' && step.params.field === 'road') step.params.field = p.metric;
      if (step.kind === 'pivot' && step.params.row === 'base') step.params = p;
    }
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
    if (!compatible(graph)) return fail('当前数据缺少模板字段，请重新绑定数据');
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
    if (codes.length) {
      const cluster = schema.find(
        (f) => f.origin?.prop === 'cluster' && (p.params.row === f.key || p.params.col === f.key),
      );
      display(cluster?.key ?? '');
      select(p.id);
      go('map');
    }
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

  const schema = binding?.fields ?? [];
  const choices = branches(g);
  const active =
    choices.find((b) => b.id === (n.kind === 'diagnosis' ? n.parent : n.id)) ??
    choices.find((b) => b.parent === n.id) ??
    choices[0];
  const result = active && out[active.id];
  const ids = active && out[active.parent!]?.codes;
  const filtered = active && g.nodes.find((x) => x.id === active.parent)?.kind === 'filter';
  const subset = ids ? new Set(ids) : null;
  const rows = subset ? pack.rows.filter((u) => subset.has(u.code)) : filtered ? [] : pack.rows;
  const group = new Set(getCell(result, focus.code)?.codes);
  const [brushed, brush] = useState<string[]>(review?.brush ?? []);
  const period = studyPeriod(binding);
  function capture() {
    if (!active || !result) return;
    const m = [...maps][0];
    const camera = m && {
      center: m.getCenter().toArray(),
      zoom: m.getZoom(),
      pitch: m.getPitch(),
      bearing: m.getBearing(),
    };
    const side = (id: string) => {
      const b = choices.find((a) => a.id === id);
      if (!b || !out[id] || !camera) return;
      const codes = out[b.parent!]?.codes ?? pack.rows.map((u) => u.code);
      const topicKey =
        schema.find((f) => f.origin?.prop === 'cluster' && (f.key === b.params.row || f.key === b.params.col))
          ?.key ?? '';
      return {
        branch: id,
        plan: b.params,
        artifact: out[id].id,
        code: focus.code,
        run: runId,
        view: { ...view, color: b.params.metric, solid: camera.pitch > 0 },
        topicKey,
        n: codes.length,
        codes,
        category,
        camera,
      };
    };
    if (tab === 'compare') {
      const a = side(shown[0]),
        b = side(shown[1]);
      if (!a || !b) return fail('请先运行两个比较分支');
      const keep = new Set(a.codes);
      const pair = [a, b].map((side) => choices.find((branch) => branch.id === side.branch)!);
      const aligned =
        category && categoryComparison([pair[0], pair[1]], schema, out, pack.rows)?.select(category);
      const samples = pair
        .map((p, i) => {
          const cell = aligned ? aligned.cells[i] : getCell(out[p.id], focus.code);
          return (i ? '右' : '左') + '样本 ' + out[p.id].count + ' · 组内 ' + (cell?.codes.length ?? 0);
        })
        .join(' / ');
      return onSave(
        a.plan,
        pack.rows.filter((u) => keep.has(u.code)),
        a.code,
        a.branch,
        a.artifact,
        { ...a, peer: b, context: { samples, period } },
      );
    }
    onSave(active.params, rows, focus.code, active.id, result.id, {
      brush: brushed,
      context: { samples, period },
      topicKey,
      view: topic?.field ? { ...view, color: topic.field as View['color'] } : view,
    });
  }
  const locate = (key: string) => {
    brush([]);
    track(key);
    go('map');
    const target = pack.rows.find((u) => u.code === key);
    if (target)
      window.setTimeout(
        () =>
          maps.forEach((m) =>
            m.easeTo({
              center: target.anchor,
              zoom: pack.rows.length > 2000 ? 12.6 : 9.15,
              pitch: view.solid ? 24 : 0,
              duration: 750,
            }),
          ),
        390,
      );
  };
  useEffect(() => {
    if (templatesKey) go('flow');
  }, [templatesKey, go]);
  function pick(key: string) {
    brush([]);
    track(key);
  }
  const topicField = schema.find((f) => f.key === topicKey);
  const origin = topicField?.origin;
  const topic =
    preview ??
    (origin
      ? ({
          label: origin.title ?? topicField!.label,
          field: origin.options?.field,
          weights: origin.options?.contiguity,
          I: origin.globalI,
          p: origin.globalP,
          alpha: origin.alpha,
          correction: origin.correction,
          permutations: origin.options?.permutations,
          clusters: Object.fromEntries(pack.rows.map((r) => [r.code, String(r[topicKey as Plan['row']])])),
        } as Topic)
      : undefined);
  function display(k: string) {
    showPreview(undefined);
    showTopic(k);
    brush([]);
  }
  async function branchSelection(codes: string[]) {
    if (locked || !active || !codes.length) return;
    if (g.nodes.length > 62) return fail('当前流程没有足够节点空间');
    const filterId = 'sel' + crypto.randomUUID(),
      pivotId = 'br' + crypto.randomUUID();
    const domain = new Set(rows.map((u) => u.code));
    codes = codes.filter((k) => domain.has(k));
    if (!codes.length) return fail('选中单元不在当前分支中');
    const next = layout({
      nodes: [
        ...g.nodes,
        {
          kind: 'filter',
          parent: active.parent,
          id: filterId,
          x: 0,
          y: 0,
          params: { field: '__selection' as Plan['metric'], op: 'eq', value: codes.length, codes },
        },
        { ...active, id: pivotId, parent: filterId },
      ],
    });
    wait('正在创建选区分支');
    try {
      const d = await request<Document>(
        runId + '/execute',
        { graph: next, revision: doc.revision, target: 'all', mode: 'all' },
        'POST',
      );
      push([...undo, g]);
      queue([]);
      draw(next);
      save(d);
      brush([]);
      select(pivotId);
      refit((f) => f + 1);
      tell('已创建选区分支 · ' + codes.length + ' 个单元');
    } catch (e) {
      failed(e);
    } finally {
      wait('');
    }
  }
  if (suspended) return null;
  const samples =
    '样本 ' +
    rows.length +
    (brushed.length ? ' · 框选 ' + brushed.length : !topic && result ? ' · 定位同组 ' + group.size : '');
  return (
    <div className={'research wf desk ' + (dark ? 'dark' : '')} data-revision={doc.revision}>
      {panel === 'moran' && (
        <MoranStudy
          preview={(t) => {
            go('map');
            brush([]);
            showPreview(t);
          }}
          runId={runId}
          close={() => setPanel('')}
        />
      )}
      {spatial && panel === 'measure' && (
        <Measure prior={binding} from={binding?.project?.root ?? runId} close={() => setPanel('')} />
      )}
      {panel && panel !== 'moran' && region && (
        <RegionalResult
          runId={binding?.project?.root ?? runId}
          region={region}
          focus={focus}
          initialPanel={panel}
          close={() => setPanel('')}
        />
      )}
      {tab === 'map' ? (
        data ? (
          <Project
            mappedField={preview ? preview.field : (topicField?.key ?? view.color)}
            id={runId}
            count={pack.rows.length}
            binding={binding}
            close={() => openData(false)}
            showLisa={display}
            onColor={(k) => {
              display('');
              drawView({ color: k as View['color'] });
            }}
          />
        ) : (
          layers
        )
      ) : tab === 'flow' ? (
        <Inspector
          schema={schema}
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
          data={() =>
            leave(() => (spatial ? setPanel('measure') : region ? setPanel('rerun') : library(true)))
          }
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
      ) : null}
      <main className="desk-main">
        <div className="desk-tools">
          <nav>
            {(['map', 'flow', 'compare'] as const).map((id, i) => (
              <button key={id} aria-pressed={tab === id} onClick={() => go(id)}>
                {['地图', '流程', '双屏对比'][i]}
              </button>
            ))}
          </nav>
          <div className="desk-gap" />
          {tab === 'map' && (
            <button aria-pressed={data} onClick={() => openData(!data)}>
              研究数据
            </button>
          )}
          {tab === 'map' && <button onClick={() => setPanel('moran')}>空间集聚</button>}
          {spatial && <button onClick={() => setPanel('measure')}>调整测度</button>}
          {region && tab === 'flow' && (
            <>
              <button onClick={() => setPanel('rerun')}>输入与重算</button>
              <button onClick={() => setPanel('tool')}>存为工具</button>
            </>
          )}
          {tab === 'flow' && <button onClick={() => show(true)}>模板</button>}
          <button aria-pressed={tab === 'history'} onClick={() => go(tab === 'history' ? 'map' : 'history')}>
            运行记录
          </button>
          {changed && (
            <button disabled={locked} onClick={() => execute('save')}>
              保存草稿
            </button>
          )}
          {(!result || changed || tab === 'flow' || count !== g.nodes.length) && (
            <button className="desk-primary" disabled={locked} onClick={() => execute('all')}>
              运行流程
            </button>
          )}
          {result && tab !== 'history' && (
            <button
              disabled={locked || changed || !rows.length || !!preview || tab === 'flow'}
              title={preview ? '请先把空间检验写入项目' : tab === 'flow' ? '切换至地图保存视角' : undefined}
              onClick={capture}
            >
              保存发现
            </button>
          )}
        </div>
        {(tab === 'compare' || tab === 'map' || period.window) && (
          <div className="study-scope">
            <b>
              {tab === 'compare'
                ? '两侧分别计数'
                : tab === 'map'
                  ? samples
                  : tab === 'history' && past
                    ? '节点样本 ' + past.output.count
                    : '输入 ' + pack.rows.length}
            </b>
            <span>{period.label}</span>
          </div>
        )}
        <div className="wf-content">
          {tab === 'flow' && (
            <Canvas
              g={g}
              outputs={out}
              pastOutputs={doc.outputs}
              focus={focus}
              selected={n.id}
              pack={pack}
              title={title}
              region={region}
              measure={spatial ? binding?.plan : undefined}
              runId={binding?.project?.root ?? runId}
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
              schema={schema}
              fit={fit}
            />
          )}
          {ready && tab === 'compare' && (
            <BranchCompare
              period={period}
              runId={runId}
              sharedMaps={maps}
              onPairChange={showPair}
              initialCategory={review?.category}
              onCategoryChange={chooseCategory}
              schema={schema}
              pairIds={pair?.every((id) => branches(g).some((b) => b.id === id)) ? pair : undefined}
              g={g}
              outputs={out}
              pack={pack}
              view={view}
              dark={dark}
              focus={focus}
              setFocus={pick}
              apply={useBranch}
              back={() => go('flow')}
            />
          )}
          {tab === 'map' && (
            <div className="rs-canvas">
              <StudioMap
                camera={review?.camera}
                topic={topic}
                schema={schema}
                pack={pack}
                dark={dark}
                maps={maps}
                view={
                  topic?.field && schema.some((f) => f.key === topic.field)
                    ? { ...view, color: topic.field as View['color'] }
                    : view
                }
                focus={focus}
                selected={
                  new Set(
                    brushed.length
                      ? brushed
                      : topic
                        ? filtered
                          ? ids
                          : undefined
                        : result?.cells?.flatMap((c) => c.codes),
                  )
                }
                group={brushed.length ? new Set(brushed) : !topic && group.size ? group : undefined}
                onPick={(u) => pick(u.code)}
                onBrush={(v) => {
                  brush(v);
                  if (v.length) track(v[0]);
                }}
              />
              <div className="rs-mapbar">
                <div className="rs-seg">
                  {[false, true].map((s) => (
                    <button
                      key={+s}
                      className={s === view.solid ? 'on' : ''}
                      onClick={() => drawView({ solid: s })}
                    >
                      {s ? '3D' : '2D'}
                    </button>
                  ))}
                </div>
                {!topic && binding?.reference && (
                  <div className="rs-seg">
                    {[schema[0], ...schema.filter((f) => f.key === 'base' || f.key === 'road')].map((f) => (
                      <button
                        key={f.key}
                        className={view.color === f.key ? 'on' : ''}
                        onClick={() =>
                          drawView({
                            color: f.key as View['color'],
                            grading: { method: 'quantile', k: 5, zero: true },
                          })
                        }
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                )}
                {!topic && region && (region.config.population || density) && (
                  <div className="rs-seg">
                    {[
                      schema[0],
                      ...(region.config.population ? [schema[2]] : []),
                      ...(density ? [density] : []),
                    ].map((field, i) => (
                      <button
                        key={field.key}
                        className={view.color === field.key ? 'on' : ''}
                        onClick={() => drawView({ color: field.key as View['color'] })}
                      >
                        {i ? field.label : '点位总数'}
                      </button>
                    ))}
                  </div>
                )}
                {brushed.length > 0 && <button onClick={() => brush([])}>框选 {brushed.length} ×</button>}
              </div>
              {!topic && binding?.reference && (
                <div className="ev-key">
                  {fieldInfo(view.color, schema).join(' · ')}
                  <span>
                    {scale(pack.rows, view).colors.map((hex, i) => (
                      <i style={{ background: hex }} key={i} />
                    ))}
                  </span>
                  <small>
                    {scale(pack.rows, view)
                      .cuts.map((x) => x.toFixed(2))
                      .join('  ·  ')}
                  </small>
                  {view.solid && <small>高度 · {fieldInfo(view.height, schema)[0]}</small>}
                  {group.size > 12 && pack.rows.length > 2000 && !brushed.length && (
                    <small>金色轮廓 · 当前分组</small>
                  )}
                </div>
              )}
              {topic && (
                <div className="pr-legend">
                  <div>
                    <b>{topic.label} · LISA</b>
                    <button onClick={() => display('')} title="恢复指标地图">
                      ×
                    </button>
                  </div>
                  {view.solid && <small>高度 · {fieldInfo(view.height, schema)[0]}</small>}
                  <small>
                    全局 I {topic.I?.toFixed(4)} p {topic.p?.toFixed(4) ?? '—'}
                  </small>
                  <small>
                    {topic.weights === 'rook' ? 'Rook' : 'Queen'} · {topic.permutations?.toLocaleString()} 次
                    · {topic.correction === 'bh' ? 'BH 校正' : '未校正'} α {topic.alpha}
                  </small>
                  {Object.entries(lisaColors).map(([k, c]) => {
                    const ids = pack.rows
                      .filter((r) => (topic.clusters[r.code] ?? '缺测') === k)
                      .map((r) => r.code);
                    return ids.length ? (
                      <button
                        key={k}
                        onClick={() => {
                          brush(ids);
                          track(ids[0]);
                        }}
                      >
                        <i style={{ background: c }} />
                        {k} {{ HH: '高–高', LL: '低–低', HL: '高–低', LH: '低–高' }[k]}
                        <span>{ids.length}</span>
                      </button>
                    ) : null;
                  })}
                  {topic.save && (
                    <button
                      disabled={savingTopic}
                      onClick={() => {
                        writing(true);
                        topic
                          .save?.()
                          .catch(failed)
                          .finally(() => writing(false));
                      }}
                    >
                      写入研究表 ↗
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          {tab === 'history' && (
            <div className="wf-history">
              <aside className="rs-scroll">
                <h3>已保存的流程</h3>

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
                    <p>{params(past.node, schema)}</p>
                    <small>结果 #{past.output.id.slice(0, 8)}</small>
                    {past.output.upstream && (
                      <button onClick={() => openArtifact(past.output.upstream!)}>
                        追溯上游 #{past.output.upstream.slice(0, 8)} <ArrowUpRight />
                      </button>
                    )}
                    <p>样本数 {past.output.count}</p>
                    {past.node.kind === 'pivot' && (
                      <p>
                        {fieldInfo(past.node.params.row, schema)[0]} ×{' '}
                        {fieldInfo(past.node.params.col, schema)[0]} ·{' '}
                        {fieldInfo(past.node.params.metric, schema).join(' / ')}
                      </p>
                    )}
                    {past.output.cells?.map((c) => (
                      <div key={c.id} className="wf-stat">
                        <span>
                          格 {c.id} · n={c.codes.length}
                        </span>
                        <b>
                          {past.node.kind === 'pivot' &&
                            signed(c.value, past.node.params.metric, schema, past.node.params.stat)}
                        </b>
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
                    <button onClick={() => download('节点结果', { ...past, period, runId })}>
                      <Download />
                      下载节点结果
                    </button>
                  </>
                )}
              </aside>
            </div>
          )}
        </div>

        {tab !== 'history' && active && (
          <Bottom
            xy={review?.xy}
            selected={brushed.length ? brushed : [focus.code]}
            brush={(ids) => {
              brush(ids);
              if (ids.length) track(ids[0]);
            }}
            onBranch={branchSelection}
            regional={!!region && !topic && !binding?.audits}
            inspector={tab === 'flow' && n.kind === 'pivot'}
            rows={rows}
            dark={dark}
            plan={active.params}
            fields={schema}
            focus={focus}
            pick={pick}
            set={(params) => replace({ ...active, params })}
            branch={active.id}
            choose={(id) => {
              const step = choices.find((b) => b.id === id);
              const cluster = schema.find(
                (f) =>
                  f.origin?.prop === 'cluster' &&
                  step &&
                  (f.key === step.params.row || f.key === step.params.col),
              );
              display(cluster?.key ?? '');
              select(id);
            }}
            options={choices.map((b) => ({
              id: b.id,
              label:
                tag(b, g) +
                ' · ' +
                (region ? fieldInfo(b.params.metric, schema)[0] + ' · ' : '') +
                params(b, schema),
            }))}
            pending={!result}
          />
        )}
        {(busy || error || note) && (
          <button
            className="desk-message"
            role={error ? 'alert' : 'status'}
            onClick={() => {
              fail('');
              tell('');
            }}
          >
            {busy || error || note}
          </button>
        )}
      </main>
      {right && (
        <Copilot
          topicActive={!!topic}
          mapMetric={(key) => {
            drawView({ color: key as View['color'] });
            go('map');
          }}
          locate={locate}
          schema={schema}
          evidenceKey={evidenceKey}
          g={g}
          runId={runId}
          revision={doc.revision}
          pack={pack}
          view={view}
          focus={focus}
          setFocus={pick}
          outputs={out}
          selected={n}
          select={select}
          turns={turns}
          semantic={semantic}
          provider={provider}
          input={input}
          compose={compose}
          locked={locked}
          wait={wait}
          ready={!changed && !!doc.graph && count === g.nodes.length}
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
      {templates && (
        <div
          className="wf-shade"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) show(false);
          }}
        >
          <section role="dialog" aria-label="分析模板" className="wf-templates rs-scroll">
            <div>
              <h2>分析模板</h2>
              <button title="关闭模板" onClick={() => show(false)}>
                <X />
              </button>
            </div>
            <p>模板将绑定到当前数据版本。</p>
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
            {prebuilt
              .filter((t) => compatible(t.graph))
              .map((t) => (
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
