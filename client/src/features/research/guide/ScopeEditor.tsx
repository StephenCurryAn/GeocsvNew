import { useState } from 'react';
import { readIntent, tablePlan, type Plan, type ScopeKey } from './guideData';

export function ScopeEditor({ plan, change }: { plan: Plan; change: (p: Plan) => void }) {
  const [editing, edit] = useState(false);
  const [error, fail] = useState('');
  if (!plan.table || !plan.design) return null;
  const scope = plan.design.intent;
  const table = plan.table;
  function apply(data: FormData) {
    const input = (k: string) => String(data.get(k) || '').trim();
    const variables = table.variables.map((_, i) => input('v' + i));
    if (variables.some((v) => !v) || new Set(variables).size !== variables.length)
      return fail('各指标名称要填写完整且不能重复。');
    const dates = input('period');
    if (dates && !/^(?:19|20)\d{2}(?:\s*年?\s*[-–至到]\s*(?:19|20)\d{2})?\s*年?(?:全年)?$/.test(dates))
      return fail('请输入年份或起止年份，如 2022 或 2020–2022。');
    const years = dates.match(/\d{4}/g) ?? [];
    if (years.length === 2 && years[0] > years[1]) return fail('起始年份不能晚于结束年份。');
    const intent = readIntent({
      region: input('region'),
      period: years.length ? years.join('–') + ' 年' : '',
      scale: input('scale'),
    });
    const next = tablePlan({ ...table, variables }, intent, plan.source);
    const original = tablePlan(table, scope, plan.source).title;
    change({ ...next, title: plan.title === original ? next.title : plan.title, agent: plan.agent });
    edit(false);
    fail('');
  }
  return (
    <div className="prep scope-editor">
      <button
        type="button"
        aria-expanded={editing}
        onClick={() => {
          edit(!editing);
          fail('');
        }}
      >
        {editing ? '取消修改' : '修改条件'}
      </button>
      {editing && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            apply(new FormData(e.currentTarget));
          }}
        >
          <p>留空表示不限定，按导入的数据核对。修改后会重新检查匹配，已有结果保留在运行记录中。</p>
          <div className="prep-grid">
            {(
              [
                ['region', '研究范围', '城市或区域'],
                ['scale', '统计尺度', '按天、按月或按地区'],
                ['period', '分析年份', '2022 或 2020–2022'],
              ] as [ScopeKey, string, string][]
            ).map(([k, label, hint]) => (
              <label key={k}>
                {label}
                <input name={k} defaultValue={scope[k]} maxLength={36} placeholder={hint} />
              </label>
            ))}
            {table.variables.map((v, i) => (
              <label key={i}>
                指标 {i + 1}
                <input name={'v' + i} defaultValue={v} maxLength={24} />
              </label>
            ))}
          </div>
          {error && <p role="alert">{error}</p>}
          <button type="submit">应用条件</button>
        </form>
      )}
    </div>
  );
}
