import { useMemo, useState } from 'react';
import { Distribution } from './Distribution';
import { useWorkbenchAppearance } from '../../layouts/WorkbenchTheme';
import {
  ArrowRight,
  ArrowUp,
  ChartNoAxesCombined,
  Check,
  CircleHelp,
  GitBranch,
  Pin,
  Sparkles,
  TriangleAlert,
  X,
} from 'lucide-react';
import { Select } from 'antd';
import { axes, fields, metrics, pivot, signed, type Plan, type Pivot, type Metric, type Unit } from './pivot';

export function Field<T extends Metric>({
  label,
  items,
  value,
  onChange,
}: {
  label: string;
  items: readonly T[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <Select<T>
      aria-label={label}
      size="small"
      popupMatchSelectWidth={false}
      value={value}
      onChange={onChange}
      options={items.map((v) => ({ label: fields[v][0], value: v }))}
    />
  );
}
export function PlanBar({ plan, set }: { plan: Plan; set: (p: Plan) => void }) {
  return (
    <div className="rs-plan">
      <label>
        行
        <Field
          label="行维度"
          items={axes}
          value={plan.row}
          onChange={(row) => set({ ...plan, row, col: row === plan.col ? plan.row : plan.col })}
        />
      </label>
      <label>
        列
        <Field
          label="列维度"
          items={axes}
          value={plan.col}
          onChange={(col) => set({ ...plan, col, row: col === plan.row ? plan.col : plan.row })}
        />
      </label>
      <label>
        值
        <Field
          label="统计字段"
          items={metrics}
          value={plan.metric}
          onChange={(metric) => set({ ...plan, metric })}
        />
      </label>
      <div className="rs-seg">
        {(['mean', 'median'] as const).map((stat) => (
          <button
            key={stat}
            className={plan.stat === stat ? 'on' : ''}
            onClick={() => set({ ...plan, stat })}
          >
            {stat === 'mean' ? '均值' : '中位数'}
          </button>
        ))}
      </div>
    </div>
  );
}
export function Matrix({
  data,
  plan,
  selected,
  pick,
}: {
  data: Pivot;
  plan: Plan;
  selected: string;
  pick: (u: Unit) => void;
}) {
  const { x, y, cells } = data;
  const max = Math.max(...data.ranking.map((c) => Math.abs(c.value)), 0.001);
  const cellLabel = (i: number, k: number) =>
    i === 0
      ? '零值'
      : i < 0
        ? '缺测'
        : i === 1
          ? '低'
          : i === k
            ? '高'
            : k === 3
              ? '中'
              : i === 2
                ? '中低'
                : '中高';
  function dim(i: number, d: Pivot['x'], metric: Metric) {
    return (
      <span key={metric + i} className="rs-range" title={d.range(i, 5) + ' ' + fields[metric][1]}>
        {cellLabel(i, plan.k)}{' '}
        <small>
          {d.range(i)} {fields[metric][1]}
        </small>
      </span>
    );
  }
  return (
    <div
      className="rs-matrix"
      style={{ gridTemplateColumns: 'minmax(108px,1.15fr) repeat(' + x.ids.length + ', minmax(84px,1fr))' }}
    >
      <div className="rs-corner">{fields[plan.metric][1]} · n 街镇数</div>
      {x.ids.map((i) => dim(i, x, plan.col))}
      {y.ids.flatMap((i) => [
        dim(i, y, plan.row),
        ...x.ids.map((j) => {
          const key = i + '-' + j,
            cell = cells.get(key);
          if (!cell)
            return (
              <span className="empty" key={key}>
                —
              </span>
            );
          const ratio = Math.abs(cell.value) / max;
          return (
            <button
              key={key}
              className={selected === key ? 'active' : ''}
              style={{
                background:
                  cell.value === 0
                    ? 'var(--inset)'
                    : 'color-mix(in srgb,' +
                      (cell.value < 0 ? '#ed8735' : 'var(--deep)') +
                      ' ' +
                      (12 + ratio * 88) +
                      '%, var(--panel))',
                color: ratio > 0.58 ? 'white' : 'var(--ink)',
              }}
              onClick={() => pick(cell.list[0])}
              title={cell.list
                .slice(0, 6)
                .map((u) => u.name)
                .join('、')}
            >
              <b>{signed(cell.value, plan.metric)}</b> <small>n={cell.list.length}</small>
              {cell.list.length === 1 && <i />}
            </button>
          );
        }),
      ])}
    </div>
  );
}
export function Workflow({
  running,
  archive,
  open,
}: {
  running: boolean;
  archive: boolean;
  open: (s: string) => void;
}) {
  return (
    <div className="rs-flow">
      {['数据集库', '形态测度', '交叉透视', '口径检查', '保存发现'].map((name, i) => (
        <div key={name}>
          {i > 0 && <ArrowRight size={15} />}
          <button onClick={() => open(name)}>
            <b>0{i + 1}</b>
            {name}
            <small>
              {
                [
                  '边界 · 路网 · 覆被',
                  running ? '正在计算' : archive ? '已归档 · 6 项' : '快照 · 6 项',
                  '局部重算',
                  '样本与阈值',
                  '本地版本',
                ][i]
              }
            </small>
          </button>
        </div>
      ))}
    </div>
  );
}
type Patch = Partial<Plan> & { action?: 'top' | 'compare' | 'track' | 'explain' };
type Suggestion = { patch: Patch; source: 'rules' | 'model'; question: string; before: Plan };
const title = (k: number) => (k === 3 ? '三分位' : '四分位');
export function Assistant({
  workflow,
  focus,
  plan,
  data,
  selected,
  apply,
  save,
  info,
  clear,
  brush,
  showList,
}: {
  focus: Unit;
  plan: Plan;
  data: Record<3 | 4, Pivot>;
  selected: boolean;
  apply: (next: Plan, action?: Patch['action'], question?: string) => void;
  save: () => void;
  info: () => void;
  clear: () => void;
  brush: Unit[];
  showList: () => void;
  workflow: (text: string) => void;
}) {
  const [text, input] = useState(''),
    [pending, set] = useState<Suggestion>(),
    [notice, tell] = useState(''),
    [busy, wait] = useState(false);
  const target = data[plan.k].cell(focus),
    single = target.list.length === 1,
    first = data[plan.k].ranking[0];
  const patch = pending?.patch;
  const current = pending?.before === plan;
  const units = fields[plan.metric][1];
  const all = useMemo(() => data[3].ranking.flatMap((c) => c.list), [data]);
  const { dark } = useWorkbenchAppearance();
  const actionNames = { top: '定位最高组', compare: '并排比较两版', track: '追踪街镇', explain: '查看口径' };
  async function ask(question: string) {
    if (!question.trim() || busy) return;
    // The quick preview cannot represent filters, branch lineage or diagnosis changes.
    if (/分支|去掉|排除|剔除|筛选|只保留|下限|上限|大于|小于|低于|高于|阈值|重算|前后差异|改成\s*\d+|[<>≥≤]/.test(question)) {
      workflow(question);
      return;
    }
    set(undefined);
    wait(true);
    tell('');
    try {
      const r = await fetch('/api/research/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question, current: plan }),
      });
      const j = await r.json();
      if (!r.ok || !j.patch) throw Error(j.error || '未能生成计划');
      set({ ...j, question, before: plan });
      input('');
    } catch (e) {
      tell(e instanceof Error ? e.message : '助手暂不可用');
    } finally {
      wait(false);
    }
  }
  function proposed(change: Patch) {
    const { action, ...values } = change;
    const next = { ...plan, ...values };
    if (next.col === next.row) {
      if (values.col && values.row) return;
      if (values.col) next.row = plan.col;
      else next.col = plan.row;
    }
    return { next, action };
  }
  const proposal = current && patch ? proposed(patch) : undefined;
  const nextCell = proposal && pivot(all, proposal.next).cell(focus);
  function confirm() {
    if (!pending || !current) return;
    if (!proposal) {
      tell('行列指标重复，请调整');
      return;
    }
    apply(proposal.next, proposal.action, pending.question);
    set(undefined);
    tell('已应用 · ' + pending.question);
  }
  return (
    <>
      <div className="rs-scroll rs-assist-body">
        <div className="rs-scope">
          <Pin size={13} />
          {brush.length ? '框选 ' + brush.length + ' 个街镇' : focus.county + ' / ' + focus.name}
          {(selected || brush.length > 0) && (
            <button title="清除地图筛选" onClick={clear}>
              <X />
            </button>
          )}
        </div>
        {brush.length > 0 && (
          <div className="rs-note">
            框选按地面代表点统计，{fields[plan.metric][0]}均值为{' '}
            {signed(brush.reduce((s, u) => s + u[plan.metric], 0) / brush.length, plan.metric)} {units}
            。全市分档保持不变。<button onClick={showList}>查看名单</button>
          </div>
        )}
        <div className="rs-kicker">
          <ChartNoAxesCombined /> 分组诊断{' '}
          <button onClick={info} title="查看统计口径">
            <CircleHelp />
          </button>
        </div>
        <div className="rs-big">
          {signed(target.value, plan.metric)} <small>{units}</small>
        </div>
        <p>
          {focus.name}所在组 · {fields[plan.metric][0]}
          {plan.stat === 'mean' ? '均值' : '中位数'}
        </p>
        {single ? (
          <div className="rs-alert">
            <strong>
              <TriangleAlert /> 单一样本 · n = 1
            </strong>
            <p>这一格仅有{focus.name}，无法反映组内差异。建议换一种分组再核对。</p>
          </div>
        ) : (
          <div className="rs-note">
            组内有 {target.list.length} 个街镇，取值从 {signed(target.list.at(-1)![plan.metric], plan.metric)}{' '}
            到 {signed(target.list[0][plan.metric], plan.metric)} {units}。
            <button onClick={showList}>查看名单</button>
          </div>
        )}
        <div className="rs-kicker">
          <GitBranch /> 同一街镇 · 两种分组
        </div>
        <div className="rs-comparison">
          {([3, 4] as const).map((k) => {
            const c = data[k].cell(focus);
            return (
              <button key={k} className={k === plan.k ? 'chosen' : ''} onClick={() => apply({ ...plan, k })}>
                <span>
                  {title(k)} {k === plan.k && <Check size={12} />}
                </span>
                <b>{signed(c.value, plan.metric)}</b>
                <small>n = {c.list.length}</small>
              </button>
            );
          })}
        </div>
        <p className="rs-caption">
          街镇自身为 {signed(focus[plan.metric], plan.metric)} {units}。上方比较的是它所在组的统计值。
        </p>
        <button className="rs-link" onClick={() => apply(plan, 'top')}>
          定位当前最高组 · {first.list.length} 个街镇 <ArrowRight />
        </button>
        <Distribution key={String(dark)} units={all} focus={focus} metric={plan.metric} />
        <div className="rs-kicker">
          <Sparkles /> 继续探索
        </div>
        {[
          plan.k === 3 ? '换成四分位' : '换成三分位',
          '对比两种分组',
          plan.stat === 'mean' ? '改用中位数' : '改用均值',
        ].map((q) => (
          <button className="rs-suggest" key={q} disabled={busy} onClick={() => ask(q)}>
            {q}
          </button>
        ))}
      </div>
      <div className="rs-chat">
        <button className="rs-copilot-entry" onClick={() => workflow(text)}>
          <Sparkles /> {text.trim() ? '带到 AI 工作流追问' : 'AI 追问 · 分支实验'} <ArrowRight />
        </button>
        {pending && patch && (
          <div className="rs-pending">
            <div className="rs-line">
              <strong>{pending.source === 'rules' ? '规则解析' : 'AI 建议'} · 待确认</strong>
              <button onClick={() => set(undefined)}>
                <X />
              </button>
            </div>
            <p>
              {[
                patch.k && title(patch.k),
                patch.stat && (patch.stat === 'mean' ? '均值' : '中位数'),
                patch.row && '行 ' + fields[patch.row][0],
                patch.col && '列 ' + fields[patch.col][0],
                patch.metric && '值 ' + fields[patch.metric][0],
                patch.action && actionNames[patch.action],
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
            {proposal && nextCell && (
              <p>
                {focus.name}所在组预览
                <br />
                <b>{signed(target.value, plan.metric)}</b> {units} (n={target.list.length}) →{' '}
                <b>{signed(nextCell.value, proposal.next.metric)}</b> {fields[proposal.next.metric][1]} (n=
                {nextCell.list.length})
              </p>
            )}
            <button className="rs-primary" disabled={!current} onClick={confirm}>
              {current ? '确认应用' : '参数已变化，请重新提问'}
            </button>
          </div>
        )}
        {(notice || busy) && (
          <div className="rs-caption" role="status">
            {busy ? '正在解析…' : notice}
          </div>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void ask(text);
          }}
        >
          <input
            placeholder="调整分组、指标或对比方式…"
            maxLength={500}
            value={text}
            onChange={(e) => input(e.target.value)}
          />
          <button title="生成计划" disabled={busy || !text.trim()}>
            <ArrowUp />
          </button>
        </form>
        <button className="rs-primary" onClick={save}>
          <Pin /> 保存发现
        </button>
      </div>
    </>
  );
}
