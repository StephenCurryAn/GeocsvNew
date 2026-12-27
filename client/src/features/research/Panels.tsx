import { ArrowRight } from 'lucide-react';
import { Select } from 'antd';
import { type Metric, signed, axes, fields, metrics, type Plan, type Pivot, type Unit } from './pivot';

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
    <div className="rs-matrix rg-matrix">
      <table aria-label="交叉透视">
        <thead>
          <tr>
            <th>{fields[plan.metric][1]} · n 街镇数</th>
            {x.ids.map((j) => (
              <th scope="col" key={j}>
                {dim(j, x, plan.col)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {y.ids.map((i) => (
            <tr key={i}>
              <th scope="row">{dim(i, y, plan.row)}</th>
              {x.ids.map((j) => {
                const key = i + '-' + j,
                  cell = cells.get(key);
                if (!cell) return <td key={key}>—</td>;
                const tone = cell.value < 0 ? 'var(--rubric)' : 'var(--accent)';
                return (
                  <td key={key}>
                    <button
                      className={selected === key ? 'active' : ''}
                      aria-pressed={selected === key}
                      style={{
                        background: `color-mix(in srgb, ${tone} ${(19 * Math.abs(cell.value)) / max}%, var(--panel))`,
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
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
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
                  archive ? '本地版本' : '副本保存或导出',
                ][i]
              }
            </small>
          </button>
        </div>
      ))}
    </div>
  );
}
