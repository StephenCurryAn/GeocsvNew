import { useEffect, useState } from 'react';
import { formExample } from '../../../../server/src/modules/research/shared/formArchive.ts';
import { getJson } from './studyData';
import type { Doc } from './flow/Reader';
import { useMember } from './identity';
import { branches, preset } from './flow/model';
import { fields, pivot, statLabels, type Plan, type Unit } from './pivot';
import { studyPeriod } from './studyScope';

export function ArchiveFlow({
  page,
  plan,
  rows,
  focus,
  selection,
  open,
  exportRows,
}: {
  page: string;
  plan: Plan;
  rows: Unit[];
  focus: Unit;
  selection: string;
  open: (page: string) => void;
  exportRows: () => void;
}) {
  const member = useMember();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const knowledge = page === '知识资料';
  const graph = preset(plan);
  async function copy() {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/research/examples/form/copy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Research-Owner': member.id },
        body: JSON.stringify({ graph }),
      });
      const data = await response.json();
      if (!response.ok || !data.runId) throw Error(data.error || '未能创建副本，请检查本机研究服务。');
      location.assign(
        '?studio&run=' +
          encodeURIComponent(data.runId) +
          '&focus=' +
          encodeURIComponent(focus.code) +
          (knowledge ? '&knowledge' : '&flow'),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : '未能创建副本，请检查本机研究服务。');
      setBusy(false);
    }
  }
  return (
    <section className="archive-preview">
      <h3>公共快照 · 只读</h3>
      <p>{studyPeriod().label}</p>
      {knowledge ? (
        <>
          <h4>如何读这张透视表</h4>
          <p>
            按{fields[plan.row][0]}分行，按{fields[plan.col][0]}分列。每格显示{fields[plan.metric][0]}的
            {statLabels[plan.stat]}，n
            是该格街镇数。点格子联动地图和明细，切换分位后同一个街镇的组员可能变化。
          </p>
          <h4>数据和方法</h4>
          <p>
            建成占比采用三期土地覆被共同有效像元。变化按末期减基期计算，单位是百分点。道路时间不同，不能据此判断道路建设带来了变化。
          </p>
          <button onClick={() => open('口径与血缘')}>查看来源、阈值与口径</button>
          <button onClick={() => open('形态测度')}>查看六项指标公式</button>
          <ArchiveLibrary metric={plan.metric} />
          <p>全文检索、上传资料和关联街镇需要个人研究空间。</p>
        </>
      ) : (
        <>
          <div className="archive-graph" aria-label="当前透视与对照分支预览">
            <div>
              <b>街镇形态 · {rows.length} 个单元</b>
              <span>
                {fields[plan.row][0]} × {fields[plan.col][0]} → {fields[plan.metric][0]}
                {statLabels[plan.stat]}
              </span>
            </div>
            {branches(graph).map(({ id, params }, i) => {
              const table = pivot(rows, params);
              const small = [...table.cells.values()].filter((c) => c.list.length < 3).length;
              return (
                <div key={id}>
                  <b>
                    {i ? '对照' : '当前'} · {params.k} 分位
                  </b>
                  <span>{table.cells.size} 个有样本的格</span>
                  <span>样本不足 3 个的格 · {small}</span>
                </div>
              );
            })}
          </div>
          <p>当前显示 · {selection}。上图按全部街镇预览，地图高亮和明细搜索不会改变计算样本。</p>
          <p>
            公共快照无法直接写入运行记录。副本保留指标、分组参数和定位。先点「运行流程」，再选透视节点调整参数，单步重算后可在「双屏对比」查看结果，在地图或双屏中保存发现。
          </p>
          {page === '保存发现' && <button onClick={exportRows}>直接导出当前明细 CSV</button>}
        </>
      )}
      <button className="archive-copy" disabled={busy} onClick={copy}>
        {busy ? '正在创建…' : knowledge ? '创建个人副本并打开知识资料' : '创建个人副本并打开画布'}
      </button>
      <p>
        新建一份仅自己可见的研究，原案例保持不变。{!member.name && '访客副本仅关联当前浏览器的访客身份。'}
      </p>
      {error && <p role="alert">{error}</p>}
      <button onClick={() => open('数据集库')}>从源数据重新计算或打开历史版本</button>
    </section>
  );
}

const publicEvidence = '/api/research/evidence/' + formExample;
function ArchiveLibrary({ metric }: { metric: string }) {
  const [docs, setDocs] = useState<Doc[]>();
  const [search, query] = useState('');
  const [error, fail] = useState('');
  useEffect(() => {
    const ac = new AbortController();
    getJson<{ docs: Doc[] }>(publicEvidence, { signal: ac.signal })
      .then(({ docs }) => setDocs(docs))
      .catch(() => {
        if (!ac.signal.aborted) fail('本机未能载入公共资料。可先查看上方的指标公式和口径。');
      });
    return () => ac.abort();
  }, []);
  if (error) return <p role="alert">{error}</p>;
  if (!docs) return <p role="status">正在读取公共资料…</p>;
  const results = docs
    .filter((d) => (d.title + ' ' + d.source).toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => Number(b.metric === metric) - Number(a.metric === metric));
  return (
    <div className="archive-library">
      <h4>公共资料 · {results.length}</h4>
      <input
        type="search"
        aria-label="查找公共资料"
        placeholder="按标题或来源查找"
        value={search}
        onChange={(e) => query(e.target.value)}
      />
      {!results.length && <p>没有匹配的资料，请换一个关键词。</p>}
      {results.map((d) =>
        d.pdf ? (
          <a
            key={d.id}
            href={publicEvidence + '/file/' + encodeURIComponent(d.id)}
            target="_blank"
            rel="noreferrer"
          >
            {d.title} · {d.count} 页 ↗
          </a>
        ) : (
          <ArchiveEntry key={d.id} doc={d} />
        ),
      )}
    </div>
  );
}
function ArchiveEntry({ doc }: { doc: Doc }) {
  const [body, set] = useState('');
  return (
    <details
      onToggle={async (e) => {
        if (!e.currentTarget.open || body) return;
        try {
          const { pages } = await getJson<{ pages: string[] }>(
            publicEvidence + '/page/' + encodeURIComponent(doc.id),
          );
          set(pages.join('\n') || '暂无正文');
        } catch {
          set('资料暂时无法读取，请重新打开知识资料。');
        }
      }}
    >
      <summary>{doc.title}</summary>
      <p>{body || '正在读取…'}</p>
      {doc.link ? (
        <a href={doc.link} target="_blank" rel="noreferrer">
          {doc.source} ↗
        </a>
      ) : (
        <small>{doc.source}</small>
      )}
    </details>
  );
}
