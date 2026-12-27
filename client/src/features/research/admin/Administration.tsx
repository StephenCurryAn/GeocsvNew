import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Files,
  Globe2,
  History,
  Layers,
  LockKeyhole,
  Moon,
  RefreshCw,
  Search,
  ShieldCheck,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { useWorkbenchAppearance } from '../../../layouts/WorkbenchTheme';
import { getJson } from '../studyData';
import { Brand } from '../Brand';
import { AccountButton } from '../Account';
import { useMember } from '../identity';
import {
  resourceLabels,
  transferScope,
  dependencies,
  type Item,
  type Inventory,
  type Change,
} from '../../../../../server/src/modules/research/shared/management';
import './admin.css';

const api = '/api/research/admin';
const tabs = [
  {
    key: 'study',
    name: '研究案例',
    icon: BookOpen,
    help: '按版本管理归属和公开范围。公开后，访客可以浏览边界与指标。',
  },
  {
    key: 'scene',
    name: '场景应用',
    icon: Layers,
    help: '公开前请核对场景正文和关联的研究版本。含原件的场景仅供本人查看。',
  },
  {
    key: 'user',
    name: '用户管理',
    icon: Users,
    help: '管理注册用户的角色与登录权限。停用账号会注销全部会话，保留已有研究。',
  },
  {
    key: 'legacy',
    name: '历史资料',
    icon: Files,
    help: '将未归属的文件、工具、公式和模板分配给注册用户。分配后将移入该用户的研究空间。',
  },
  { key: 'log', name: '操作记录', icon: History, help: '最近 200 次管理操作，按时间倒序排列。' },
] as const;
type Tab = (typeof tabs)[number]['key'];
const modes: Record<string, string> = {
  region: '区域统计',
  compute: '城市形态',
  join: '指标挂接',
  spatial: '空间测度',
};
const pageSize = 10;
const date = (iso: string) =>
  new Date(iso).toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' });
const part = (i: Item) => (['study', 'scene', 'user'].includes(i.kind) ? i.kind : 'legacy');
const short = (i: Item) => i.id.slice(0, 8);
function ownerLabel(i: Item, users: Item[]) {
  return i.builtin
    ? '系统示例'
    : !i.owner
      ? '未分配'
      : users.find((u) => u.id === i.owner)?.title || '游客 · ' + i.owner.slice(0, 6);
}
async function post(action: string, body: unknown, id: string) {
  return getJson<{ action: string }>(api + '/' + action, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Research-Owner': id },
    body: JSON.stringify(body),
  });
}
export default function Administration() {
  const member = useMember();
  const { dark, changeMode } = useWorkbenchAppearance();
  return (
    <div className={'research adm' + (dark ? ' dark' : '')}>
      <header className="rs-header">
        <a href="?studio">
          <Brand />
        </a>
        <span className="adm-head">
          <ShieldCheck />
          管理后台
        </span>
        <div className="rs-head-end">
          <a href="?studio">
            <ArrowLeft />
            返回首页
          </a>
          <AccountButton />
          <button title="切换深浅主题" onClick={() => changeMode(dark ? 'light' : 'dark')}>
            {dark ? <Sun /> : <Moon />}
          </button>
        </div>
      </header>
      {member.admin ? <Dashboard /> : <Activation />}
    </div>
  );
}

function Activation() {
  const member = useMember();
  const [error, fail] = useState(''),
    [busy, wait] = useState(false);
  return (
    <main className="adm-setup">
      <div className="adm-kicker">GEOCSV &nbsp; / &nbsp; ADMINISTRATION</div>
      <h1>{member.canSetup ? '设置首位管理员' : '需要管理员权限'}</h1>
      {!member.name ? (
        <>
          <p>
            {member.canSetup
              ? '请先登录或注册用于管理研究空间的账号，再使用本机激活码授权。'
              : '请使用管理员账号登录。'}
          </p>
          <AccountButton />
        </>
      ) : member.canSetup ? (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            wait(true);
            fail('');
            try {
              await post('activate', { code: new FormData(e.currentTarget).get('code') }, member.id);
              location.reload();
            } catch (e) {
              fail((e as Error).message);
              wait(false);
            }
          }}
        >
          <p>
            即将为 <strong>{member.name}</strong> 授予管理权限。请从启动服务的电脑读取{' '}
            <code>.tmp/admin-setup.txt</code>，输入一次性激活码。
          </p>
          <input
            aria-label="本机激活码"
            type="password"
            autoComplete="off"
            name="code"
            required
            placeholder="本机激活码"
          />
          {error && <p role="alert">{error}</p>}
          <button disabled={busy} className="adm-primary">
            激活管理员
          </button>
        </form>
      ) : (
        <p>当前账号没有访问权限，请联系现有管理员授权。</p>
      )}
    </main>
  );
}

function Dashboard() {
  const member = useMember();
  const [data, set] = useState<Inventory>(),
    [error, fail] = useState(''),
    [busy, wait] = useState(false),
    [note, tell] = useState('');
  const [tab, show] = useState<Tab>('study'),
    [page, jump] = useState(0),
    [query, search] = useState(''),
    [filter, narrow] = useState(''),
    [who, by] = useState('');
  const [selected, open] = useState<Item[]>();
  const [checked, check] = useState<Item[]>([]);
  const refresh = useCallback(async () => {
    check([]);
    wait(true);
    fail('');
    try {
      set(await getJson<Inventory>(api, { headers: { 'X-Research-Owner': member.id } }));
    } catch (e) {
      fail((e as Error).message);
      set(undefined);
    } finally {
      wait(false);
    }
  }, [member.id]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    if (note) {
      const id = setTimeout(() => tell(''), 5000);
      return () => clearTimeout(id);
    }
  }, [note]);
  const items = data?.items ?? [],
    users = items.filter((i) => i.kind === 'user'),
    log = data?.log ?? [];
  const area = tabs.find((t) => t.key === tab)!;
  const viewing = tab === 'study' || tab === 'scene',
    accounts = tab === 'user';
  function switchTo(tab: Tab, value = '') {
    check([]);
    show(tab);
    jump(0);
    search('');
    narrow('');
    by(value);
    tell('');
  }
  const filtered = items.filter((i) => part(i) === tab);
  const term = query.trim().toLowerCase();
  const matches = filtered.filter((i) => {
    if (
      ![i.title, i.id, i.region, i.owner, ownerLabel(i, users), resourceLabels[i.kind]]
        .join(' ')
        .toLowerCase()
        .includes(term)
    )
      return false;
    if (who && i.owner !== who) return false;
    switch (filter) {
      case 'free':
        return !i.builtin && !i.owner;
      case 'private':
        return !i.public && !!i.owner;
      case 'public':
        return i.public;
      case 'admin':
        return i.admin;
      case 'disabled':
        return i.disabled;
      case 'enabled':
        return !i.disabled;
      default:
        return !filter || filter === i.kind;
    }
  });
  const multiple = tab === 'legacy' || filter === 'free';
  const picked = multiple ? matches.filter((i) => checked.includes(i)) : [];
  const records = log.filter((e) =>
    [e.title, e.action, e.actor, e.target].join(' ').toLowerCase().includes(term),
  );
  const count = tab === 'log' ? records.length : matches.length;
  const pages = Math.max(1, Math.ceil(count / pageSize)),
    current = Math.min(page, pages - 1),
    start = current * pageSize;
  return (
    <main className="adm-main">
      <nav aria-label="后台功能">
        {tabs.map((t) => (
          <button
            key={t.key}
            aria-current={t.key === tab ? 'page' : undefined}
            onClick={() => switchTo(t.key)}
          >
            <t.icon />
            {t.name}
            <small>{t.key === 'log' ? log.length : items.filter((i) => part(i) === t.key).length}</small>
          </button>
        ))}
      </nav>
      <div className="adm-lead">
        <div>
          <h1>{area.name}</h1>
          <p>{area.help}</p>
        </div>
        {viewing && (
          <button
            className="adm-queue"
            onClick={() => {
              search('');
              by('');
              narrow('free');
              jump(0);
            }}
          >
            待分配 <strong>{filtered.filter((i) => !i.builtin && !i.owner).length}</strong>
            <ChevronRight />
          </button>
        )}
      </div>
      <div className="adm-tools">
        <label>
          <Search />
          <input
            type="search"
            placeholder={
              accounts
                ? '搜索用户名或编号'
                : tab === 'log'
                  ? '搜索操作、对象或管理员'
                  : '搜索名称、编号或归属用户'
            }
            value={query}
            onChange={(e) => {
              search(e.target.value);
              jump(0);
            }}
          />
        </label>
        {viewing && (
          <select
            aria-label="归属用户"
            value={who}
            onChange={(e) => {
              by(e.target.value);
              jump(0);
            }}
          >
            <option value="">全部用户</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.title}
              </option>
            ))}
          </select>
        )}
        {tab !== 'log' && (
          <select
            aria-label="筛选状态"
            value={filter}
            onChange={(e) => {
              narrow(e.target.value);
              jump(0);
            }}
          >
            <option value="">{tab === 'legacy' ? '全部类型' : '全部状态'}</option>
            {viewing ? (
              <>
                <option value="free">未分配</option>
                <option value="public">公开</option>
                <option value="private">仅自己可见</option>
              </>
            ) : accounts ? (
              <>
                <option value="admin">管理员</option>
                <option value="enabled">正常</option>
                <option value="disabled">已停用</option>
              </>
            ) : (
              Object.entries(resourceLabels)
                .slice(3)
                .map(([key, name]) => (
                  <option value={key} key={key}>
                    {name}
                  </option>
                ))
            )}
          </select>
        )}
        <button className="adm-refresh" disabled={busy} title="刷新列表" onClick={() => void refresh()}>
          <RefreshCw />
          刷新
        </button>
      </div>
      {multiple && count > 0 && (
        <div className="adm-batch">
          <label>
            <input
              type="checkbox"
              checked={picked.length === count}
              onChange={(e) => check(e.target.checked ? matches : [])}
            />{' '}
            选择全部匹配项（{count}）
          </label>
          <button className="adm-multi" disabled={!picked.length} onClick={() => open(picked)}>
            批量分配{picked.length ? ' · ' + picked.length : ''}
          </button>
        </div>
      )}
      {note && (
        <div className="adm-note" role="status">
          {note}
        </div>
      )}
      {error ? (
        <p role="alert">{error}</p>
      ) : (
        <div className="adm-scroll">
          <table data-tab={tab}>
            <thead>
              <tr>
                {(tab === 'log'
                  ? ['操作对象', '管理员', '变更内容', '操作时间']
                  : accounts
                    ? ['用户名', '角色', '研究 / 场景', '账号状态', '注册日期', '']
                    : viewing
                      ? [
                          tab === 'study' ? '案例 / 版本' : '场景 / 图幅',
                          '归属用户',
                          '可见范围',
                          tab === 'study' ? '创建日期' : '更新日期',
                          '',
                        ]
                      : ['资料名称', '类型', '创建日期', '']
                ).map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tab === 'log'
                ? records.slice(start, start + pageSize).map((e) => (
                    <tr key={e.id}>
                      <td>
                        {e.title}
                        <small>{e.target.slice(0, 8)}</small>
                      </td>
                      <td>{e.actor}</td>
                      <td>{e.action}</td>
                      <td>{new Date(e.at).toLocaleString()}</td>
                    </tr>
                  ))
                : matches.slice(start, start + pageSize).map((i) => {
                    const own = i.id === member.id;
                    const total = (kind: string) =>
                      items.filter((j) => j.kind === kind && j.owner === i.id).length;
                    return (
                      <tr key={i.kind + i.id}>
                        <td>
                          {multiple && (
                            <input
                              type="checkbox"
                              className="adm-select"
                              aria-label={'选择 ' + i.title}
                              checked={picked.includes(i)}
                              onChange={(e) =>
                                check(e.target.checked ? [...picked, i] : picked.filter((j) => j !== i))
                              }
                            />
                          )}
                          <strong>
                            {i.title}
                            {own ? ' · 我' : ''}
                          </strong>
                          <small>
                            {short(i)}
                            {i.kind === 'study'
                              ? '  /  ' +
                                (modes[i.mode!] ?? i.mode) +
                                (i.status === 'succeeded'
                                  ? ''
                                  : i.status === 'failed'
                                    ? ' · 失败'
                                    : ' · 计算中')
                              : i.kind === 'scene'
                                ? '  /  ' + i.region + ' · ' + i.count + ' 幅'
                                : ''}
                          </small>
                        </td>
                        {accounts ? (
                          <>
                            <td>{i.admin ? '管理员' : '普通用户'}</td>
                            <td>
                              <button onClick={() => switchTo('study', i.id)} title="查看研究">
                                {total('study')} 个研究
                              </button>{' '}
                              /{' '}
                              <button onClick={() => switchTo('scene', i.id)} title="查看场景">
                                {total('scene')} 个场景
                              </button>
                            </td>
                            <td className={i.disabled ? 'adm-alert' : ''}>
                              {i.disabled ? '已停用' : '正常'}
                            </td>
                          </>
                        ) : viewing ? (
                          <>
                            <td className={!i.owner && !i.builtin ? 'adm-alert' : ''}>
                              {ownerLabel(i, users)}
                            </td>
                            <td>
                              {i.public ? (
                                <span className="adm-pub">
                                  <Globe2 />
                                  公开
                                </span>
                              ) : (
                                <span>
                                  <LockKeyhole />
                                  {i.owner ? '仅自己可见' : '未公开'}
                                </span>
                              )}
                            </td>
                          </>
                        ) : (
                          <td>{resourceLabels[i.kind]}</td>
                        )}
                        <td>{date(i.date)}</td>
                        <td>
                          {i.builtin ? (
                            '平台维护'
                          ) : own ? (
                            '当前账号'
                          ) : (
                            <button onClick={() => open([i])}>
                              {!i.owner && !accounts ? '分配' : '管理'} <ChevronRight />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
            </tbody>
          </table>
          {!count && (
            <p className="adm-empty">
              {busy
                ? '正在载入…'
                : term || who || filter
                  ? '没有匹配的条目，请调整筛选条件。'
                  : tab === 'legacy'
                    ? '历史资料均已分配。'
                    : '暂无记录。'}
            </p>
          )}
        </div>
      )}
      <footer>
        <span>共 {count} 条</span>
        <button aria-label="上一页" disabled={current === 0} onClick={() => jump(current - 1)}>
          <ChevronLeft />
        </button>
        {current + 1} / {pages}
        <button aria-label="下一页" disabled={current + 1 === pages} onClick={() => jump(current + 1)}>
          <ChevronRight />
        </button>
      </footer>
      {selected && (
        <Edit
          selection={selected}
          items={items}
          users={users}
          close={() => open(undefined)}
          save={async (data) => {
            const result = await post('change', data, member.id);
            open(undefined);
            tell(result.action);
            await refresh();
          }}
        />
      )}
    </main>
  );
}

function Edit({
  selection,
  items,
  users,
  close,
  save,
}: {
  selection: Item[];
  items: Item[];
  users: Item[];
  close: () => void;
  save: (input: Change) => Promise<void>;
}) {
  const item = selection[0],
    batch = selection.length > 1;
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    box.current?.showModal();
  }, []);
  const [owner, assign] = useState(item.owner ?? ''),
    [published, publish] = useState(!!item.public),
    [admin, grant] = useState(!!item.admin),
    [disabled, disable] = useState(!!item.disabled),
    [revoke, kick] = useState(false);
  const [busy, wait] = useState(false),
    [error, fail] = useState('');
  const account = item.kind === 'user',
    story = item.kind === 'scene',
    visibility = story || item.kind === 'study';
  const connected = transferScope(selection, items);
  const references = dependencies(item, items);
  const blocked = story
    ? item.documents
      ? '含原件，请移除后再公开。'
      : references.some((i) => !i.public)
        ? '请先公开下列关联版本。'
        : ''
    : item.status !== 'succeeded'
      ? '仅已完成的研究可以公开。'
      : '';
  const transfer = !!owner && owner !== item.owner;
  const changed = account
    ? admin !== item.admin || disabled !== item.disabled || revoke
    : transfer || published !== !!item.public;
  return (
    <dialog
      className="adm-dialog"
      ref={box}
      aria-labelledby="adm-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          wait(true);
          fail('');
          try {
            await save({
              kind: item.kind,
              id: item.id,
              stamp: item.stamp,
              ...(account
                ? { admin, disabled, revoke }
                : batch
                  ? { owner, batch: selection.slice(1).map(({ kind, id, stamp }) => ({ kind, id, stamp })) }
                  : { owner, public: published }),
            });
          } catch (e) {
            fail((e as Error).message);
            wait(false);
          }
        }}
      >
        <header>
          <span className="adm-kicker">
            {resourceLabels[item.kind]} &nbsp; / &nbsp; {short(item)}
          </span>
          <button type="button" aria-label="关闭" disabled={busy} onClick={close}>
            <X />
          </button>
        </header>
        <h2 id="adm-title">{batch ? '批量分配 ' + selection.length + ' 项资料' : item.title}</h2>
        {account ? (
          <>
            <label>
              账号角色
              <select value={admin ? 'admin' : 'user'} onChange={(e) => grant(e.target.value === 'admin')}>
                <option value="user">普通用户</option>
                <option value="admin">管理员</option>
              </select>
            </label>
            <label>
              账号状态
              <select value={disabled ? 'off' : 'on'} onChange={(e) => disable(e.target.value === 'off')}>
                <option value="on">正常</option>
                <option value="off">已停用</option>
              </select>
            </label>
            <label className="adm-check">
              <input
                type="checkbox"
                checked={revoke || disabled || admin !== item.admin}
                disabled={disabled || admin !== item.admin}
                onChange={(e) => kick(e.target.checked)}
              />
              注销全部设备的登录会话
            </label>
            {(admin !== item.admin || disabled !== item.disabled) && (
              <p>
                变更角色或停用后，原会话立即失效。
                {admin && !disabled ? '管理员可以更改用户权限、资料归属与公开范围。' : ''}
              </p>
            )}
          </>
        ) : (
          <>
            <label>
              归属用户
              <select required value={owner} onChange={(e) => assign(e.target.value)}>
                {!item.owner && (
                  <option value="" disabled>
                    选择注册用户
                  </option>
                )}
                {item.owner && !users.some((u) => u.id === item.owner) && (
                  <option value={item.owner}>{ownerLabel(item, users)}</option>
                )}
                {users.map((u) => (
                  <option key={u.id} value={u.id} disabled={u.disabled}>
                    {u.title}
                    {u.disabled ? '（已停用）' : ''}
                  </option>
                ))}
              </select>
            </label>
            {(batch || (transfer && visibility)) && (
              <details open className="adm-links">
                <summary>
                  {visibility ? (
                    <>
                      一并转交 {connected.filter((i) => i.kind === 'study').length} 个研究版本、
                      {connected.filter((i) => i.kind === 'scene').length} 个场景
                    </>
                  ) : (
                    '所选资料'
                  )}
                </summary>
                {connected.map((i) => (
                  <small key={i.kind + i.id}>
                    {short(i)} · {i.title} {i.public ? ' · 已公开' : ''}
                  </small>
                ))}
                {visibility && (
                  <p>
                    包含研究记录、流程和证据。{item.owner ? '原用户将失去编辑权限。' : ''}
                    {batch ? '批量分配不会公开资料。' : '其他版本的公开范围保持不变。'}
                  </p>
                )}
              </details>
            )}
            {visibility && !batch && (
              <>
                <label>
                  可见范围
                  <select
                    value={published ? 'yes' : 'no'}
                    onChange={(e) => publish(e.target.value === 'yes')}
                  >
                    <option value="no">仅自己可见</option>
                    <option value="yes" disabled={!!blocked}>
                      公开
                    </option>
                  </select>
                </label>
                {blocked ? (
                  <p className="adm-alert">{blocked}</p>
                ) : published ? (
                  <p>
                    {story
                      ? '所有访客均可查看场景内容、图幅和关联指标。'
                      : '所有访客均可查看该版本的名称、边界、单元名称、数值指标和 LISA 分类。原始文件、记录明细与证据保持私有。'}
                  </p>
                ) : (
                  <p>只有归属用户可以打开{story ? '此场景' : '该研究版本'}。</p>
                )}
                {story &&
                  references.map((i) => (
                    <small key={i.id}>
                      {short(i)} · {i.title} · {i.public ? '公开' : '未公开'}
                    </small>
                  ))}
                {!story && !published && references.some((i) => i.public) && (
                  <p className="adm-alert">
                    以下场景将同步转为私有
                    <br />
                    {references
                      .filter((i) => i.public)
                      .map((i) => i.title)
                      .join('、')}
                  </p>
                )}
              </>
            )}
            {!visibility && <p>分配后，资料从这里移入用户的个人研究空间。请核对接收账号。</p>}
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="button" disabled={busy} onClick={close}>
            取消
          </button>
          <button className="adm-primary" disabled={busy || !changed || (!owner && !account)}>
            {busy ? '保存中…' : transfer ? '确认分配' : '保存变更'}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
