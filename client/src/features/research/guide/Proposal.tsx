import { ScopeEditor } from './ScopeEditor';
import { ArrowUpRight, Check, FileSearch } from 'lucide-react';
import { type Plan, adjustPlan } from './guideData';

export function Proposal({
  plan,
  change,
  status,
}: {
  plan: Plan;
  change: (p: Plan) => void;
  status: string;
}) {
  const d = plan.design;
  if (!d) return null;
  const { region, scale, period } = d.intent;
  const fallback = (k: 'region' | 'period' | 'scale', name: string) =>
    d.intent.uncertain?.includes(k) ? name + '待核实' : name + '未指定';
  const pair = plan.steps.some((s) => s.enabled && ['correlation', 'scaleCompare'].includes(s.id));
  const events = plan.domain === 'custom' && plan.roles.some((r) => r.id === 'eventTable');
  return (
    <>
      <div className="gp-scope">
        <span>{region || fallback('region', '地区')}</span>
        <span>{scale || (plan.table ? fallback('scale', '尺度') : '建议街道或乡镇')}</span>
        <span>{plan.domain === 'weifang' ? plan.year + ' 年' : period || fallback('period', '时段')}</span>
        <button onClick={() => document.getElementById('gp-data')?.scrollIntoView()}>
          <FileSearch />
          {status}
        </button>
      </div>
      {plan.domain === 'custom' && (
        <div className="scope-shortcuts">
          {plan.table && <ScopeEditor plan={plan} change={change} />}
          <button
            type="button"
            onClick={() => {
              const panel = document.querySelector<HTMLDetailsElement>('#gp-data details.sources');
              if (panel) {
                panel.open = true;
                panel.scrollIntoView({ block: 'start' });
              }
            }}
          >
            查看数据来源与准备步骤 ↓
          </button>
        </div>
      )}
      <p className="gp-goal">{d.goal}</p>
      {d.answer && <p className="gp-answer">{d.answer}</p>}
      {d.guidance && (d.guidance.hypothesis || d.guidance.review) && (
        <details className="gp-review">
          <summary>如何验证这个想法</summary>
          {d.guidance.hypothesis && <p>{d.guidance.hypothesis}</p>}
          {d.guidance.review && <p>{d.guidance.review}</p>}
        </details>
      )}
      {d.blockers.map((x) => (
        <p key={x} className="gp-warning">
          {x}
        </p>
      ))}
      {d.paths.length > 0 && (
        <section>
          <h3>研究路径</h3>
          {d.paths.map((x, index) => (
            <div className="gp-path" key={x.title}>
              <span>{String(index + 1).padStart(2, '0')}</span>
              <strong>{x.title}</strong>
              <p>{x.detail}</p>
              {x.action ? (
                <button onClick={() => change(adjustPlan(plan, x.action!))}>
                  切换 <ArrowUpRight />
                </button>
              ) : d.paths.some((a) => a.action) ? (
                <small>
                  <Check />
                  当前
                </small>
              ) : null}
            </div>
          ))}
        </section>
      )}
      {!plan.table && d.metrics.length > 0 && (
        <section id="gp-metrics">
          <h3>指标与口径</h3>
          {d.metrics.map((m, index) => (
            <div className="gp-metric" key={m.name}>
              <span>{pair && index < 2 ? 'XY'[index] : '·'}</span>
              <strong>{m.name}</strong>
              <p>{m.formula}</p>
              <small>{m.unit}</small>
            </div>
          ))}
          {events && (
            <div className="gp-measure">
              台账口径{' '}
              {(
                [
                  ['batch', '按批去重'],
                  ['total', '批次数'],
                  ['records', '按记录'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  aria-pressed={d.intent.measure === id}
                  onClick={() => d.intent.measure !== id && change(adjustPlan(plan, id))}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {d.cautions.map((x) => (
            <p className="gp-note" key={x}>
              {x}
            </p>
          ))}
        </section>
      )}
    </>
  );
}
