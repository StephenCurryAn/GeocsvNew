import { useState } from 'react';
import { CircleHelp, ChevronDown } from 'lucide-react';
import {
  toggleStep,
  describe,
  pairOptions,
  readIntent,
  steps,
  type Plan,
  type Step,
  type TableStudy,
} from './guideData';
import { stepChoices, explainStep, comparisons } from './stepChoices';
import { selectedPairs, type Comparison } from './observations';
import './steps.css';

function Help({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <details className="gs-help">
      <summary aria-label={'解释' + name}>
        <CircleHelp />
        举例说明
        <ChevronDown />
      </summary>
      <div>{children}</div>
    </details>
  );
}
function SpatialSteps({ plan, change }: { plan: Plan; change: (p: Plan) => void }) {
  const [editing, edit] = useState(false);
  const [initialRoles] = useState(plan.roles);
  const choices = stepChoices(plan, initialRoles);
  const optional = choices.filter((s) => !s.enabled);
  const [last, remember] = useState<{ before: Plan; after: Plan; text: string }>();
  function delta(a: Plan, b: Plan, id: Step) {
    return a.steps
      .filter((s) => s.enabled && s.id !== id && !b.steps.some((n) => n.id === s.id && n.enabled))
      .map((s) => s.label);
  }
  function toggle(id: Step, on: boolean) {
    const next = toggleStep(plan, id, on);
    const removed = delta(plan, next, id),
      added = delta(next, plan, id);
    const info = [
      (on ? '已启用' : '已暂停') + steps[id],
      removed.length ? '同时暂停了' + removed.join('、') : '',
      added.length ? '同步启用' + added.join('、') : '',
    ].filter(Boolean);
    remember({ before: plan, after: next, text: info.join('。') + '。' });
    change(next);
  }
  function item(s: (typeof choices)[number], index: number) {
    const info = explainStep(plan, s.id);
    const impact = editing && s.enabled && !s.fixed ? delta(plan, toggleStep(plan, s.id, false), s.id) : [];
    const automatic = s.id === 'join' || s.id === 'audit';
    return (
      <div className="gs-step" key={s.id}>
        <div className="gs-index">{s.enabled ? String(index + 1).padStart(2, '0') : '+'}</div>
        <div className="gs-copy">
          <label>
            {editing && !automatic && (
              <input
                type="checkbox"
                disabled={s.fixed}
                checked={s.enabled}
                onChange={(e) => toggle(s.id, e.target.checked)}
              />
            )}
            <span>
              <strong>{info.title}</strong>
              <small>{s.label}</small>
            </span>
          </label>
          <p>{info.meaning}</p>
          {!!impact.length && <small>取消后将同时暂停{impact.join('、')}。重新勾选可恢复兼容步骤。</small>}
          {!s.enabled && plan.paused?.[s.id]?.length ? (
            <small>勾回时一并恢复可用的{plan.paused[s.id]!.map((k) => steps[k]).join('、')}。</small>
          ) : null}
          <Help name={s.label}>
            <p>
              <b>举个例子</b>
              {info.example}
            </p>
            <p>
              <b>需要什么</b>
              {info.input}
            </p>
            <p>
              <b>会得到什么</b>
              {info.output}
            </p>
          </Help>
        </div>
        {editing && s.fixed && <small>{automatic ? '自动完成' : '基础步骤'}</small>}
      </div>
    );
  }
  return (
    <section className="gs-editor">
      <div className="guide-section-head">
        <h3>计算步骤</h3>
        {choices.some((s) => !s.fixed) && (
          <button type="button" aria-expanded={editing} onClick={() => edit(!editing)}>
            {editing ? '收起编辑' : '编辑步骤'}
          </button>
        )}
      </div>
      <small>
        {editing
          ? '勾选或取消步骤会同步调整数据清单。基础步骤和自动核对会保留，点击「确认并运行」才开始计算。'
          : '按顺序查看每一步。点「举例说明」了解术语、所需数据和结果。'}
      </small>
      {last && plan.steps === last.after.steps && (
        <div className="prep step-change" role="status">
          {last.text}数据清单已同步。
          <button
            type="button"
            onClick={() => {
              change(last.before);
              remember(undefined);
            }}
          >
            撤销更改
          </button>
        </div>
      )}
      <div className="guide-options gs-list">{choices.filter((s) => s.enabled).map(item)}</div>
      {editing && optional.length > 0 && (
        <>
          <h4>还可以做什么</h4>
          <div className="guide-options gs-list">{optional.map(item)}</div>
        </>
      )}
    </section>
  );
}

function MethodExample({ method, table }: { method: 'pearson' | 'spearman'; table: TableStudy }) {
  const pair = selectedPairs(table)[0] ?? pairOptions(table.variables)[0];
  const linear = method === 'pearson';
  const ys = linear ? [2, 4, 6, 8, 10] : [1, 2, 4, 8, 16];
  const points = ys.map((n, i) => [20 + 29 * i, 74 - ((n - ys[0]) * 58) / (ys[4] - ys[0])]);
  return (
    <div className="gs-example">
      <figure>
        <svg
          viewBox="0 0 156 92"
          role="img"
          aria-label={linear ? '五个点落在同一条上升直线上' : '五个点从左向右依次升高，增幅越来越大'}
        >
          <path d="M12 7V82H146 M12 45H146 M12 16H146" fill="none" stroke="var(--border)" />
          <polyline
            points={points.map((p) => p.join(',')).join(' ')}
            stroke="var(--accent)"
            strokeWidth="1.4"
            strokeDasharray={linear ? undefined : '3 3'}
            fill="none"
          />
          {points.map(([x, y]) => (
            <circle
              key={x}
              cx={x}
              cy={y}
              r="4"
              fill="var(--rubric)"
              stroke="var(--surface)"
              strokeWidth="1.25"
            />
          ))}
        </svg>
        <figcaption>假设数据 · 仅作示意</figcaption>
      </figure>
      <div>
        <p>
          假设{pair.left}依次为 1、2、3、4、5，{pair.right}分别为 {ys.join('、')}。
        </p>
        <p>{comparisons[method].example}</p>
        <p>
          <b>如何读数</b>接近 1 表示同向，接近 −1 表示反向。接近 0 只说明{linear ? '直线趋势' : '排序关系'}
          不明显。
        </p>
      </div>
    </div>
  );
}
function TableSteps({ plan, table, change }: { plan: Plan; table: TableStudy; change: (p: Plan) => void }) {
  function update(table: TableStudy) {
    const next = { ...plan, table };
    const design = describe(next, readIntent(plan.design?.intent));
    change({ ...next, design });
  }
  return (
    <section className="gs-editor">
      <h3>想比较哪些指标？</h3>
      <div className="guide-options gs-pairs">
        {pairOptions(table.variables).map(({ id, left, right }) => (
          <label key={id}>
            <input
              type="checkbox"
              checked={table.pairs.includes(id)}
              onChange={(e) =>
                update({
                  ...table,
                  pairs: e.target.checked ? [...table.pairs, id] : table.pairs.filter((x) => x !== id),
                })
              }
            />
            {left} 与 {right}
          </label>
        ))}
      </div>
      <h3>怎么比较？</h3>
      <small>可以同时选两种方法。勾选只调整方案，确认后才会计算。</small>
      <div className="guide-options gs-list">
        {(Object.keys(comparisons) as TableStudy['methods']).map((key) => {
          const choice = comparisons[key];
          return (
            <div className="gs-step" key={key}>
              <div className="gs-copy">
                <label>
                  <input
                    type="checkbox"
                    checked={table.methods.includes(key)}
                    onChange={(e) =>
                      update({
                        ...table,
                        methods: e.target.checked
                          ? [...table.methods, key]
                          : table.methods.filter((m) => m !== key),
                      })
                    }
                  />
                  <span>
                    <strong>{choice.title}</strong>
                    <small>{choice.name}</small>
                  </span>
                </label>
                <p>{choice.help}</p>
                <Help name={choice.name}>
                  <MethodExample method={key} table={table} />
                </Help>
              </div>
            </div>
          );
        })}
      </div>
      <p className="gp-note">{plan.design?.cautions[0]}</p>
    </section>
  );
}

export function CalculationSteps({ plan, change }: { plan: Plan; change: (p: Plan) => void }) {
  return plan.table ? (
    <TableSteps plan={plan} table={plan.table} change={change} />
  ) : (
    <SpatialSteps plan={plan} change={change} />
  );
}

export function TableResults({ table, results }: { table: TableStudy; results: Comparison }) {
  return (
    <section className="guide-results gs-results" aria-live="polite">
      <h3>指标比较结果</h3>
      {results.map((r) => (
        <div key={r.id}>
          <strong>
            {r.left} 与 {r.right}
          </strong>
          <p>
            使用「{r.xKey}」和「{r.yKey}」两列 · 有效 {r.n} 行，排除未配对 {r.missing} 行
          </p>
          {r.n < 3 ? (
            <p>有效记录不足 3 行，本次不报告系数。请核对所选列是否为数值，单位请写在表头。</p>
          ) : (
            table.methods.map((k) => {
              const v = r.values[k];
              return (
                <p key={k}>
                  {comparisons[k].name}{' '}
                  {v === null
                    ? '至少一列数值没有变化或无法计算，系数未定义'
                    : v.toFixed(3) + ' · ' + (Math.abs(v) < 0.0005 ? '接近零' : v > 0 ? '正相关' : '负相关')}
                </p>
              );
            })
          )}
        </div>
      ))}
      <small>
        正相关表示两项倾向于一起增减，负相关表示倾向于反向变化。系数接近 0
        时，这种趋势不明显。未做显著性检验，不能据此判断因果。
      </small>
    </section>
  );
}
