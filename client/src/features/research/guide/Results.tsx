import { runLink, type Report } from './guideData';
function download(item: Report) {
  const url = URL.createObjectURL(
    new Blob(
      [
        item.title +
          '\n' +
          item.created +
          '\n' +
          item.report +
          '\n' +
          item.projects.map((id) => new URL(runLink(id), location.href).href).join('\n'),
      ],
      { type: 'text/plain;charset=utf-8' },
    ),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = 'GeoCSV-' + item.created.slice(0, 10) + '.txt';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
export function Records({ items, unsaved, retry }: { items: Report[]; unsaved?: Report; retry: () => void }) {
  if (!items.length && !unsaved) return null;
  return (
    <section className="prep records" id="gp-records">
      <div className="prep-head">
        <h3>运行记录</h3>
        <small>{items.length} 条已随对话保存</small>
      </div>
      <p>
        以下为运行时的快照，不随当前方案改变。对话过期或删除后记录移除。本地文件重算时需重新绑定，已生成的空间项目可单独打开。
      </p>
      {unsaved && (
        <p role="alert">
          当前结果未保存，离开会丢失。<button onClick={retry}>重试保存</button>
          <button onClick={() => download(unsaved)}>下载本次结果</button>
        </p>
      )}
      {items.map((item, i) => (
        <details key={item.id} open={i === 0}>
          <summary>
            {new Date(item.created).toLocaleString()} {item.title}
          </summary>
          <div className="record-text">{item.report.split('\n\n输入与处理记录\n')[0]}</div>
          {item.report.includes('\n\n输入与处理记录\n') && (
            <details>
              <summary>查看输入文件、匹配与处理规则</summary>
              <div className="record-text">
                {item.report.split('\n\n输入与处理记录\n').slice(1).join('\n')}
              </div>
            </details>
          )}
          {item.projects.map((id, j) => (
            <a key={id} href={runLink(id)}>
              打开空间项目 {j + 1} ↗{' '}
            </a>
          ))}
          <button type="button" onClick={() => download(item)}>
            下载结果摘要
          </button>
        </details>
      ))}
    </section>
  );
}
