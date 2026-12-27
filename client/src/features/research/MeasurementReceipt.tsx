import { useEffect, useState } from 'react';
import { useWorkbenchAppearance } from '../../layouts/WorkbenchTheme';
import { formExample } from '../../../../server/src/modules/research/shared/formArchive.ts';
import { Library } from './Library';
import { Inventory } from './Measurement';
import { useMember } from './identity';
import { getJson, type Run } from './studyData';

const parentUrl = (id: string) =>
  id === formExample ? '?studio&example' : '?studio&run=' + encodeURIComponent(id);

function phaseLabel(run: Run) {
  if (run.phase === 'cancelling') return '正在停止计算';
  if (run.phase === 'committing') return '校验几何并提交到 PostGIS，当前无法取消';
  if (run.progress < 2) return '正在启动本机进程';
  if (run.progress < 5) return '读取边界与区域编码';
  if (run.progress < 10) return '读取车行道路';
  if (run.progress < 15) return '核对投影、栅格与道路标识';
  if (run.progress < 20) return '投影道路并建立空间索引';
  if (run.progress < 95) return '逐个单元计算六项指标';
  return '核查单元数量和指标完整性';
}

export function MeasurementReceipt({ id }: { id: string }) {
  const [library, configure] = useState(false);
  const { dark } = useWorkbenchAppearance();
  const member = useMember();
  const [run, setRun] = useState<Run>(),
    [error, fail] = useState(''),
    [pending, wait] = useState(false),
    [key, refresh] = useState(0);
  useEffect(() => {
    const ac = new AbortController();
    let timer: number;
    async function poll() {
      try {
        const data = await getJson<Run>(
          '/api/research/status?excludeGeometry=1&id=' + encodeURIComponent(id),
          { signal: ac.signal, headers: { 'X-Research-Owner': member.id } },
        );
        if (ac.signal.aborted) return;
        setRun(data);
        fail('');
        if (data.status === 'running') timer = window.setTimeout(poll, 850);
      } catch (e) {
        if (!ac.signal.aborted) fail(e instanceof Error ? e.message : '暂时无法读取版本');
      }
    }
    void poll();
    return () => {
      ac.abort();
      clearTimeout(timer);
    };
  }, [id, key, member.id]);
  async function cancel() {
    wait(true);
    try {
      await getJson('/api/research/run/' + encodeURIComponent(id) + '/cancel', {
        method: 'POST',
        headers: { 'X-Research-Owner': member.id },
      });
      refresh((v) => v + 1);
    } catch (e) {
      fail(e instanceof Error ? e.message : '取消请求失败');
    } finally {
      wait(false);
    }
  }
  const done = run?.status === 'succeeded',
    running = run?.status === 'running';
  const meta = run?.binding?.measurement;
  const previous = meta?.parent;
  const result = new URL(location.href);
  result.searchParams.delete('receipt');
  if (run?.readOnly || (run?.binding && (run.binding.mode !== 'compute' || run.binding.archivedFrom)))
    return (
      <main className="research measure-receipt">
        <section className="measure-copy">
          <p>该版本没有独立的形态测度回执。</p>
          <a href={result.href}>打开研究</a>
        </section>
      </main>
    );
  const title =
    error && !run
      ? '暂时无法读取运行记录'
      : !run
        ? '查询运行状态'
        : running
          ? '形态测度进行中'
          : done
            ? '形态测度已完成'
            : run.status === 'cancelled'
              ? '已取消测度'
              : '形态测度未完成';
  return (
    <main className={'research measure-receipt' + (dark ? ' dark' : '')}>
      <section className="measure-copy">
        <small>GeoCSV / 运行记录</small>
        <h1 role="status">{title}</h1>
        <p>
          {run?.binding?.title || '形态测度'} <code>{id}</code>
        </p>
        {run?.createdAt && (
          <p>
            {new Date(run.createdAt).toLocaleString()}
            {run.completedAt
              ? ' 耗时 ' +
                ((Date.parse(run.completedAt) - Date.parse(run.createdAt)) / 1000).toFixed(1) +
                ' 秒'
              : ''}
          </p>
        )}
        {error && (
          <p role="alert">
            {error}。尚未核实最新状态，请勿重复启动。
            <button onClick={() => refresh((v) => v + 1)}>重新查询</button>
          </p>
        )}
        {running && (
          <>
            <progress aria-label="形态测度进度" max={100} value={run.progress} />
            <p aria-live="polite">
              {run.progress}% {phaseLabel(run)}
            </p>
            <p>进度按阶段和已处理的面估算。仅计算阶段可取消，进入事务写入后请等待完成。离开页面仍会继续。</p>
            <button disabled={pending || !run.canCancel || !!error} onClick={cancel}>
              取消本次计算
            </button>
          </>
        )}
        {done && (
          <p className="measure-note">
            已完成 100% · {run.rows?.length} 个单元。结果已提交至 PostGIS。
            {meta
              ? '已新建独立版本，创建时仅自己可见。公共案例、原始文件与旧版本均保留。'
              : '历史版本未记录完整的输入绑定和来源版本，无法追溯原页面。'}
          </p>
        )}
        {run && !running && !done && (
          <p className="measure-note" data-failed={run.status === 'failed'}>
            {run.error && <>{run.error}。</>}本次未提交测度结果。已保留运行记录，原版本可继续使用。
          </p>
        )}
        <nav>
          {done && (
            <a className="rs-primary" href={result.href}>
              打开此版本
            </a>
          )}
          {previous && (
            <a href={parentUrl(previous)}>
              返回{previous === formExample ? '公共快照' : '来源版本 ' + previous.slice(0, 8)}
            </a>
          )}
          {!running && <button onClick={() => configure(true)}>返回数据集库</button>}
          <a href="?studio">回到开始页</a>
        </nav>
        <p>
          可收藏本页，或在{member.name ? '同一账号' : '当前浏览器的访客身份'}下通过「数据集库 →
          运行记录」按版本号重新打开。{!member.name && '清除浏览器数据可能失去访客访问权限。'}
        </p>
        {meta && run?.binding && <Inventory meta={meta} binding={run.binding} />}
      </section>
      {library && (
        <Library initial={run?.binding} parent={done ? id : previous} close={() => configure(false)} />
      )}
    </main>
  );
}
