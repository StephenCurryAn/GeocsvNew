import { groupSummary } from './flow/model';
import { useState } from 'react';
import { Modal } from './regions/Setup';
import { binMethods, type BinMethod } from '../../../../server/src/modules/research/shared/grouping.ts';
import {
  statLabels,
  eventStats,
  groupAxis,
  fieldInfo,
  metrics,
  type Unit,
  type Plan,
  type DataField,
  type Bins,
} from './pivot';
const all = '__all';
const methodHelp: Partial<Record<BinMethod, string>> = {
  jenks: '最小化组内平方离差，保留相同值。',
  stddev: '以均值为中心，按总体标准差设置切点。',
  headtail: '逐次按均值拆分，头部占比超过 40% 时停止。',
};
function Binning({
  values,
  field,
  k,
  kind,
  b,
  set,
}: {
  values: unknown[];
  field: string;
  k: number;
  kind: string;
  b?: Bins;
  set: (b?: Bins) => void;
}) {
  const axis = groupAxis(values, field, k, b);
  const [draft, input] = useState(b?.cuts?.join(', ') ?? '');
  const parse = (s: string) =>
    s
      .trim()
      .split(/[，,、\s]+/)
      .map(Number);
  const ok = (s: string) =>
    !!s.trim() &&
    parse(s).length < 10 &&
    parse(s).every((x, i, a) => Number.isFinite(x) && (!i || x > a[i - 1]));
  const { nums, zero, counts, cuts } = axis;
  if (field === all || axis.categories.length)
    return (
      <p>
        {kind} · {field === all ? '全部汇总' : axis.categories.length + ' 个类别，按原值分组'}
      </p>
    );
  const lo = nums[0],
    hi = nums[nums.length - 1];
  const buckets = Array.from({ length: 28 }, () => 0);
  for (const x of nums) buckets[Math.min(27, Math.floor(((x - lo) / (hi - lo || 1)) * 28))]++;
  return (
    <section>
      <div className="rg-pair">
        <label>
          {kind}的分组方式
          <select
            aria-label={kind + '分级方法'}
            value={b?.method || 'quantile'}
            onChange={(e) => {
              const method = e.target.value as BinMethod;
              const manual = cuts.length ? cuts : [lo ?? 0];
              input(manual.join(', '));
              set({ zero, method, ...(method === 'manual' ? { cuts: manual } : {}) });
            }}
          >
            {Object.entries(binMethods).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="rg-check">
          <input type="checkbox" checked={zero} onChange={(e) => set({ ...b, zero: e.target.checked })} />
          零值单列
        </label>
      </div>
      {b?.method && methodHelp[b.method] && <small>{methodHelp[b.method]}</small>}
      {b?.method === 'manual' && (
        <label className="rg-field">
          切点 · 递增排列，用逗号分开
          <input
            aria-label={kind + '阈值'}
            value={draft}
            required
            pattern={ok(draft) ? undefined : 'a^'}
            onChange={(e) => {
              input(e.target.value);
              if (ok(e.target.value)) set({ ...b, cuts: parse(e.target.value) });
            }}
          />
        </label>
      )}
      {nums.length > 0 && (
        <div className="rg-chart">
          {buckets.map((n, i) => (
            <i title={n + ' 个'} key={i} style={{ height: (100 * n) / Math.max(...buckets) + '%' }} />
          ))}
          {cuts.map(
            (x) =>
              hi > lo &&
              x <= hi &&
              x >= lo && <b key={x} style={{ left: ((x - lo) / (hi - lo)) * 100 + '%' }} title={String(x)} />,
          )}
        </div>
      )}
      <div className="rg-binlist">
        {Array.from({ length: cuts.length + 1 }, (_, i) => i + 1).map((id) => (
          <span key={id} title={axis.range(id, 16)}>
            {axis.range(id, 3)} <b>n={counts.get(id) || 0}</b>
          </span>
        ))}
        {zero && <span>零值 {counts.get(0) || 0}</span>}
        <span>缺测 {counts.get(-1) || 0}</span>
      </div>
      {!!cuts.length && (
        <details className="rg-cut-precision">
          <summary>完整切点</summary>
          <p>{cuts.map(String).join('，')}</p>
        </details>
      )}
    </section>
  );
}
export function Grouping({
  rows,
  fields = [],
  plan,
  set,
  compact = false,
}: {
  rows: Unit[];
  fields?: DataField[];
  plan: Plan;
  set: (p: Plan) => void;
  compact?: boolean;
}) {
  const [draft, edit] = useState<Plan>();
  const options = fields.length ? fields.map((f) => f.key) : metrics;
  const label = (k: string) => fieldInfo(k, fields)[0];

  return (
    <div className={'rg-group' + (compact ? ' compact' : '')}>
      {(['row', 'col', 'metric'] as const).map((role, i) => (
        <label key={role}>
          {['行', '列', '值'][i]}
          <select
            aria-label={'透视' + ['行', '列', '值'][i]}
            value={plan[role]}
            onChange={(e) => {
              const key = e.target.value;
              const next = { ...plan, [role]: key };
              if (role !== 'metric') {
                const other = role === 'row' ? 'col' : 'row';
                delete next[role === 'row' ? 'rowBins' : 'colBins'];
                if (key !== all && key === plan[other]) {
                  next[other] = plan[role];
                  delete next[other === 'row' ? 'rowBins' : 'colBins'];
                }
              }
              if (
                role === 'metric' &&
                eventStats.includes(plan.stat) &&
                !fields.some((f) => f.key === key && f.origin?.prop === 'links')
              )
                next.stat = 'sum';
              set(next);
            }}
          >
            {role !== 'metric' && <option value={all}>全部</option>}
            {options
              .filter((k) => role !== 'metric' || fields.find((f) => f.key === k)?.type !== 'category')
              .map((k) => (
                <option key={k} value={k}>
                  {label(k)}
                </option>
              ))}
          </select>
        </label>
      ))}
      <label>
        汇总
        <select
          aria-label="统计方式"
          value={plan.stat}
          onChange={(e) => set({ ...plan, stat: e.target.value as Plan['stat'] })}
        >
          {Object.entries(statLabels)
            .filter(
              ([k]) =>
                !eventStats.includes(k) ||
                fields.some((f) => f.key === plan.metric && f.origin?.prop === 'links'),
            )
            .map(([k, s]) => (
              <option value={k} key={k}>
                {s}
              </option>
            ))}
        </select>
      </label>
      <button
        disabled={groupSummary(plan, fields) === '按类别'}
        onClick={() => edit(plan)}
        className="rg-group-edit"
      >
        分组 · {groupSummary(plan, fields)}
      </button>
      {draft && (
        <Modal title="分析分组" close={() => edit(undefined)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              set(draft);
              edit(undefined);
            }}
          >
            <main>
              <label className="rg-field">
                目标档数
                <select
                  aria-label="目标档数"
                  value={draft.k}
                  onChange={(e) => edit({ ...draft, k: +e.target.value })}
                >
                  {Array.from({ length: 9 }, (_, i) => (
                    <option key={i} value={i + 2}>
                      {i + 2} 档
                    </option>
                  ))}
                </select>
              </label>
              {(['row', 'col'] as const).map((key, i) => (
                <Binning
                  key={key}
                  field={draft[key]}
                  kind={(i ? '列' : '行') + ' · ' + label(draft[key])}
                  k={draft.k}
                  values={rows.map((u) => u[draft[key]])}
                  b={key === 'row' ? draft.rowBins : draft.colBins}
                  set={(b) => edit({ ...draft, [i ? 'colBins' : 'rowBins']: b })}
                />
              ))}
              <p>相同值不拆分，等于切点归入较低档。头尾断裂与标准差可能少于目标档数。</p>
            </main>
            <footer>
              <button type="button" onClick={() => edit(undefined)}>
                取消
              </button>
              <button className="rg-action" type="submit">
                应用分组
              </button>
            </footer>
          </form>
        </Modal>
      )}
    </div>
  );
}
