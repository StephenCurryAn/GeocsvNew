import { axes, metrics, fieldInfo, type DataField, type Metric, type Plan, type Unit } from '../pivot';
import { ArrowUpRight, ChevronRight, Trash2, RefreshCcw, AlertCircle } from 'lucide-react';
import { hue } from './theme';
import {
  allowed,
  descend,
  names,
  ops,
  tag,
  textOf,
  type Step,
  type Graph,
  type Outputs,
  type Predicate,
  type Branch,
} from './model';
import type { CSSProperties } from 'react';

type Props = {
  g: Graph;
  schema?: DataField[];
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
  schema,
  n,
  out,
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
  const available = schema?.length ? schema.map((f) => f.key as Metric) : metrics;
  const numeric = schema?.length
    ? schema.filter((f) => f.type === 'number').map((f) => f.key as Metric)
    : metrics;
  const label = (k: string) => fieldInfo(k, schema)[0];
  const category = (k: string) => schema?.find((f) => f.key === k)?.type === 'category';
  const branch = tag(n, g),
    o = out[n.id],
    parent = g.nodes.find((s) => s.id === n.parent);
  const up = parent && out[parent.id],
    need = parent && !up;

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
            <h4>输入</h4>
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
            <h4>当前输入</h4>
            <p>数据版本 #{runId.slice(0, 8)}</p>
            <button className="wf-wide" onClick={data}>
              更换数据与重新测度
            </button>
            <h4>指标字段</h4>
            {available.map((k) => (
              <div className="wf-stat" key={k}>
                {label(k)}
                <small>{fieldInfo(k, schema)[1]}</small>
              </div>
            ))}
          </>
        )}
        {n.kind === 'pivot' && (
          <>
            <h4>透视参数</h4>
            {(['row', 'col', 'metric'] as const).map((role, i) => (
              <label key={role}>
                {['行维度', '列维度', '统计值'][i]}
                <select
                  aria-label={['分支行维度', '分支列维度', '分支统计值'][i]}
                  value={n.params[role]}
                  onChange={(e) => setPlan({ [role]: e.target.value })}
                >
                  {(role === 'metric'
                    ? numeric
                    : schema?.length
                      ? available.filter((k) => k !== 'shareChange')
                      : axes
                  ).map((m) => (
                    <option key={m} value={m}>
                      {label(m)}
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

            {!g.nodes.some((s) => s.parent === n.id) && (
              <button className="wf-wide" onClick={add}>
                添加小样本诊断
              </button>
            )}
          </>
        )}
        {n.kind === 'filter' && (
          <>
            <h4>筛选条件</h4>
            <label>
              字段
              <select
                aria-label="筛选字段"
                value={n.params.field}
                onChange={(e) =>
                  edit({
                    ...n,
                    params: {
                      field: e.target.value as Predicate['field'],
                      op: category(e.target.value) ? 'eq' : 'gt',
                      value: category(e.target.value) ? '' : 0,
                    },
                  })
                }
              >
                {available.map((m) => (
                  <option value={m} key={m}>
                    {label(m)}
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
                {Object.entries(ops)
                  .filter(([key]) => !category(n.params.field) || ['eq', 'neq'].includes(key))
                  .map(([key, s]) => (
                    <option key={key} value={key}>
                      {s}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              {category(n.params.field) ? '类别' : '阈值'}
              {category(n.params.field) && (
                <datalist id="category-choices">
                  {Array.from(new Set(rows.map((r) => r[n.params.field]).filter((v) => v != null)))
                    .slice(0, 300)
                    .map((v) => (
                      <option key={v} value={v} />
                    ))}
                </datalist>
              )}
              <input
                list={category(n.params.field) ? 'category-choices' : undefined}
                type={category(n.params.field) ? 'text' : 'number'}
                aria-label="筛选阈值"
                value={
                  typeof n.params.value === 'string' || Number.isFinite(n.params.value) ? n.params.value : ''
                }
                step="any"
                onChange={(e) =>
                  edit({
                    ...n,
                    params: {
                      ...n.params,
                      value: category(n.params.field) ? e.target.value : e.target.valueAsNumber,
                    },
                  })
                }
              />
            </label>

            <button className="wf-wide" onClick={add}>
              基于筛选结果新建透视
            </button>
          </>
        )}
        {n.kind === 'diagnosis' && (
          <>
            <h4>诊断规则</h4>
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
          </>
        )}
        <h4>节点结果 {o && <small title={o.id}>#{o.id.slice(0, 7)}</small>}</h4>
        {!o ? (
          <p className="wf-muted">
            <AlertCircle />
            {need ? '上游结果不可用。先运行上游，或运行全部待更新节点。' : '运行后显示当前参数对应的结果。'}
          </p>
        ) : (
          <>
            {n.kind === 'pivot' && (
              <>
                <button className="wf-wide" onClick={() => apply(n)} disabled={!o.count}>
                  地图查看 · {o.cells?.length} 组
                </button>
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
