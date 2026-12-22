import { axes, fields, metrics, signed, type Plan, type Unit } from '../pivot';
import {
  ArrowRight,
  ArrowDownToLine,
  ArrowUpRight,
  Box,
  ChevronRight,
  GitBranch,
  Play,
  Trash2,
  RefreshCcw,
  ScanLine,
  ListFilter,
  Database,
  AlertCircle,
} from 'lucide-react';
import { glyph, hue } from './theme';
import {
  allowed,
  descend,
  names,
  ops,
  tag,
  textOf,
  getCell,
  type Step,
  type Graph,
  type Outputs,
  type Predicate,
  type Branch,
} from './model';
import type { CSSProperties } from 'react';

type Props = {
  g: Graph;
  n: Step;
  out: Outputs;
  focus: Unit;
  rows: Unit[];
  runId: string;
  locked: boolean;
  edit: (step: Step) => void;
  run: (mode: 'step' | 'downstream') => void;
  drop: () => void;
  add: () => void;
  apply: (n: Branch) => void;
  choose: (id: string) => void;
  pick: (id: string) => void;
  data: () => void;
};
export function Inspector({
  g,
  n,
  out,
  focus,
  rows,
  locked,
  edit,
  run,
  drop,
  add,
  apply,
  choose,
  pick,
  data,
  runId,
}: Props) {
  const Icon = glyph[n.kind],
    branch = tag(n, g),
    o = out[n.id],
    parent = g.nodes.find((s) => s.id === n.parent);
  const up = parent && out[parent.id],
    need = parent && !up;
  const cell = getCell(o, focus.code);
  const targets = descend(g, n.id).size - 1;
  const valid = g.nodes.filter((p) => allowed(g, n, p));
  const index = new Map(rows.map((u) => [u.code, u.name]));
  function setPlan(diff: Partial<Plan>) {
    if (n.kind !== 'pivot') return;
    const p = { ...n.params, ...diff };
    if (p.row === p.col) {
      if (diff.row) p.col = n.params.row;
      else p.row = n.params.col;
    }
    edit({ ...n, params: p });
  }
  return (
    <aside className="wf-inspector" style={{ '--color': hue(n, g) } as CSSProperties}>
      <header>
        <i>
          <Icon />
        </i>
        <div>
          <strong>
            {names[n.kind]} {branch && '· ' + branch}
          </strong>
          <small>{o ? '已完成 · ' + o.count + ' 个单元' : need ? '等待上游运行' : '等待运行'}</small>
        </div>
        {n.kind !== 'source' && (
          <button title={n.kind === 'filter' ? '移除筛选并接回上游' : '移除节点及下游'} onClick={drop}>
            <Trash2 />
          </button>
        )}
      </header>
      <div className="wf-config rs-scroll">
        {parent && (
          <>
            <h4>
              <GitBranch />
              输入
            </h4>
            <div className="wf-input">
              <select
                aria-label="输入节点"
                value={parent.id}
                onChange={(e) => edit({ ...n, parent: e.target.value })}
              >
                {valid.map((p) => (
                  <option value={p.id} key={p.id}>
                    {textOf(p, g)} · {g.nodes.indexOf(p) + 1}
                  </option>
                ))}
              </select>
              <button title="查看上游节点" onClick={() => choose(parent.id)}>
                <ArrowUpRight />
              </button>
            </div>
          </>
        )}
        {n.kind === 'source' && (
          <>
            <h4>
              <Database />
              当前输入
            </h4>
            <p>已归档的六项形态指标，运行编号 {runId.slice(0, 8)}。单步执行从数据库读取这一版结果。</p>
            <button className="wf-wide" onClick={data}>
              更换数据与重新测度 <ArrowRight />
            </button>
            <h4>指标字段</h4>
            {metrics.map((k) => (
              <div className="wf-stat" key={k}>
                {fields[k][0]}
                <small>{fields[k][1]}</small>
              </div>
            ))}
          </>
        )}
        {n.kind === 'pivot' && (
          <>
            <h4>
              <ListFilter />
              透视参数
            </h4>
            {(['row', 'col', 'metric'] as const).map((role, i) => (
              <label key={role}>
                {['行维度', '列维度', '统计值'][i]}
                <select
                  aria-label={['分支行维度', '分支列维度', '分支统计值'][i]}
                  value={n.params[role]}
                  onChange={(e) => setPlan({ [role]: e.target.value })}
                >
                  {(role === 'metric' ? metrics : axes).map((m) => (
                    <option key={m} value={m}>
                      {fields[m][0]}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <div className="wf-option">
              分组
              <div>
                {([3, 4] as const).map((k) => (
                  <button key={k} className={n.params.k === k ? 'on' : ''} onClick={() => setPlan({ k })}>
                    {k === 3 ? '三分位' : '四分位'}
                  </button>
                ))}
              </div>
            </div>
            <div className="wf-option">
              统计方式
              <div>
                {(['mean', 'median'] as const).map((s) => (
                  <button
                    key={s}
                    className={n.params.stat === s ? 'on' : ''}
                    onClick={() => setPlan({ stat: s })}
                  >
                    {s === 'mean' ? '均值' : '中位数'}
                  </button>
                ))}
              </div>
            </div>
            <p>按正值分位，零值独立成组。切点相同的档位合并。</p>
            {!g.nodes.some((s) => s.parent === n.id) && (
              <button className="wf-wide" onClick={add}>
                <ScanLine /> 添加小样本诊断
              </button>
            )}
          </>
        )}
        {n.kind === 'filter' && (
          <>
            <h4>
              <ListFilter />
              筛选条件
            </h4>
            <label>
              字段
              <select
                aria-label="筛选字段"
                value={n.params.field}
                onChange={(e) =>
                  edit({ ...n, params: { ...n.params, field: e.target.value as Predicate['field'] } })
                }
              >
                {metrics.map((m) => (
                  <option value={m} key={m}>
                    {fields[m][0]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              关系
              <select
                aria-label="筛选关系"
                value={n.params.op}
                onChange={(e) =>
                  edit({ ...n, params: { ...n.params, op: e.target.value as Predicate['op'] } })
                }
              >
                {Object.entries(ops).map(([key, s]) => (
                  <option key={key} value={key}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <label>
              阈值
              <input
                type="number"
                aria-label="筛选阈值"
                value={Number.isFinite(n.params.value) ? n.params.value : ''}
                step="any"
                onChange={(e) => edit({ ...n, params: { ...n.params, value: e.target.valueAsNumber } })}
              />
            </label>
            <p>单位为{fields[n.params.field][1]}。下游按保留的样本重新确定分位切点。</p>
            <button className="wf-wide" onClick={add}>
              <Box />
              基于筛选结果新建透视
            </button>
          </>
        )}
        {n.kind === 'diagnosis' && (
          <>
            <h4>
              <ScanLine />
              诊断规则
            </h4>
            <label>
              最低样本数
              <input
                type="number"
                min={1}
                max={10000}
                aria-label="最低样本数"
                value={Number.isFinite(n.params.min) ? n.params.min : ''}
                onChange={(e) => edit({ ...n, params: { min: e.target.valueAsNumber } })}
              />
            </label>
            <p>对样本数低于阈值的非空分组作标记，保留全部样本及原始统计值。</p>
          </>
        )}
        <h4>
          <ArrowDownToLine />
          节点结果 {o && <small title={o.id}>#{o.id.slice(0, 7)}</small>}
        </h4>
        {!o ? (
          <p className="wf-muted">
            <AlertCircle />
            {need ? '上游结果不可用。先运行上游，或运行全部待更新节点。' : '运行后显示当前参数对应的结果。'}
          </p>
        ) : (
          <>
            {n.kind === 'pivot' && (
              <>
                <div className="wf-highlight">
                  <small>{focus.name} · 所在组</small>
                  <div>
                    <b>{cell ? signed(cell.value, n.params.metric) : '已筛除'}</b>{' '}
                    {cell && fields[n.params.metric][1]}
                  </div>
                  <span>
                    {cell ? '组内 n = ' + cell.codes.length + '　·　' : ''}
                    {o.cells?.length} 个非空格
                  </span>
                </div>
                <button className="wf-wide" onClick={() => apply(n)} disabled={!o.count}>
                  在工作台查看此分支 <ArrowRight />
                </button>
                {o.cells?.map((c) => (
                  <button key={c.id} className="wf-row" onClick={() => pick(c.codes[0])}>
                    <span>{index.get(c.codes[0])}组</span>
                    <small>n={c.codes.length}</small>
                    <b>{signed(c.value, n.params.metric)}</b>
                    <ChevronRight />
                  </button>
                ))}
              </>
            )}
            {n.kind === 'diagnosis' && (
              <>
                <div className="wf-stat">
                  小样本格
                  <b>
                    {o.flags?.length} / {up?.cells?.length}
                  </b>
                </div>
                {up?.cells
                  ?.filter((c) => o.flags?.includes(c.id))
                  .map((c) => (
                    <button
                      key={c.id}
                      className="wf-row"
                      title={c.codes.map((k) => index.get(k)).join('、')}
                      onClick={() => pick(c.codes[0])}
                    >
                      <span>{index.get(c.codes[0])}组</span>
                      <small>n={c.codes.length}</small>
                      <ChevronRight />
                    </button>
                  ))}
              </>
            )}
            {o.codes && (
              <>
                <div className="wf-stat">
                  保留单元
                  <b>
                    {o.count} / {up?.count ?? rows.length}
                  </b>
                </div>
                <div className="wf-members">
                  {o.codes.slice(0, 40).map((k) => (
                    <button key={k} onClick={() => pick(k)}>
                      {index.get(k)}
                    </button>
                  ))}
                </div>
                {o.count > 40 && <small>显示前 40 个单元</small>}
              </>
            )}
          </>
        )}
      </div>
      <footer>
        <small>{targets ? '仅运行此步会使下游 ' + targets + ' 个节点待重算' : '此节点没有下游依赖'}</small>
        <button className="wf-primary" disabled={locked || !!need} onClick={() => run('step')}>
          <Play />
          仅运行此步
        </button>
        {targets > 0 && (
          <button className="wf-wide" disabled={locked || !!need} onClick={() => run('downstream')}>
            <RefreshCcw />
            运行此步及下游
          </button>
        )}
      </footer>
    </aside>
  );
}
