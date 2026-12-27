import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useMember } from '../identity';
import type { Settings, Summary } from './useChats';

export function ChatSettings({
  item,
  close,
  save,
}: {
  item: Summary;
  close: () => void;
  save: (s: Settings | null) => void;
}) {
  const member = useMember();
  const [long, keep] = useState(!item.expires);
  const [remove, confirm] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog className="ac-box" ref={dialog} onClose={close} aria-label="对话管理">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          save(remove ? null : { title: String(data.get('title')), keep: data.get('keep') === 'long' });
          close();
        }}
      >
        <div className="ac-row">
          <b>对话管理</b>
          <button type="button" onClick={close} aria-label="关闭">
            <X />
          </button>
        </div>
        {remove ? (
          <p>删除「{item.title}」后，所有轮次和方案都将无法恢复。已生成的研究结果不受影响。</p>
        ) : (
          <>
            <label>
              对话名称
              <input name="title" required maxLength={80} defaultValue={item.title} />
            </label>
            <label>
              保存期限
              <select
                name="keep"
                onChange={(e) => keep(e.target.value === 'long')}
                defaultValue={item.expires ? 'short' : 'long'}
              >
                <option value="short">短期 · 最后修改后 7 天</option>
                <option value="long" disabled={!member.name}>
                  长期 · 直到手动删除
                </option>
              </select>
            </label>
            <p>
              {long
                ? '长期对话不会自动到期。'
                : item.expires
                  ? '当前将于 ' + new Date(item.expires).toLocaleString('zh-CN') + ' 到期。'
                  : '保存后 7 天内未修改将自动删除。'}
              {!member.name && '游客可注册账号后转为长期保存。'}只保存问答和研究方案，本地文件需重新选择。
            </p>
          </>
        )}
        <button className="ac-submit">{remove ? '确认删除' : '保存设置'}</button>
        <button type="button" onClick={() => confirm(!remove)}>
          {remove ? '取消' : '删除对话'}
        </button>
      </form>
    </dialog>
  );
}
