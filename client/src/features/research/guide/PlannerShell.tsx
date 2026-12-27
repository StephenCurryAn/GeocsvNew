import { AccountButton } from '../Account';
import { useEffect, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  History,
  MessageSquare,
  Moon,
  PanelLeft,
  SquarePen,
  Sun,
  Ellipsis,
  Clock3,
} from 'lucide-react';
import { useWorkbenchAppearance } from '../../../layouts/WorkbenchTheme';
import { ChatSettings } from './ChatSettings';
import type { Summary, Settings } from './useChats';
import { useMember } from '../identity';
import type { Chat, Template, AgentMode, AgentInfo } from './guideData';

const examples = [
  ['城市发展', '我想知道南京市的征地和建成区的关系'],
  ['公共服务', '杭州各街道教育设施与人口分布是否匹配？'],
  ['内置案例', '芝加哥街道与巷道坑洞热点是否一致？'],
  ['内置案例', '潍坊形态与征地分布有何关系？'],
];
function Compass() {
  return (
    <svg className="gp-compass" viewBox="0 0 120 120" aria-hidden>
      <g stroke="currentColor" fill="none" strokeWidth=".75">
        <circle cx="60" cy="60" r="41" />
        <circle cx="60" cy="60" r="34" />
        <circle cx="60" cy="60" r="24" strokeDasharray="1 3" />
        {Array.from({ length: 60 }, (_, i) => (
          <path key={i} transform={'rotate(' + i * 6 + ' 60 60)'} d={i % 5 ? 'M60 19v2' : 'M60 19v6'} />
        ))}
        <path d="M60 8v104M8 60h104M32 32l56 56M32 88l56-56" opacity=".55" />
        <path d="M60 10 68 52 110 60 68 68 60 110 52 68 10 60 52 52Z" fill="var(--panel)" />
      </g>
      <path fill="currentColor" d="M60 10V60L52 52ZM110 60H60L68 52ZM60 110V60L68 68ZM10 60H60L52 68Z" />
      <path fill="var(--rubric)" d="M60 10 68 52 60 60Z" />
    </svg>
  );
}
export function PlannerShell({
  children,
  agent,
  mode,
  choose,
  importLegacy,
  importing,
  chats,
  active,
  templates,
  open,
  pick,
  manage,
  saving,
  input,
  setInput,
  ask,
  pending,
  busy,
  error,
  runId,
}: {
  children: ReactNode;
  agent?: AgentInfo;
  mode: AgentMode;
  choose: (v: AgentMode) => void;
  importLegacy?: () => void;
  importing: boolean;
  chats: Summary[];
  active: Chat;
  templates: Template[];
  open: (id?: string) => void;
  pick: (t: Template) => void;
  manage: (item: Summary, s: Settings | null) => void;
  saving: boolean;
  input: string;
  setInput: (v: string) => void;
  ask: (q: string) => void;
  pending: string;
  busy: string;
  error: string;
  runId?: string;
}) {
  const { dark, changeMode } = useWorkbenchAppearance();
  const [show, toggle] = useState(() => window.innerWidth >= 960);
  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 960px)');
    const resize = () => toggle(desktop.matches);
    desktop.addEventListener('change', resize);
    return () => desktop.removeEventListener('change', resize);
  }, []);
  const member = useMember();
  const [settings, edit] = useState<Summary>();
  const current = chats.find((c) => c.id === active.id);
  const started = active.turns.length > 0 || !!pending;
  const hide = () => {
    if (window.innerWidth < 960) toggle(false);
  };
  const composer = (
    <form
      className="gp-compose"
      onSubmit={(e) => {
        e.preventDefault();
        ask(input);
      }}
    >
      <textarea
        id="guide-question"
        aria-label={started ? '补充研究问题' : '研究问题'}
        autoFocus
        value={input}
        maxLength={500}
        placeholder={started ? '补充年份、尺度，或告诉我你想修改的地方…' : '描述你想研究的现象、地区或数据…'}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            ask(input);
          }
        }}
      />
      <div>
        <select
          aria-label="规划模型"
          value={mode}
          disabled={!!busy}
          onChange={(e) => choose(e.target.value as AgentMode)}
          title={
            mode === 'local'
              ? '只在本机解析问题'
              : '云端接收本次问题、当前方案口径、数据角色选择状态和本对话的首轮与最近四轮云端问答摘要。不会发送所绑定的文件。'
          }
        >
          <option value="auto">{agent?.provider ? '自动 · ' + agent.provider : '自动'}</option>
          <option value="model" disabled={!agent?.configured}>
            {agent?.configured ? agent.provider + ' · ' + agent.model : '云端未配置'}
          </option>
          <option value="local">仅本地</option>
        </select>
        <span className="gp-keyhelp">
          {busy || (runId ? '可使用当前研究边界' : 'Enter 发送 · Shift + Enter 换行')}
        </span>
        <button
          type="submit"
          aria-label={started ? '发送补充' : '生成方案'}
          disabled={!input.trim() || !!busy}
        >
          <ArrowUp />
        </button>
      </div>
    </form>
  );
  return (
    <div className={'research gp' + (dark ? ' dark' : '') + (show ? ' gp-open' : '')}>
      {settings && (
        <ChatSettings item={settings} close={() => edit(undefined)} save={(s) => manage(settings, s)} />
      )}
      {show && (
        <>
          <button className="gp-shade" aria-label="关闭侧栏" onClick={() => toggle(false)} />
          <aside>
            <div className="gp-brand">
              <a href="?studio">
                <Compass />
                GeoCSV
              </a>
              <button aria-label="收起侧栏" onClick={() => toggle(false)}>
                <PanelLeft />
              </button>
            </div>
            <button
              className="gp-new"
              disabled={!!busy}
              onClick={() => {
                open();
                hide();
              }}
            >
              <SquarePen />
              新建对话
            </button>
            <div className="gp-list">
              <h4>
                <History />
                最近对话
              </h4>
              <small>{member.name ? '新对话默认长期保存' : '游客对话保留 7 天 · 注册可长期保存'}</small>
              {importLegacy && (
                <div>
                  <button disabled={importing || !!busy} onClick={importLegacy}>
                    {importing ? '正在导入…' : '导入本页旧对话到' + (member.name || '游客空间')}
                  </button>
                </div>
              )}
              {chats.map((c) => (
                <div key={c.id} className={c.id === active.id ? 'selected' : ''}>
                  <button
                    disabled={!!busy}
                    title={c.title}
                    onClick={() => {
                      if (active.id !== c.id || error) open(c.id);
                      hide();
                    }}
                  >
                    {c.expires ? <Clock3 aria-label="短期对话" /> : <MessageSquare aria-label="长期对话" />}
                    <span>{c.title}</span>
                  </button>
                  <button
                    disabled={!!busy || saving}
                    aria-label="管理对话"
                    title="重命名、保存期限或删除"
                    onClick={() => edit(c)}
                  >
                    <Ellipsis />
                  </button>
                </div>
              ))}
              <h4>
                <BookOpen />
                研究模板
              </h4>
              {!templates.length && <small>保存方案后，可在其他城市复用</small>}
              {templates.map((t) => (
                <div key={t.id}>
                  <button
                    disabled={!!busy}
                    onClick={() => {
                      pick(t);
                      hide();
                    }}
                  >
                    <span>{t.name}</span>
                  </button>
                </div>
              ))}
            </div>
            <a href="?studio">
              <ArrowLeft />
              返回首页
            </a>
          </aside>
        </>
      )}
      <div className="gp-main">
        <header>
          {!show && (
            <button aria-label="展开侧栏" onClick={() => toggle(true)}>
              <PanelLeft />
            </button>
          )}
          <strong>研究规划</strong>
          {started && !pending && current && (
            <button
              className="gp-retention"
              title="更改保存期限"
              disabled={saving || !!busy}
              onClick={() => edit(current)}
            >
              {current.expires ? '短期 · 7 天' : '长期保存'}
            </button>
          )}
          <div />
          <AccountButton />
          {runId && <a href={'?studio&run=' + encodeURIComponent(runId)}>返回工作台</a>}
          <button onClick={() => changeMode(dark ? 'light' : 'dark')} title="切换深浅主题">
            {dark ? <Sun /> : <Moon />}
          </button>
        </header>
        {!started ? (
          <main className="gp-start">
            <div>
              <Compass />
              <h1>你想研究什么？</h1>
              <p>从一个空间问题开始，一起确定研究路径、数据和分析方法。</p>
              {composer}
              {error && <p role="alert">{error}</p>}
              <div className="gp-examples">
                {examples.map(([tag, x]) => (
                  <button key={x} disabled={!!busy} onClick={() => ask(x)}>
                    <small>{tag}</small>
                    <span>{x}</span>
                    <ArrowUpRight />
                  </button>
                ))}
              </div>
            </div>
          </main>
        ) : (
          <>
            <main className="gp-scroll">
              <article className="guide-content">
                {active.turns.map(({ question, plan }, idx) => (
                  <div key={idx} className="gp-turn">
                    <div className="gp-user">{question}</div>
                    {idx < active.turns.length - 1 || pending ? (
                      <details>
                        <summary>{plan.title}</summary>
                        <p>{plan.design?.answer || plan.design?.goal}</p>
                        <p>{plan.steps.map((s) => s.label).join(' → ')}</p>
                      </details>
                    ) : (
                      children
                    )}
                  </div>
                ))}
                {pending && (
                  <div className="gp-turn">
                    <div className="gp-user">{pending}</div>
                    <div role="status" className="gp-thinking">
                      <Compass />
                      {agent?.provider && mode !== 'local'
                        ? agent.provider + ' 正在规划研究路径…'
                        : '正在分析研究对象与数据需求…'}
                    </div>
                  </div>
                )}
              </article>
            </main>
            <footer>
              {error && <p role="alert">{error}</p>}
              {composer}
            </footer>
          </>
        )}
      </div>
    </div>
  );
}
