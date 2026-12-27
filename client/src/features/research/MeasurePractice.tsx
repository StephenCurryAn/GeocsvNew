import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FlaskConical, X } from 'lucide-react';
import { catalog } from '../../../../server/src/modules/research/shared/spatialPlan.ts';
import { fields, metrics } from './pivot';
import { api, roles } from './regions/data';
import { selectedPlan } from './measureInputs';
import { Picker, SixTerms } from './MeasureGuide';

export type Exercise = 'spatial' | 'morphology' | 'points';
const tabs = { spatial: '空间测度', morphology: '形态测度', points: '点位归属' };
const cases = {
  middleGrid: '完整覆盖',
  threshold: '恰好 95% 有效',
  gap: '仅 90% 有效',
  shift: '网格偏移 10 m',
  degrees: '投影不同',
};
type Files = Record<string, { name: string; bytes: number }>;
type Row = { name: string; code: string; series?: number[]; [key: string]: unknown };
type Output = {
  rows: Row[];
  mode: Exercise;
  simulated: true;
  audit?: { seq: number; id: string; status: string; code: string | null }[];
};
const states: Record<string, string> = {
  matched: '已归属',
  duplicate: '重复编号',
  ambiguous: '共边，匹配两区',
  outside: '区域外',
};
const descriptions = {
  spatial: '从问题出发挑指标。默认试算道路密度、直线距离与两期建成占比变化，取消勾选就能减少所需文件。',
  morphology: '固定算六项。和空间测度相比，这里用三期共同有效的格子，还会算建成边缘密度和路口密度。',
  points: '点位落面属于区域统计。这里另用两块相邻区域，看看重复、共边与范围外的点如何处理。',
};
const display = (v: unknown) =>
  typeof v === 'number' ? v.toLocaleString('zh-CN', { maximumFractionDigits: 5 }) : '缺失';
function Results({ data, ids }: { data: Output; ids: string[] }) {
  const variables =
    data.mode === 'morphology'
      ? metrics.map((id) => [id, ...fields[id]])
      : data.mode === 'points'
        ? [['count', '归属点位', '个']]
        : catalog.filter(([id]) => ids.includes(id)).map(([id, , label, unit]) => [id, label, unit]);
  return (
    <div className="mp-results">
      <h3 role="status">
        模拟计算完成 <small>仅本次查看</small>
      </h3>
      <table>
        <thead>
          <tr>
            <th>指标</th>
            {data.rows.map((r) => (
              <th key={r.code}>{r.name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {variables.map(([id, label, unit]) => (
            <tr key={id}>
              <th>
                {label} <small>{unit}</small>
              </th>
              {data.rows.map((r) => (
                <td key={r.code}>{display(r[id])}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {data.mode === 'morphology' && (
        <p>
          {data.rows.map((r) => r.name + ' ' + r.series?.map((n) => display(n) + '%').join(' → ')).join('，')}
          。表中建成占比和边缘密度都看基期，净变化用末期减基期。
        </p>
      )}
      {data.audit ? (
        <>
          <p>只计入明确归属的点。共边点同时匹配两个面，单独列出。</p>
          <table>
            <thead>
              <tr>
                <th>行 / 编号</th>
                <th>判定</th>
                <th>区域</th>
              </tr>
            </thead>
            <tbody>
              {data.audit.map((a) => (
                <tr key={a.seq}>
                  <th>
                    {a.seq} / {a.id}
                  </th>
                  <td>{states[a.status]}</td>
                  <td>{a.code || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : (
        <>
          {(data.mode === 'morphology' || ids.includes('density')) && (
            <p>
              每区有 260 m 道路，覆盖 0.02 km²。道路密度为 0.26 ÷ 0.02 = 13 km/km²。
              {data.mode === 'morphology' && '区内有 1 个路口，折算为每平方公里 50 个。'}
            </p>
          )}
          {(data.mode === 'morphology' || ids.includes('nearest')) && (
            <p>这两块矩形的面内代表点和几何中心重合，距模拟干道 40 m，即 0.04 km。</p>
          )}
          {data.mode === 'spatial' && ids.includes('change') && (
            <p>两期分别按自己的有效像元统计。占比变化等于末期占比减基期占比。</p>
          )}
        </>
      )}
    </div>
  );
}
export function PracticeButton({ mode }: { mode: Exercise }) {
  const [target, set] = useState<Element | null>(null);
  return (
    <>
      <button
        type="button"
        className="mp-entry"
        onClick={(e) => set(e.currentTarget.closest('.research') || document.body)}
      >
        <FlaskConical size={16} />
        载入模拟数据
      </button>
      {target && createPortal(<Practice initial={mode} close={() => set(null)} />, target)}
    </>
  );
}
export function Practice({ initial, close }: { initial: Exercise; close: () => void }) {
  const [mode, change] = useState(initial);
  const [files, setFiles] = useState<Files>(),
    [problem, setProblem] = useState(''),
    [pending, wait] = useState(false);
  const [picked, choose] = useState(['density', 'nearest', 'change']);
  const [middle, switchGrid] = useState('middleGrid');
  const [deduplicate, check] = useState(true);
  const [result, setResult] = useState<Output>();
  const ref = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [reload, retry] = useState(0);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    const ac = new AbortController();
    api<{ files: Files; simulated: true }>('/practice', undefined, ac.signal)
      .then((r) => {
        if (!r.simulated || !r.files) throw Error('模拟文件未就绪，请稍后重试。');
        if (!ac.signal.aborted) setFiles(r.files);
      })
      .catch((e) => {
        if (!ac.signal.aborted) setProblem(e.message);
      });
    return () => {
      ac.abort();
      el.close();
    };
  }, [reload]);
  const plan = selectedPlan(picked);
  const required =
    mode === 'morphology'
      ? ['areas', 'lines', 'firstGrid', middle, 'lastGrid']
      : mode === 'points'
        ? ['pointAreas', 'points']
        : plan.inputs;
  function clear() {
    setResult(undefined);
    setProblem('');
  }
  async function run() {
    if (pending || !files || !required.length) return;
    clear();
    wait(true);
    try {
      const params =
        mode === 'spatial'
          ? { mode, steps: picked }
          : mode === 'points'
            ? { mode, deduplicate }
            : { mode, middle };
      const data = await api<Output>('/practice', params);
      if (!data.simulated || data.mode !== mode) throw Error('模拟结果与当前设置不一致。');
      setResult(data);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : '请重新试算');
    } finally {
      wait(false);
      requestAnimationFrame(() => panel.current?.scrollIntoView({ block: 'nearest' }));
    }
  }
  return (
    <dialog
      className="mp-window"
      aria-label="模拟数据体验"
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
    >
      <header>
        <div>
          <FlaskConical />
          <strong>模拟数据体验</strong>
        </div>
        <button type="button" title="关闭模拟体验" onClick={close}>
          <X />
        </button>
      </header>
      <div className="mp-scroll">
        <div className="mp-modes">
          {(Object.keys(tabs) as Exercise[]).map((key) => (
            <button
              key={key}
              disabled={pending || !files}
              type="button"
              aria-pressed={key === mode}
              onClick={() => {
                if (key === mode) return;
                change(key);
                clear();
              }}
            >
              {tabs[key]}
            </button>
          ))}
        </div>
        <p>{descriptions[mode]}</p>
        {!files ? (
          problem ? (
            <p role="alert">
              {problem}{' '}
              <button
                type="button"
                onClick={() => {
                  clear();
                  retry(reload + 1);
                }}
              >
                重新载入
              </button>
            </p>
          ) : (
            <p>正在载入模拟文件…</p>
          )
        ) : (
          <div className="mp-layout">
            <div>
              <h3>
                {mode === 'spatial' ? '选择指标' : mode === 'morphology' ? '选择中期影像' : '点位计数规则'}
              </h3>
              {mode === 'spatial' ? (
                <Picker
                  chosen={picked}
                  compact
                  disabled={pending}
                  choose={(ids) => {
                    choose(ids);
                    clear();
                  }}
                />
              ) : mode === 'morphology' ? (
                <>
                  <select
                    aria-label="模拟中期影像"
                    disabled={pending}
                    value={middle}
                    onChange={(e) => {
                      switchGrid(e.target.value);
                      clear();
                    }}
                  >
                    {Object.entries(cases).map(([id, label]) => (
                      <option value={id} key={id}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <p>任一区域三期共同有效面积不足 95% 会停止。中期缺失的格子，另外两期也要扣除。</p>
                  {middle === 'threshold' && (
                    <p>
                      甲镇基期的 50 个建成格中有 10 个在中期缺失。三期统一扣除后，基期从 50 / 200 变成 40 /
                      190。
                    </p>
                  )}
                  <SixTerms />
                </>
              ) : (
                <label className="mp-dedup">
                  <input
                    type="checkbox"
                    checked={deduplicate}
                    disabled={pending}
                    onChange={(e) => {
                      check(e.target.checked);
                      clear();
                    }}
                  />
                  按点位编号去重
                </label>
              )}
              <h3>{required.length ? '已载入 ' + required.length + ' 份模拟文件' : '请至少勾选一项指标'}</h3>
              <dl>
                {required.map((key) => (
                  <div key={key}>
                    <dt>{key === 'pointAreas' ? '区域边界' : roles[key] || '中期栅格'}</dt>
                    <dd>{files[key].name}</dd>
                  </div>
                ))}
              </dl>
              {mode === 'points' ? (
                <p>区域按 code 识别，点位按 id 识别。6 行中包含一个重复编号。关闭去重后每行单独判断。</p>
              ) : (
                required.length > 0 && (
                  <>
                    <p>两块相邻的矩形，每块宽 100 m、长 200 m。边界编码字段为 id，坐标为 WGS84 经纬度。</p>
                    {required.includes('lines') && <p>roads 为全部道路，major 字段为 1 的线表示模拟干道。</p>}
                    {required.includes('targets') && <p>仅用模拟干道作为距离目标。</p>}
                    {(required.includes('firstGrid') || required.includes('lastGrid')) && (
                      <p>
                        {mode === 'morphology' && middle === 'degrees'
                          ? '中期使用经纬度，和首末期的米制网格不一致。'
                          : '模拟网格采用 EPSG:32650，每格边长 10 m。'}
                        类别 7 表示建成用地，排除 0、10 和缺失像元。年份仅用于区分期次。
                      </p>
                    )}
                  </>
                )
              )}
            </div>
            <div ref={panel} className="mp-answer">
              {pending ? (
                <p role="status">正在用模拟文件计算…</p>
              ) : problem ? (
                <div role="alert">
                  <h3>本次模拟未通过</h3>
                  <p>{problem}</p>
                  <p>{mode === 'morphology' ? '可切回“完整覆盖”再算一次。' : ''} 原研究不受影响。</p>
                </div>
              ) : result ? (
                <Results data={result} ids={plan.steps.map((s) => s.id)} />
              ) : (
                <>
                  <h3>计算前看一看</h3>
                  <svg viewBox="0 0 320 186" role="img" aria-label="模拟几何关系示意图">
                    {mode === 'points' ? (
                      <>
                        <path d="M14 31H214V131H14ZM114 31V131" fill="var(--pale)" stroke="var(--accent)" />
                        {[
                          [64, 81],
                          [64, 71],
                          [114, 81],
                          [314, 81],
                          [164, 81],
                        ].map(([x, y], i) => (
                          <circle key={i} cx={x} cy={y} r={4} fill="var(--rubric)" />
                        ))}
                        <circle cx="64" cy="71" r="7" stroke="var(--rubric)" fill="none" />
                        <text x="33" y="52">
                          Alpha
                        </text>
                        <text x="137" y="52">
                          Beta
                        </text>
                        <text x="262" y="65">
                          区域外
                        </text>
                        <text x="86" y="156">
                          共边点
                        </text>
                      </>
                    ) : (
                      <>
                        <path d="M80 10H240V170H80ZM160 10V170" fill="var(--pale)" stroke="var(--accent)" />
                        {required.includes('lines') && (
                          <path d="M120 26V154M200 26V154" strokeWidth="2" stroke="var(--accent)" />
                        )}
                        {(required.includes('lines') || required.includes('targets')) && (
                          <>
                            <path d="M64 58H256" strokeWidth="3" stroke="var(--rubric)" />
                            <text x="264" y="62">
                              干道
                            </text>
                          </>
                        )}
                        <text x="91" y="140">
                          甲
                        </text>
                        <text x="172" y="140">
                          乙
                        </text>
                        <text x="16" y="96">
                          200 m
                        </text>
                      </>
                    )}
                  </svg>
                  <p>几何关系示意图 · 完全虚构</p>
                  <p>
                    {mode === 'points'
                      ? '小圆点表示记录，双圈表示位置重合。你觉得有几条会计入区域？'
                      : mode === 'spatial'
                        ? '选择想看的指标，下方按钮会用已载入的文件试算。'
                        : '基期、中期和末期使用同一网格。试算后可以更换中期影像，对比缺失值带来的影响。'}
                  </p>
                </>
              )}
            </div>
          </div>
        )}
      </div>
      <footer>
        <span>仅用模拟数据 · 不保存，不修改已有研究</span>
        <button type="button" onClick={close}>
          返回原配置
        </button>
        <button
          type="button"
          className="mp-go"
          disabled={!files || pending || !required.length}
          onClick={run}
        >
          {pending ? '正在计算…' : '开始模拟计算'}
        </button>
      </footer>
    </dialog>
  );
}
