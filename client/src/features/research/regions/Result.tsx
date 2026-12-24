import { useEffect, useState } from 'react';
import { api, runUrl, type RecordRow, type Region, type Tool } from './data';
import { Modal } from './Setup';
import type { Unit } from '../pivot';
const labels: Record<string, string> = {
  outside: '未落入区域',
  boundary: '位于边界',
  duplicate: '重复编号',
  ambiguous: '多区重叠',
  conflict: '同号信息冲突',
  matched: '已归属',
  filtered: '筛除',
};
export function RegionalResult({
  region,
  runId,
  focus,
  initialPanel,
  close,
}: {
  region: Region;
  runId: string;
  focus: Unit;
  initialPanel?: string;
  close?: () => void;
}) {
  const [panel, setPanel] = useState(initialPanel || ''),
    [scope, filter] = useState('matched'),
    [offset, page] = useState(0);
  const [result, show] = useState<{ items: RecordRow[]; total: number }>(),
    [error, fail] = useState(''),
    [busy, wait] = useState(false);
  const { summary: s, config: c, plan } = region;
  const [rate, setRate] = useState(!!c.population),
    [name, rename] = useState(''),
    [saved, save] = useState<Tool>();
  const [incl, boundary] = useState(c.includeBoundary),
    [per, setPer] = useState(c.per),
    [category, pick] = useState(c.point.categoryFilter || '');
  const issues = (s.total || 0) - (s.matched || 0) - (s.filtered || 0);
  function open(p: string, choice = 'matched') {
    filter(choice);
    page(0);
    fail('');
    setPanel(p);
    save(undefined);
  }
  useEffect(() => {
    if (panel !== 'records') return;
    const ac = new AbortController();
    show(undefined);
    api<{ items: RecordRow[]; total: number }>(
      '/' +
        runId +
        '/records?' +
        new URLSearchParams({
          offset: String(offset),
          limit: '20',
          code: scope === 'matched' ? focus.code : '',
          status: scope,
        }),
      undefined,
      ac.signal,
    )
      .then(show)
      .catch((e) => {
        if (!ac.signal.aborted) fail(e.message);
      });
    return () => ac.abort();
  }, [runId, panel, scope, offset, focus.code]);
  async function submit() {
    wait(true);
    fail('');
    try {
      if (panel === 'tool')
        save(
          await api<Tool>('/tools', {
            runId,
            name: name.trim() || (rate ? '按人口标准化点位数' : '按区域统计点位'),
            mode: rate ? 'rate' : 'count',
          }),
        );
      else {
        const next = await api<{ runId: string }>('/' + runId + '/recompute', {
          config: {
            includeBoundary: incl,
            per,
            point: { ...c.point, categoryFilter: category },
            title: c.title.split(' · 重算')[0] + ' · 重算' + (category ? ' / ' + category : ''),
          },
        });
        location.assign(runUrl(next.runId));
      }
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <>
      {!initialPanel && (
        <section className="rs-section rg-summary">
          <h3>{region.sample ? '芝加哥市 · 2024 年 1 月' : '区域统计'}</h3>
          <div>
            <b>{(s.matched || 0).toLocaleString('zh-CN')}</b> / {s.total.toLocaleString('zh-CN')} 条已归属
          </div>
          <button onClick={() => open('records')}>{focus.name} · 查点位原始行 ↗</button>
          <button onClick={() => open('records', 'issues')}>
            需核对 {issues} 条 {s.filtered ? ' · 筛除 ' + s.filtered + ' 条' : ''} ↗
          </button>
          {!!s.missingPopulation && <p>{s.missingPopulation} 个区域缺人口或人口为零，人均值留空</p>}
          {!!s.unusedPopulation && <p>人口表中 {s.unusedPopulation} 个编码未匹配</p>}
          <div>
            <button onClick={() => open('rerun')}>改参重算</button>
            <button onClick={() => open('tool')}>存为工具</button>
          </div>
        </section>
      )}
      {panel && (
        <Modal
          title={panel === 'records' ? '点位原始记录' : panel === 'tool' ? '保存复合工具' : '调整参数并重算'}
          close={() => {
            setPanel('');
            close?.();
          }}
        >
          <main>
            {panel === 'records' ? (
              <>
                <div className="rg-record-head">
                  <select
                    aria-label="记录范围"
                    value={scope}
                    onChange={(e) => {
                      filter(e.target.value);
                      page(0);
                    }}
                  >
                    <option value="matched">{focus.name} · 已计入</option>
                    <option value="issues">全部待核对 · {issues}</option>
                    <option value="">全部输入 · {s.total}</option>
                    {Object.keys(labels)
                      .filter((k) => k !== 'matched' && s[k])
                      .map((k) => (
                        <option key={k} value={k}>
                          {labels[k]} · {s[k]}
                        </option>
                      ))}
                  </select>
                  <small>{result ? result.total + ' 条' : '读取中…'}</small>
                </div>
                <p>共边或位置冲突的点不重复分配。展开记录可核对坐标与原字段。</p>
                {result?.items.map((r) => (
                  <details key={r.seq}>
                    <summary>
                      第 {r.seq} 行 {r.pointId} {r.category}
                      <span>{labels[r.matchStatus]}</span>
                    </summary>
                    <p>
                      区域编码 {r.unitCode || '—'} 经纬度 {r.x}, {r.y}
                    </p>
                    {Object.entries(r.properties).map(([k, v]) => (
                      <div key={k}>
                        {k} {String(v)}
                      </div>
                    ))}
                  </details>
                ))}
                {result && !result.total && <p>这个范围内没有记录。</p>}
              </>
            ) : panel === 'tool' ? (
              saved ? (
                <>
                  <h3>
                    {saved.name} · v{saved.version} 已保存
                  </h3>
                  <p>回到开始页，在「我的工具」中选择这个版本，即可重新绑定数据。</p>
                </>
              ) : (
                <>
                  <label className="rg-field">
                    工具名称
                    <input
                      value={name}
                      placeholder={rate ? '按人口标准化点位数' : '按区域统计点位'}
                      maxLength={60}
                      onChange={(e) => rename(e.target.value)}
                    />
                  </label>
                  <h4>选择要封装的步骤</h4>
                  <div className="rg-graph">
                    <div>区域边界 ＋ 点位</div>
                    <b>↓</b>
                    <div>空间连接 → {c.point.id ? '编号去重并计数' : '按行计数'}</div>
                    {plan.mode === 'rate' && (
                      <>
                        <b>↓</b>
                        <label>
                          <input type="checkbox" checked={rate} onChange={(e) => setRate(e.target.checked)} />{' '}
                          关联人口表 → 按每 {c.per} 人标准化
                        </label>
                      </>
                    )}
                  </div>
                  <p>保存输入角色和计算规则，不保存文件、原字段名或类别取值。同名保存会创建新版本。</p>
                </>
              )
            ) : (
              <>
                <p>沿用原始输入创建新运行，保留当前结果。</p>
                {region.categoryCount > 200 && <p>列出前 200 类，可直接输入其他类别。</p>}
                {c.point.category && region.categoryCount > 200 && (
                  <input aria-label="输入类别" value={category} onChange={(e) => pick(e.target.value)} />
                )}
                {c.point.category && (
                  <label className="rg-field">
                    点位类别
                    <select value={category} onChange={(e) => pick(e.target.value)}>
                      <option value="">全部类别</option>
                      {region.categories.map((k) => (
                        <option key={k}>{k}</option>
                      ))}
                    </select>
                  </label>
                )}
                {c.population && (
                  <label className="rg-field">
                    每多少人
                    <input type="number" value={per} min={1} onChange={(e) => setPer(+e.target.value)} />
                  </label>
                )}
                <label className="rg-check">
                  <input type="checkbox" checked={incl} onChange={(e) => boundary(e.target.checked)} />
                  包含边界点，排除同时匹配多个区域的点
                </label>
              </>
            )}
            {error && <p role="alert">{error}</p>}
          </main>
          <footer>
            {panel === 'records' ? (
              <>
                <button disabled={!offset} onClick={() => page(offset - 20)}>
                  上一页
                </button>
                <button disabled={!result || offset + 20 >= result.total} onClick={() => page(offset + 20)}>
                  下一页
                </button>
              </>
            ) : panel === 'tool' && saved ? (
              <a href="?studio">查看我的工具 →</a>
            ) : (
              <button disabled={busy} className="rg-action" onClick={submit}>
                {panel === 'tool' ? '确认保存' : '创建新运行'}
              </button>
            )}
          </footer>
        </Modal>
      )}
    </>
  );
}
