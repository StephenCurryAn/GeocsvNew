import { selectedVariables } from './observations';
import type { TableStudy } from './guideData';
import { assign, policies, unitOf, type Inputs, type Sheet, type Preview, type Binding } from './prepare';

export function Sample({ fields, rows }: { fields: string[]; rows: Record<string, unknown>[] }) {
  return (
    <div className="prep-scroll" tabIndex={0}>
      <table>
        <thead>
          <tr>
            {fields.map((k) => (
              <th key={k}>{k}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, 3).map((row, i) => (
            <tr key={i}>
              {fields.map((k) => (
                <td key={k}>{String(row[k] ?? '').slice(0, 80) || '—'}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function options(s?: Sheet) {
  return s?.fields.map((f) => <option key={f}>{f}</option>);
}
export function PrepareTables({
  table,
  inputs,
  change,
  data,
}: {
  table: TableStudy;
  inputs: Inputs;
  change: (input: Inputs) => void;
  data?: Preview;
}) {
  const { sheets, bindings } = inputs;
  const update = (id: string, part: Partial<Sheet>) =>
    change({ ...inputs, sheets: sheets.map((s) => (s.id === id ? { ...s, ...part } : s)) });
  const edit = (i: number, part: Partial<Binding>) =>
    change({ ...inputs, bindings: bindings.map((b, j) => (i === j ? { ...b, ...part } : b)) });
  return (
    <div className="prep">
      <h4>1 核对文件与观测对象</h4>
      <p>
        逐日数据请使用本地日期，如
        2022-01-31。多个站点需同时选站点列。对象名称或编号应一致，保留前导零。地区不会自动筛选。
      </p>
      {sheets.map((s, j) => (
        <div className="prep-sheet" key={s.id}>
          <div className="prep-head">
            <b>
              {j + 1} {s.name} · {s.rows.length} 行
            </b>
            <button
              type="button"
              onClick={() =>
                change(
                  assign(
                    table,
                    inputs,
                    sheets.filter((f) => f.id !== s.id),
                  ),
                )
              }
            >
              移除此表
            </button>
          </div>
          <Sample fields={s.fields} rows={s.rows} />
          <div className="prep-grid">
            <label>
              日期或编号
              <select value={s.key} onChange={(e) => update(s.id, { key: e.target.value })}>
                <option value="">请选择</option>
                {options(s)}
              </select>
            </label>
            <label>
              观测对象
              <select value={s.object} onChange={(e) => update(s.id, { object: e.target.value })}>
                <option value="">单一对象或已合并编号</option>
                {options(s)}
              </select>
            </label>
            <label>
              缺失标记
              <input
                maxLength={60}
                placeholder="如 -9999,NA"
                value={s.sentinel}
                onChange={(e) => update(s.id, { sentinel: e.target.value })}
              />
            </label>
          </div>
        </div>
      ))}
      <h4>2 指定数值列和重复处理方式</h4>
      <p>
        请按数据说明填写单位。多条记录属于同一次观测时，先核对能否汇总。重复上报不能直接相加，累计值也不能当增量求和。
      </p>
      {selectedVariables(table).map((v) => {
        const i = table.variables.indexOf(v),
          b = bindings[i];
        if (!b) return null;
        const s = sheets.find((f) => f.id === b.source);
        return (
          <div className="prep-bind" key={v}>
            <b>{v}</b>
            <div className="prep-grid">
              <label>
                来自
                <select
                  value={b.source}
                  onChange={(e) => edit(i, { source: e.target.value, field: '', unit: '' })}
                >
                  <option value="">请选择</option>
                  {sheets.map((f, n) => (
                    <option key={f.id} value={f.id}>
                      {n + 1} · {f.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                数值列
                <select
                  value={b.field}
                  onChange={(e) => edit(i, { field: e.target.value, unit: unitOf(e.target.value) })}
                >
                  <option value="">请选择</option>
                  {options(s)}
                </select>
              </label>
              <label>
                单位
                <input
                  value={b.unit}
                  placeholder="未标注"
                  maxLength={24}
                  onChange={(e) => edit(i, { unit: e.target.value })}
                />
              </label>
              <label>
                同键多行
                <select
                  value={b.duplicates}
                  onChange={(e) => edit(i, { duplicates: e.target.value as Binding['duplicates'] })}
                >
                  {Object.entries(policies).map(([k, txt]) => (
                    <option key={k} value={k}>
                      {txt}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>
        );
      })}
      {data && (
        <>
          <h4>3 检查匹配与排除</h4>
          <p>{data.rules}</p>
          {data.details.map((d) => (
            <div key={d.name} className="prep-detail">
              <b>
                {d.name} · {d.unit}
              </b>{' '}
              {d.usable} 个有效键 / 原始 {d.n} 行
              <p>
                {d.start
                  ? (data.temporal ? '日期' : '编号') + '范围 ' + d.start + ' 至 ' + d.end
                  : '无有效标识'}
                {d.gaps !== undefined ? ' · 整表缺少 ' + d.gaps + ' 个时段' : ''}
              </p>
              <p>
                无效标识 {d.invalid} 行 · 范围外 {d.outside} 行 · 缺失 {d.blank} 行 · 非数值 {d.nonNumeric} 行
                · 重复 {d.duplicates} 组（{d.policy}，排除 {d.omitted} 行）
              </p>
            </div>
          ))}
          <p>两列都有有效数值才计入该组。排除数按全部文件的不同有效键计算，各项问题可能重叠。</p>
          {data.pairs.map((p) => (
            <p key={p.id}>
              <b>
                {p.left} 与 {p.right}
              </b>{' '}
              匹配 {p.matched} · 排除 {p.excluded}
              {p.matched < 3 ? ' · 不足 3 组，不报告系数' : ''}
            </p>
          ))}
          <details>
            <summary>查看对齐样例与空缺</summary>
            <div className="prep-scroll" tabIndex={0}>
              <table>
                <thead>
                  <tr>
                    <th>时间或编号 / 对象</th>
                    {data.details.map((d) => (
                      <th key={d.name}>{d.name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.rows.slice(0, 10).map((row) => (
                    <tr key={row[data.cols.key]}>
                      <td>{JSON.parse(row[data.cols.key]).filter(Boolean).join(' / ')}</td>
                      {data.details.map((d) => (
                        <td key={d.name}>
                          {row[data.cols.values[table.variables.indexOf(d.name)]] ?? '缺失'}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            最多显示前 10 行。
          </details>
        </>
      )}
    </div>
  );
}
