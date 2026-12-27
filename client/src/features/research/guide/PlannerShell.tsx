import { useState, type ReactNode } from 'react';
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
  Trash2,
} from 'lucide-react';
import { useWorkbenchAppearance } from '../../../layouts/WorkbenchTheme';
import type { Chat, Template } from './guideData';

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
  chats,
  active,
  templates,
  open,
  pick,
  remove,
  input,
  setInput,
  ask,
  pending,
  busy,
  error,
  runId,
}: {
  children: ReactNode;
  chats: Chat[];
  active: Chat;
  templates: Template[];
  open: (c?: Chat) => void;
  pick: (t: Template) => void;
  remove: (id: string) => void;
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
        <span>{busy || (runId ? '可使用当前研究边界' : 'Enter 发送 · Shift + Enter 换行')}</span>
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
              {!chats.length && <small>本标签页的对话会保留在这里</small>}
              {chats.map((c) => (
                <div key={c.id} className={c.id === active.id ? 'selected' : ''}>
                  <button
                    disabled={!!busy}
                    title={c.turns[0].question}
                    onClick={() => {
                      if (active.id !== c.id) open(c);
                      hide();
                    }}
                  >
                    <MessageSquare />
                    <span>{c.turns[0].question}</span>
                  </button>
                  <button disabled={!!busy} aria-label="删除对话" onClick={() => remove(c.id)}>
                    <Trash2 />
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
          <div />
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
                      正在分析研究对象与数据需求…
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
