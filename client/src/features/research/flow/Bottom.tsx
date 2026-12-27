import { Scatter } from '../ScatterPlot';
import { useState } from 'react';
import { AgGridReact } from 'ag-grid-react';
import { AllCommunityModule, themeQuartz, colorSchemeDark, type ColDef } from 'ag-grid-community';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { Grouping } from '../Grouping';
import { DynamicMatrix } from '../DynamicMatrix';
import { fields as builtins, metrics, type DataField, type Unit, type Plan } from '../pivot';
type Props = {
  xy?: string[];
  rows: Unit[];
  selected: string[];
  brush: (v: string[]) => void;
  onBranch: (v: string[]) => void;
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
  regional?: boolean;
  inspector: boolean;
};
const night = themeQuartz.withPart(colorSchemeDark);
export function Bottom({
  xy,
  selected,
  brush,
  onBranch,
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
  regional,
  inspector,
}: Props) {
  const [scatter, plot] = useState(!!xy),
    [details, detail] = useState(!!regional && !new URLSearchParams(location.search).has('lisa')),
    [closed, close] = useState(false);
  const schema = fields.length
    ? fields
    : metrics.map((key) => ({ key, label: builtins[key][0], unit: builtins[key][1] }));
  const columns: ColDef<Unit>[] = [
    { field: 'code', headerName: '编码' },
    { field: 'county', headerName: '区县', hide: regional },
    { field: 'name', headerName: '单元', pinned: 'left' },
    ...schema
      .filter((f) => !regional || f.label !== '区域名称')
      .map((f) => ({
        field: f.key as keyof typeof builtins,
        headerName: [f.label, f.unit].filter(Boolean).join(' · '),
        ...(!regional && f.unit
          ? { width: 200, wrapHeaderText: true, autoHeaderHeight: true, headerTooltip: f.label + ' · ' + f.unit }
          : {}),
        valueFormatter: ({ value }: { value: unknown }) =>
          typeof value === 'number'
            ? value.toLocaleString('zh-CN', { maximumFractionDigits: / p$/.test(f.label) ? 5 : 3 })
            : String(value ?? '—'),
      })),
  ];
  return (
    <section className={'rs-dock' + (closed ? ' closed' : '')}>
      <div className="rs-row rs-tabbar">
        <div>
          {['交叉透视', '单元明细', '相关分析'].map((x, i) => (
            <button
              key={i}
              className={(scatter ? i === 2 : +details === i) ? 'active' : ''}
              onClick={() => {
                plot(i === 2);
                detail(i === 1);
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
            {pending && !details ? '预览 · ' : ''}n={rows.length}
          </small>
          <button aria-label="口径" title="分组按当前样本计算。等于切点归较低档。n 为有效样本数。">
            ?
          </button>
          <button title="折叠或展开下方工作区" onClick={() => close(!closed)}>
            {closed ? <ChevronUp /> : <ChevronDown />}
          </button>
        </div>
      </div>
      {!closed &&
        (scatter ? (
          <Scatter
            xy={xy}
            rows={rows}
            selected={selected}
            onSelect={brush}
            onBranch={onBranch}
            fields={schema
              .filter((x) => !('type' in x) || x.type === 'number')
              .map((x) => ({
                ...x,
                unit: x.unit ?? '',
                denominator:
                  fields.find((k) => k.key === x.key)?.origin?.denominator ??
                  (/每百平方公里|^(路网|线网|路口)密度/.test(x.label) || /\/(100 )?km²/.test(x.unit ?? '')
                    ? 'area'
                    : undefined),
              }))}
          />
        ) : details ? (
          <div style={{ flex: 1, minHeight: 0 }}>
            <AgGridReact<Unit>
              modules={[AllCommunityModule]}
              theme={dark ? night : themeQuartz}
              columnDefs={columns}
              rowData={rows}
              rowHeight={30}
              headerHeight={34}
              defaultColDef={{
                filter: true,
                sortable: true,
                resizable: true,
                width: 168,
                minWidth: 155,
                flex: regional ? 1 : undefined,
              }}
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
                {!inspector && <Grouping rows={rows} plan={plan} fields={fields} set={set} />}
                <DynamicMatrix rows={rows} fields={fields} plan={plan} onPick={pick} focus={focus.code} />
              </>
            )}
          </div>
        ))}
    </section>
  );
}
