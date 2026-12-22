import { fieldInfo, type DataField, type Plan, type Unit } from './pivot';
type Props = {
  rows: Unit[];
  plan: Plan;
  fields: DataField[];
  focus?: string;
  onPick?: (code: string) => void;
  onPlan?: (plan: Plan) => void;
};
function bins(rows: Unit[], key: string, schema: DataField[], k: number) {
  const get = (u: Unit) => (u as unknown as Record<string, unknown>)[key];
  if (schema.find((f) => f.key === key)?.type === 'category') {
    const labels = [
      ...new Set(
        rows
          .map(get)
          .filter((v) => v != null && v !== '')
          .map(String),
      ),
    ].sort();
    return { labels, index: (u: Unit) => labels.indexOf(String(get(u))) };
  }
  const dynamic = key.startsWith('extra_');
  const nums = rows
    .map(get)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && (dynamic || v > 0))
    .sort((a, b) => a - b);
  const cuts = [
    ...new Set(
      Array.from({ length: k - 1 }, (_, i) => nums[Math.floor(((i + 1) * (nums.length - 1)) / k)]).filter(
        (v) => v < nums[nums.length - 1],
      ),
    ),
  ];
  const group = (v: unknown) =>
    typeof v !== 'number' || !Number.isFinite(v)
      ? -1
      : !dynamic && v === 0
        ? 0
        : 1 + cuts.filter((c) => v > c).length;
  const ids = [...new Set(rows.map((u) => group(get(u))))].filter((i) => i >= 0).sort((a, b) => a - b);
  const labels = ids.map((i) =>
    i === 0
      ? '0'
      : (i === 1 ? String(nums[0] ?? 0) : String(cuts[i - 2])) +
        ' – ' +
        String(cuts[i - 1] ?? nums[nums.length - 1] ?? 0),
  );
  return { labels, index: (u: Unit) => ids.indexOf(group(get(u))) };
}
export function DynamicMatrix({ rows, plan, fields, focus, onPick, onPlan }: Props) {
  const y = bins(rows, plan.row, fields, plan.k),
    x = bins(rows, plan.col, fields, plan.k);
  const cells = new Map<string, Unit[]>();
  for (const u of rows) {
    const i = y.index(u),
      j = x.index(u);
    if (i < 0 || j < 0 || !Number.isFinite(u[plan.metric])) continue;
    const key = i + '-' + j;
    cells.set(key, [...(cells.get(key) || []), u]);
  }
  const info = (key: string) => fieldInfo(key, fields);
  const value = (items: Unit[]) => {
    const nums = items
      .map((u) => u[plan.metric])
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    if (!nums.length) return null;
    return plan.stat === 'mean'
      ? nums.reduce((a, b) => a + b, 0) / nums.length
      : (nums[Math.floor(nums.length / 2)] + nums[Math.floor((nums.length - 1) / 2)]) / 2;
  };
  return (
    <section className="dynamic-matrix">
      {onPlan && (
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          {(['row', 'col', 'metric'] as const).map((role) => (
            <label key={role}>
              {role === 'row' ? '行' : role === 'col' ? '列' : '统计值'}{' '}
              <select
                value={plan[role]}
                onChange={(e) => {
                  const next = { ...plan, [role]: e.target.value };
                  if (next.row === next.col) {
                    if (role === 'row') next.col = plan.row;
                    else next.row = plan.col;
                  }
                  onPlan(next);
                }}
              >
                {fields
                  .filter((f) => (role === 'metric' ? f.type === 'number' : f.key !== 'shareChange'))
                  .map((f) => (
                    <option key={f.key} value={f.key}>
                      {f.label}
                    </option>
                  ))}
              </select>
            </label>
          ))}
        </div>
      )}
      <div>
        {info(plan.row)[0]} × {info(plan.col)[0]} · {info(plan.metric)[0]} {info(plan.metric)[1]} ·{' '}
        {plan.stat === 'mean' ? '均值' : '中位数'}
      </div>
      {y.labels.length * x.labels.length > 400 ? (
        <p>当前维度组合超过 400 格，请选择类别较少的字段。</p>
      ) : (
        <div style={{ overflow: 'auto' }}>
          <table style={{ borderCollapse: 'collapse', width: '100%', fontVariantNumeric: 'tabular-nums' }}>
            <thead>
              <tr>
                <th>{info(plan.row)[0]}</th>
                {x.labels.map((l, j) => (
                  <th key={j}>
                    {l} {info(plan.col)[1]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {y.labels.map((l, i) => (
                <tr key={i}>
                  <th>
                    {l} {info(plan.row)[1]}
                  </th>
                  {x.labels.map((_, j) => {
                    const items = cells.get(i + '-' + j) || [],
                      v = value(items);
                    return (
                      <td key={j} style={{ padding: 4 }}>
                        <button
                          disabled={!items.length || !onPick}
                          onClick={() => onPick?.((items.find((u) => u.code === focus) || items[0]).code)}
                          style={{
                            width: '100%',
                            padding: 8,
                            border: items.some((u) => u.code === focus)
                              ? '2px solid var(--accent)'
                              : '1px solid var(--border)',
                            background: 'var(--inset)',
                            borderRadius: 5,
                          }}
                        >
                          {v === null ? '—' : v.toFixed(2)} <small>n={items.length}</small>
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
