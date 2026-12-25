import { groupSummary as groupTitle } from './model';
import { statLabels, summaryUnit } from '../pivot';
import { useState, useRef, useEffect, lazy, Suspense } from 'react';
import { ArrowUp } from 'lucide-react';
import { Select } from 'antd';
import {
  metrics,
  fieldInfo,
  signed,
  type DataField,
  type Unit,
  type Pack,
  type Plan,
  type View,
} from '../pivot';
import { branches, tag, getCell, request, type Step, type Graph, type Document, type Outputs } from './model';
import { conditions, ideas } from './researchIdeas';
import type { Doc, Hit } from './Reader';
const Reader = lazy(() => import('./Reader'));
type Side = {
  node: string;
  artifact: string;
  tag: string;
  params: Plan;
  label: string;
  metric: string;
  unit: string;
  filters: string[];
  n: number;
  count: number;
  value: number | null;
  min?: number;
  flags?: number;
  exclusion?: string;
};
export type Turn = {
  id: string;
  question: string;
  focus: string;
  name: string;
  answer: string;
  createdAt: string;
  revision: number;
  executed: string[];
  model?: string;
  source: 'rules' | 'semantic' | 'model';
  a: Side;
  b: Side;
  added: string[];
  removed: string[];
  diff: number | null;
};
type Props = {
  topicActive?: boolean;
  schema: DataField[];
  locate: (code: string) => void;
  evidenceKey: number;
  g: Graph;
  pack: Pack;
  outputs: Outputs;
  selected: Step;
  runId: string;
  revision: number;
  mapMetric: (key: string) => void;
  view: View;
  focus: Unit;
  turns: Turn[];
  semantic: boolean;
  provider?: string;
  ready: boolean;
  locked: boolean;
  input: string;
  compose: (v: string) => void;
  select: (id: string) => void;
  setFocus: (code: string) => void;
  wait: (s: string) => void;
  receive: (doc: Document, turn: Turn) => void;

  compare: (a: string, b: string) => void;
  inspect: (id: string) => void;
};
const engines = { rules: '本地规则', semantic: '本地 BGE', model: '云端模型' };

type Evidence = { hits: Hit[]; channel: string; question: string; code: string; branch?: string };
const value = (x: Side, schema: DataField[]) =>
  x.value === null ? '未入样' : signed(x.value, x.params.metric, schema, x.params.stat);
export function Copilot(p: Props) {
  const { runId, focus, turns, pack, g, outputs, selected, locked, ready, revision, input, compose, schema } =
    p;
  const ps = branches(g),
    active =
      ps.find((s) => s.id === (selected.kind === 'diagnosis' ? selected.parent : selected.id)) ?? ps[0];
  const out = active && outputs[active.id],
    cell = getCell(out, focus.code);
  const metric = active?.params.metric ?? p.view.color;
  const [label, unit] = fieldInfo(metric, schema);
  const url = '/api/research/evidence/' + runId;
  const [docs, load] = useState<Doc[]>([]),
    [reading, read] = useState<{ doc: Doc; page: number }>(),
    [result, answer] = useState<Evidence>();
  const [tab, open] = useState<'研究助手' | '知识资料' | '历史'>('研究助手');
  const [mode, switchMode] = useState<'local' | 'auto' | 'model'>('auto'),
    [error, fail] = useState(''),
    [pending, send] = useState(false),
    [scope, setScope] = useState('scene'),
    [version, refresh] = useState(0);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (p.evidenceKey) open('知识资料');
  }, [p.evidenceKey]);
  useEffect(() => {
    let dead = false;
    fetch(url)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw Error(d.error);
        if (!dead) load(d.docs);
      })
      .catch((e) => {
        if (!dead) fail(String(e));
      });
    return () => {
      dead = true;
    };
  }, [url, version]);
  const linked = docs.filter((d) => d.codes.includes(focus.code));
  const flag = g.nodes.find((x) => x.kind === 'diagnosis' && x.parent === active?.id);
  const min = flag?.kind === 'diagnosis' ? flag.params.min : undefined;
  const latest = turns.find((t) => t.b.artifact === out?.id && t.focus === focus.code);
  const previous = turns.find((t) => t.b.artifact === out?.id && t.a.node !== t.b.node);
  const evidence = result?.code === focus.code && result?.branch === out?.id ? result : undefined;
  const categorical =
    p.topicActive ||
    [active?.params.row, active?.params.col].some((key) =>
      schema.some((f) => f.key === key && f.type === 'category'),
    );
  const questions =
    ready && out
      ? schema.length
        ? [
            {
              title: categorical
                ? active.params.stat === 'max'
                  ? '查看组内最小值'
                  : '查看组内最大值'
                : active.params.k === 5
                  ? '改成四分位'
                  : '改成五分位',
              why: categorical ? '按当前类别汇总' : '重新分组',
              question: categorical
                ? active.params.stat === 'max'
                  ? '改用最小值'
                  : '改用最大值'
                : active.params.k === 5
                  ? '改成四分位'
                  : '改成五分位',
            },
            {
              title: active.params.stat === 'mean' ? '改用中位数' : '改用均值',
              why: '调整统计方式',
              question: active.params.stat === 'mean' ? '改用中位数' : '改用均值',
            },
          ]
        : ideas(pack.rows, focus, active.params, out, min, conditions(g, active).length > 0).slice(0, 2)
      : [];
  function show(d: Doc, page = 1) {
    read({ doc: docs.find((x) => x.id === d.id) ?? d, page });
  }
  function badge(d: Doc, page = 1) {
    return (
      <button key={d.id + '-' + page} className="desk-cite" onClick={() => show(d, page)}>
        {d.scene ? '场景原件' : '公共学科知识'} · {d.title}
        {d.pdf ? ' 第 ' + page + ' 页' : ''}
      </button>
    );
  }
  async function upload(f: File) {
    const data = new FormData();
    data.set('file', f);
    data.set('scope', scope);
    if (scope === 'scene') data.set('code', focus.code);
    else data.set('metric', metric);
    send(true);
    fail('');
    try {
      const r = await fetch(url + '/upload', { method: 'POST', body: data });
      const d = await r.json();
      if (!r.ok) throw Error(d.error);
      refresh((v) => v + 1);
    } catch (e) {
      fail(String(e));
    } finally {
      send(false);
    }
  }
  async function ask(q: string, search = false) {
    const question = q.trim();
    if (!question || pending || locked) return;
    fail('');
    send(true);
    try {
      if (
        search ||
        tab === '知识资料' ||
        /为什么|原因|解释|机制|机理|原件|证据|公告|批复|社保|东七村|文献|依据|定义|含义|公式|怎么算|口径|什么是|MAUP|资料|背景|第.{1,3}页/i.test(
          question,
        )
      ) {
        const r = await fetch(url + '/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            question,
            metric,
            code: focus.code,
            cloud: mode === 'auto' ? 'auto' : mode === 'model',
          }),
        });
        const d = await r.json();
        if (!r.ok) throw Error(d.error);
        answer({ ...d, code: focus.code, branch: out?.id, question });
        open('研究助手');
      } else {
        if (!ready || !active || !out) throw Error('请先运行当前流程');
        p.wait('正在核对工作流');
        const r = await request<Document & { turn: Turn }>(runId + '/dialogue', {
          revision,
          base: active.id,
          previous: previous?.a.node,
          focus: focus.code,
          mode,
          question,
        });
        answer(undefined);
        p.receive(r, r.turn);
        open('研究助手');
      }
      compose('');
    } catch (e) {
      fail(e instanceof Error ? e.message : '请求失败');
    } finally {
      p.wait('');
      send(false);
    }
  }
  function diff(t: Turn) {
    const same = t.a.artifact === t.b.artifact;
    const current = outputs[t.b.node]?.id === t.b.artifact;
    return (
      <article key={t.id} className="desk-turn">
        <strong>{t.question}</strong>
        <small>
          {t.model || engines[t.source]} · v{t.revision}
        </small>
        <table>
          <thead>
            <tr>
              <th>{t.b.unit}</th>
              {[...(same ? [] : [t.a]), t.b].map((x) => (
                <th key={x.artifact}>
                  <button
                    title={x.label + ' · ' + x.filters.join('、')}
                    onClick={() => p.inspect(x.artifact)}
                  >
                    {x.tag} ↗
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[
              ['入样单元', t.a.count, t.b.count],
              ['同组 n', t.a.n, t.b.n],
              [
                t.a.params.stat === t.b.params.stat ? '组' + statLabels[t.b.params.stat] : '组统计值',
                value(t.a, schema),
                value(t.b, schema),
              ],
              [t.name, t.a.value === null ? '未入样' : '入样', t.b.value === null ? '未入样' : '入样'],
            ].map(([k, a, b]) => (
              <tr key={k}>
                <td>{k}</td>
                {!same && <td>{a}</td>}
                <td>{b}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          {t.b.value === null
            ? t.b.exclusion || '缺测或未入样'
            : same
              ? t.answer.split('。')[0] + '。'
              : t.a.params.metric !== t.b.params.metric
                ? '指标口径不同，分别查看。'
                : t.b.n < (t.b.min ?? 0)
                  ? '小样本，结论需复核。'
                  : '同组新增 ' + t.added.length + ' 个，移出 ' + t.removed.length + ' 个。'}
        </p>
        {current && tab === '历史' && (
          <button
            onClick={() => {
              p.select(t.b.node);
              p.setFocus(t.focus);
              answer(undefined);
              open('研究助手');
            }}
          >
            返回分支
          </button>
        )}
        {!same && current && outputs[t.a.node]?.id === t.a.artifact && (
          <button onClick={() => p.compare(t.a.node, t.b.node)}>双屏对比 ↗</button>
        )}
      </article>
    );
  }
  const method =
    docs.find((d) => d.id === 'method-' + metric) ?? docs.find((d) => d.metric === metric && !d.scene);
  const direct = evidence?.hits.filter((h) => h.matched) || [];
  const matched = direct
    .filter(
      (h) =>
        h.scene ||
        !direct.some((o) => o.scene && o.pdf) ||
        (h.metric === metric && /指标|公式|机理|机制|依据/.test(evidence?.question || '')),
    )
    .slice(0, 3);
  const outside = matched.some((h) => h.scene && h.codes.length && !h.codes.includes(focus.code));
  const legal = linked.some((d) => d.id.startsWith(runId + '-') && d.pdf);
  return (
    <aside className="desk-side">
      <nav>
        {(['研究助手', '知识资料', '历史'] as const).map((x) => (
          <button
            aria-pressed={tab === x}
            key={x}
            onClick={() => {
              open(x);
              fail('');
              answer(undefined);
            }}
          >
            {x}
          </button>
        ))}
      </nav>
      <div className="desk-context">
        <Select
          aria-label="跟踪单元"
          showSearch
          filterOption={(q, opt) => String(opt?.label).includes(q) || String(opt?.value).includes(q)}
          value={focus.code}
          style={{ width: '100%' }}
          onChange={pack.rows.length > 2000 ? p.locate : p.setFocus}
          options={pack.rows.map((u) => ({
            value: u.code,
            label: [u.county, u.town, u.name].filter(Boolean).join(' · '),
          }))}
        />
        {tab !== '历史' && (
          <>
            <div>
              <button onClick={() => (method ? show(method) : open('知识资料'))}>{label} ↗</button>
              <strong>
                {signed(focus[metric], metric, schema)} {unit}
              </strong>
            </div>
            {cell && min && cell.codes.length < min && (
              <small className="desk-warn">
                小样本 · 同组 n={cell.codes.length}，阈值 {min}
              </small>
            )}
            {out && !cell && <small>当前分支未入样</small>}
            {linked.length > 0 && tab === '研究助手' && (
              <button className="desk-cite" onClick={() => open('知识资料')}>
                关联原件 · {linked.length} 份 ↗
              </button>
            )}
          </>
        )}
      </div>
      <div className="rs-scroll desk-thread">
        {tab === '历史' ? (
          turns.length ? (
            turns.map(diff)
          ) : (
            <small>暂无实验记录</small>
          )
        ) : tab === '知识资料' ? (
          <>
            {[true, false].map((scene) => (
              <section key={String(scene)}>
                <h4>{scene ? '场景原始资料' : '公共学科知识'}</h4>
                {docs
                  .filter((d) => d.scene === scene)
                  .sort(
                    (a, b) =>
                      Number(linked.includes(b) || b.metric === metric) -
                      Number(linked.includes(a) || a.metric === metric),
                  )
                  .map((d) => (
                    <button className="desk-entry" key={d.id} onClick={() => show(d)}>
                      {d.title}
                      <small>
                        {linked.includes(d)
                          ? d.source.includes('2022')
                            ? '2022 年空间关联 · '
                            : '已关联 · '
                          : ''}
                        {d.pdf ? d.count + ' 页' : d.metric === metric ? '当前指标' : '↗'}
                      </small>
                    </button>
                  ))}
              </section>
            ))}
            <div className="desk-upload">
              <select value={scope} onChange={(e) => setScope(e.target.value)}>
                <option value="scene">关联当前单元</option>
                <option value="public">共享到公共库</option>
              </select>
              <input
                type="file"
                hidden
                ref={file}
                accept=".pdf,.md,.markdown,.txt"
                onChange={(e) => {
                  if (e.target.files?.[0]) void upload(e.target.files[0]);
                  e.target.value = '';
                }}
              />
              <button disabled={pending} onClick={() => file.current?.click()}>
                上传资料
              </button>
            </div>
          </>
        ) : evidence ? (
          <article className="desk-turn">
            <strong>{evidence.question}</strong>
            <small>
              {p.provider ? evidence.channel.replace('云端摘录', p.provider + ' 摘录') : evidence.channel}
            </small>
            {out && !outside && (
              <>
                <button className="desk-cite" onClick={() => p.inspect(out.id)}>
                  实算结果 · 分支 {tag(active, g)} · #{out.id.slice(0, 6)}
                </button>
                <p>
                  {focus.name}所在组{statLabels[active.params.stat]}{' '}
                  {cell
                    ? signed(cell.value, metric, schema, active.params.stat) +
                      ' ' +
                      summaryUnit(active.params.stat, unit) +
                      ' · n=' +
                      cell.codes.length.toLocaleString()
                    : '未入样'}
                </p>
              </>
            )}
            {!matched.length && <p>没有找到直接依据。</p>}
            {matched.map((h) => (
              <div key={h.id + h.page}>
                {badge(h, h.page)}
                {h.pdf && <small>{h.source}</small>}
                <p>{h.quote}</p>
              </div>
            ))}
            {!outside && !matched.some((h) => !h.scene) && method && badge(method)}
            {outside && <small>原件关联其他单元，未套用当前统计值。</small>}
            {/为什么|原因|机制|机理|影响|因果/.test(evidence.question) && <p>因果机制仍待检验。</p>}
          </article>
        ) : latest ? (
          diff(latest)
        ) : (
          <>
            {active && (
              <div className="desk-branch">
                <small>
                  分支 {tag(active, g)} · {groupTitle(active.params, schema)}
                </small>
                {cell && cell.codes.length > 1 && (
                  <p>
                    同组 {cell.codes.length} 个单元
                    {cell.codes.length > 1
                      ? ' · ' +
                        statLabels[active.params.stat] +
                        ' ' +
                        signed(cell.value, metric, schema, active.params.stat) +
                        ' ' +
                        summaryUnit(active.params.stat, unit)
                      : ''}
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </div>
      <div className="desk-compose">
        {error && <p role="alert">{error}</p>}

        {!evidence &&
          tab === '研究助手' &&
          questions.map((q) => (
            <button
              key={q.question}
              className="desk-chip"
              title={q.why}
              disabled={pending || locked}
              onClick={() => ask(q.question)}
            >
              {q.title}
            </button>
          ))}
        <button
          className="desk-chip"
          disabled={pending || locked}
          onClick={() => ask(legal ? '东七村公告与整批批复的面积' : '如何解释' + label + '？', true)}
        >
          {legal ? '核对征地面积' : '查阅指标依据'}
        </button>
        {mode === 'model' && <small>云端可接收提问及候选原文片段</small>}
        <div>
          <textarea
            rows={2}
            maxLength={500}
            aria-label="研究问题"
            value={input}
            placeholder={
              pending ? '正在核对…' : tab === '知识资料' ? '检索资料与原件…' : '提问，或调整分组和筛选…'
            }
            onChange={(e) => compose(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void ask(input);
              }
            }}
          />
          <footer>
            <select
              aria-label="解析方式"
              title="自动模式优先本地，云端可接收问题、字段与内置方法。云端模型模式还会发送候选资料片段。"
              value={mode}
              onChange={(e) => switchMode(e.target.value as typeof mode)}
            >
              <option value="local">{p.semantic ? '本地 BGE' : '本地规则'}</option>
              <option value="auto">自动 · 本地优先</option>
              <option value="model">{p.provider || '云端模型'}</option>
            </select>
            <button
              className="desk-primary"
              title="发送"
              disabled={pending || locked || !input.trim()}
              onClick={() => ask(input)}
            >
              <ArrowUp />
            </button>
          </footer>
        </div>
      </div>
      {reading && (
        <Suspense fallback={<small>打开原件…</small>}>
          <Reader
            mapMetric={
              reading.doc.metric &&
              (schema.length
                ? schema.some((f) => f.type === 'number' && f.key === reading.doc.metric)
                : metrics.some((m) => m === reading.doc.metric))
                ? () => {
                    p.mapMetric(reading.doc.metric!);
                    read(undefined);
                  }
                : undefined
            }
            key={reading.doc.id + '-' + reading.page}
            url={url}
            doc={reading.doc}
            start={reading.page}
            rows={pack.rows}
            locate={p.locate}
            close={() => read(undefined)}
          />
        </Suspense>
      )}
    </aside>
  );
}
