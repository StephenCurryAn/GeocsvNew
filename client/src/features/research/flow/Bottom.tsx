import { useState } from 'react';
import { AgGridReact } from 'ag-grid-react';
import { AllCommunityModule, themeQuartz, colorSchemeDark, type ColDef } from 'ag-grid-community';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { Matrix, PlanBar } from '../Panels';
import { DynamicMatrix } from '../DynamicMatrix';
import { fields as builtins, metrics, pivot, type DataField, type Unit, type Plan } from '../pivot';
type Props = {
  rows: Unit[];
  dark: boolean;
  plan: Plan;
  fields: DataField[];
  focus: Unit;
  pick: (code: string) => void;
  set: (p: Plan) => void;
  branch: string;
  choose: (id: string) => void;
  options: { id: string; label: string }[];
  pending: boolean;
};
const night = themeQuartz.withPart(colorSchemeDark);
export function Bottom({
  rows,
  dark,
  plan,
  fields,
  focus,
  pick,
  set,
  branch,
  choose,
  options,
  pending,
}: Props) {
  const [details, detail] = useState(false),
    [closed, close] = useState(false);
  const dynamic =
    !!fields.length || [plan.row, plan.col, plan.metric].some((x) => !Object.hasOwn(builtins, x));
  const data = dynamic || !rows.length ? null : pivot(rows, plan);
  const schema = fields.length
    ? fields
    : metrics.map((key) => ({ key, label: builtins[key][0], unit: builtins[key][1] }));
  const columns: ColDef<Unit>[] = [
    { field: 'code', headerName: '编码' },
    { field: 'county', headerName: '区县' },
    { field: 'name', headerName: '单元', pinned: 'left' },
    ...schema.map((f) => ({
      field: f.key as keyof typeof builtins,
      headerName: [f.label, f.unit].filter(Boolean).join(' · '),
    })),
  ];
  return (
    <section className={'rs-dock' + (closed ? ' closed' : '')}>
      <div className="rs-row rs-tabbar">
        <div>
          {['交叉透视', '单元明细'].map((x, i) => (
            <button
              key={i}
              className={details === !!i ? 'active' : ''}
              onClick={() => {
                detail(!!i);
                close(false);
              }}
            >
              {x}
            </button>
          ))}
        </div>
        <div>
          <select aria-label="当前分支" value={branch} onChange={(e) => choose(e.target.value)}>
            {options.map((x) => (
              <option key={x.id} value={x.id}>
                {x.label}
              </option>
            ))}
          </select>
          <small>
            {pending ? '预览 · ' : ''}n={rows.length}
          </small>
          <button
            aria-label="口径"
            title="分位切点按当前样本计算。数值右端包含，内置形态维度的零值单列。n 为有效样本数。"
          >
            ?
          </button>
          <button title="折叠或展开下方工作区" onClick={() => close(!closed)}>
            {closed ? <ChevronUp /> : <ChevronDown />}
          </button>
        </div>
      </div>
      {!closed &&
        (details ? (
          <div style={{ flex: 1, minHeight: 0 }}>
            <AgGridReact<Unit>
              modules={[AllCommunityModule]}
              theme={dark ? night : themeQuartz}
              columnDefs={columns}
              rowData={rows}
              rowHeight={30}
              headerHeight={34}
              defaultColDef={{ filter: true, sortable: true, resizable: true, width: 158 }}
              onRowClicked={(e) => e.data && pick(e.data.code)}
              getRowStyle={(e) =>
                e.data?.code === focus.code ? { backgroundColor: 'var(--pale)' } : undefined
              }
            />
          </div>
        ) : (
          <div className="rs-scroll rs-bottom">
            {!rows.length ? (
              <p>尚无有效样本</p>
            ) : (
              <>
                <div className="desk-plan">
                  {!dynamic && <PlanBar plan={plan} set={set} />}
                  <div className="rs-seg">
                    {([3, 4] as const).map((k) => (
                      <button
                        key={k}
                        className={plan.k === k ? 'on' : ''}
                        onClick={() => set({ ...plan, k })}
                      >
                        {k === 3 ? '三分位' : '四分位'}
                      </button>
                    ))}
                  </div>
                  {dynamic && (
                    <select
                      value={plan.stat}
                      onChange={(e) => set({ ...plan, stat: e.target.value as Plan['stat'] })}
                    >
                      <option value="mean">均值</option>
                      <option value="median">中位数</option>
                    </select>
                  )}
                </div>
                {data ? (
                  <Matrix
                    data={data}
                    plan={plan}
                    selected={rows.includes(focus) ? data.cell(focus).id : ''}
                    pick={(u) => pick(u.code)}
                  />
                ) : (
                  <DynamicMatrix
                    rows={rows}
                    fields={fields}
                    plan={plan}
                    onPick={pick}
                    onPlan={set}
                    focus={focus.code}
                  />
                )}
              </>
            )}
          </div>
        ))}
    </section>
  );
}
