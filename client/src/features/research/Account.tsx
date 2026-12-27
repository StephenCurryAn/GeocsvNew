import { useEffect, useRef, useState, type ReactNode } from 'react';
import { UserRound, X } from 'lucide-react';
import './account.css';

import { type Member, Identity, useMember } from './identity';
const eventKey = 'geocsv.identity';
async function account(action: string, body?: unknown, owner?: string): Promise<Member> {
  const response = await fetch('/api/research/account/' + action, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(owner ? { 'X-Research-Owner': owner } : {}) },
    body: JSON.stringify(body ?? {}),
  });
  const data = await response.json().catch(() => ({ error: '账号服务暂不可用' }));
  if (!response.ok) throw Error(data.error);
  return data;
}
let initial: Promise<Member> | undefined;
export function AccountProvider({ children }: { children: ReactNode }) {
  const [member, set] = useState<Member>();
  const [error, fail] = useState('');
  useEffect(() => {
    const session = () => account('session');
    initial ??= (async () =>
      navigator.locks ? await navigator.locks.request('geocsv.session', session) : await session())();
    initial.then(set).catch(() => fail('暂时无法连接研究库，请检查服务后重试。'));
    const changed = (e: StorageEvent) => {
      if (e.key === eventKey) location.reload();
    };
    const restored = (e: PageTransitionEvent) => {
      if (e.persisted) location.reload();
    };
    window.addEventListener('storage', changed);
    window.addEventListener('pageshow', restored);
    return () => {
      window.removeEventListener('storage', changed);
      window.removeEventListener('pageshow', restored);
    };
  }, []);
  if (!member)
    return (
      <main className="ac-loading">
        {error || '正在打开研究空间…'}
        {error && <button onClick={() => location.reload()}>重试</button>}
      </main>
    );
  return <Identity.Provider value={member}>{children}</Identity.Provider>;
}
export function AccountButton() {
  const member = useMember();
  const box = useRef<HTMLDialogElement>(null);
  const [mode, set] = useState<'login' | 'register' | 'password'>(member.name ? 'password' : 'login');
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  async function submit(action: string, fields?: FormData) {
    wait(true);
    fail('');
    try {
      await account(action, fields ? Object.fromEntries(fields) : {}, member.id);
      localStorage.setItem(eventKey, crypto.randomUUID());
      const url = new URL(location.href);
      if (action === 'login' || action === 'logout') {
        url.search =
          action === 'login' && url.searchParams.has('admin')
            ? '?studio&admin'
            : url.searchParams.has('planner')
              ? '?studio&planner'
              : url.searchParams.has('scenes')
                ? '?studio&scenes'
                : '?studio';
      }
      location.replace(url.href);
    } catch (e) {
      fail((e as Error).message);
      wait(false);
    }
  }
  const title = { login: '登录', register: '注册', password: '修改密码' }[mode];
  return (
    <>
      <button
        className="ac-button"
        title={member.name || '登录或注册'}
        onClick={() => {
          fail('');
          box.current?.showModal();
        }}
      >
        <UserRound size={16} />
        <span>{member.name || '登录 / 注册'}</span>
      </button>
      <dialog
        className="ac-box"
        ref={box}
        aria-label="研究账号"
        onClose={() => box.current?.querySelector('form')?.reset()}
      >
        <form
          key={mode}
          onSubmit={(e) => {
            e.preventDefault();
            void submit(mode, new FormData(e.currentTarget));
          }}
        >
          <div className="ac-row">
            <b>GeoCSV · 研究空间</b>
            <button type="button" aria-label="关闭" onClick={() => box.current?.close()}>
              <X size={18} />
            </button>
          </div>
          <h2>{member.name || title}</h2>
          <p>
            {member.name
              ? '研究和场景默认私有，可由管理员公开。对话仅本人可见。修改密码后，其他设备需要重新登录。'
              : mode === 'register'
                ? '注册会保留本浏览器的游客研究和对话。已有短期对话可单独转为长期。'
                : '登录后可在其他浏览器继续研究。游客内容不会并入已有账号，若要保留请注册新账号。'}
          </p>
          {(member.admin || member.canSetup) && (
            <a href="?studio&admin">{member.admin ? '管理后台' : '设置首位管理员'} ↗</a>
          )}
          {!member.name ? (
            <label>
              用户名
              <input
                name="name"
                autoComplete="username"
                minLength={2}
                maxLength={32}
                required
                placeholder="2–32 位文字或数字"
              />
            </label>
          ) : (
            <label>
              当前密码
              <input name="current" type="password" autoComplete="current-password" required />
            </label>
          )}
          <label>
            {member.name ? '新密码' : '密码'}
            <input
              name="password"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              type="password"
              minLength={10}
              maxLength={128}
              required
              placeholder="至少 10 个字符"
            />
          </label>
          {error && <p role="alert">{error}</p>}
          <button disabled={busy} className="ac-submit">
            {busy ? '请稍候…' : title}
          </button>
          {member.name ? (
            <button type="button" disabled={busy} onClick={() => void submit('logout')}>
              退出登录
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                fail('');
                set(mode === 'login' ? 'register' : 'login');
              }}
            >
              {mode === 'login' ? '没有账号？注册' : '已有账号？登录'}
            </button>
          )}
        </form>
      </dialog>
    </>
  );
}
