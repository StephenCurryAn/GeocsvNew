import {
  fieldInfo,
  formatNumber,
  groupAxis,
  groupValue,
  eventStats,
  statLabels,
  type Plan,
  type Unit,
  type DataField,
} from './pivot';
export function DynamicMatrix({
  rows,
  plan,
  fields,
  focus,
  onPick,
}: {
  rows: Unit[];
  plan: Plan;
  fields: DataField[];
  focus: string;
  onPick: (key: string) => void;
}) {
  const y = groupAxis(
      rows.map((u) => u[plan.row]),
      plan.row,
      plan.k,
      plan.rowBins,
    ),
    x = groupAxis(
      rows.map((u) => u[plan.col]),
      plan.col,
      plan.k,
      plan.colBins,
    );
  const cells = new Map<string, Unit[]>();
  let excluded = 0;
  for (const u of rows) {
    const i = y.idx(u[plan.row]),
      j = x.idx(u[plan.col]);
    if (i < 0 || j < 0 || !Number.isFinite(u[plan.metric])) {
      excluded++;
      continue;
    }
    const key = i + '-' + j;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key)!.push(u);
  }
  const decimals = 2;
  const unit = (key: string) => fieldInfo(key, fields)[1];
  const values = [...cells.values()].map((items) => groupValue(items, rows, plan.metric, plan.stat));
  const max = Math.max(...values.filter(Number.isFinite).map(Math.abs), 0.000001);
  return (
    <div className="rg-matrix">
      {excluded > 0 && <small>{excluded} 个单元缺少分组或统计值，未计入</small>}
      {y.ids.length * x.ids.length > 800 ? (
        <p>超过 800 格，请减少类别或将一维设为全部。</p>
      ) : !cells.size ? (
        <p>当前分组没有有效记录</p>
      ) : (
        <table aria-label="交叉透视">
          <thead>
            <tr>
              <th>
                {eventStats.includes(plan.stat)
                  ? statLabels[plan.stat]
                  : plan.stat === 'count'
                    ? '有效数'
                    : fieldInfo(plan.metric, fields).filter(Boolean).join(' · ')}
              </th>
              {x.ids.map((j) => (
                <th scope="col" title={[x.range(j, 16), unit(plan.col)].filter(Boolean).join(' · ')} key={j}>
                  {x.range(j, decimals)} {unit(plan.col)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {y.ids.map((i) => (
              <tr key={i}>
                <th scope="row" title={[y.range(i, 16), unit(plan.row)].filter(Boolean).join(' · ')}>
                  {y.range(i, decimals)} {unit(plan.row)}
                </th>
                {x.ids.map((j) => {
                  const items = cells.get(i + '-' + j) ?? [];
                  const val = groupValue(items, rows, plan.metric, plan.stat);
                  const selected = items.some((u) => u.code === focus);
                  return (
                    <td key={j}>
                      {items.length ? (
                        <button
                          className={selected ? 'chosen' : ''}
                          aria-pressed={selected}
                          style={{
                            background:
                              'color-mix(in srgb,' +
                              (val < 0 ? 'var(--rubric)' : 'var(--accent)') +
                              ' ' +
                              (Math.abs(val || 0) / max) * 19 +
                              '%,var(--panel))',
                          }}
                          onClick={() => onPick(items[0].code)}
                          title={items
                            .slice(0, 20)
                            .map((u) => u.name)
                            .join('、')}
                        >
                          <b>{formatNumber(val, { unit: unit(plan.metric), stat: plan.stat })}</b>
                          <small>n={items.length}</small>
                        </button>
                      ) : (
                        '—'
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
