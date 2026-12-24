import { useState, useEffect } from 'react';
import { ArrowRight, Moon, Sun } from 'lucide-react';
import { useWorkbenchAppearance } from '../../../layouts/WorkbenchTheme';
import { Library, type Binding } from '../Library';
import { api, areas, runUrl, type Tool } from './data';
import { Setup } from './Setup';
import './region.css';
type Run = { id: string; title: string; mode: 'compute' | 'join' | 'region'; created_at: string };
const tasks = { compute: '提取城市形态指标', join: '挂接已有指标表', region: '按区域统计点位' };
function Figure() {
  const [chosen, pick] = useState(5);
  const a = areas[chosen];
  return (
    <div className="rg-figure">
      <svg role="img" aria-label="示例区域与医疗机构分布" viewBox="0 0 510 320">
        <defs>
          <pattern
            id="lattice"
            width="22"
            height="22"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(-13)"
          >
            <path d="M0 22V0H22" stroke="#427889" strokeWidth="0.65" fill="none" />
          </pattern>
        </defs>
        <rect width="510" height="320" fill="url(#lattice)" />
        <g transform="translate(27 19) skewX(5)">
          {areas.map(({ code, poly, points }, i) => (
            <g key={code} onMouseEnter={() => pick(i)} onClick={() => pick(i)} style={{ cursor: 'pointer' }}>
              <polygon
                points={poly.map((p) => p.join(',')).join(' ')}
                fill={i === chosen ? '#08a89f' : '#12607c'}
                fillOpacity={i === chosen ? 0.97 : 0.25 + points.length / 16}
                stroke="#7ccad1"
                strokeWidth="1.2"
              />
              {points.map(([x, y], j) => (
                <circle
                  key={j}
                  cx={x}
                  cy={y}
                  r={i === chosen ? 3.9 : 2.9}
                  fill={i === chosen ? '#fff9cd' : '#87e4dc'}
                  stroke="#0f445a"
                  strokeWidth="1"
                />
              ))}
            </g>
          ))}
          <polygon
            points={a.poly.map((p) => p.join(',')).join(' ')}
            fill="none"
            stroke="#aaf6e8"
            strokeWidth="2.2"
            pointerEvents="none"
          />
        </g>
      </svg>
      <div className="rg-caption">
        <b>{a.name}</b>
        <span>{a.points.length} 家机构</span>
        <span>每万人 {((a.points.length / a.population) * 10000).toFixed(2)} 家</span>
      </div>
      <small>模拟数据</small>
    </div>
  );
}
export function Start() {
  const { dark, changeMode } = useWorkbenchAppearance();
  const [library, open] = useState<'join' | 'compute'>();
  const [setup, start] = useState<'blank' | 'demo' | Tool | undefined>(() =>
    new URLSearchParams(location.search).has('new') ? 'blank' : undefined,
  );
  const [runs, setRuns] = useState<Run[]>([]),
    [tools, save] = useState<Tool[]>([]),
    [error, fail] = useState('');
  useEffect(() => {
    Promise.all([api<Run[]>(), api<Tool[]>('/tools')])
      .then(([data, list]) => {
        setRuns(data);
        save(list);
      })
      .catch((e) => fail(e.message));
  }, []);
  const last = runs[0];
  return (
    <div className={'research rg-start' + (dark ? ' dark' : '')}>
      <header className="rs-header">
        <div className="rs-brand">
          <svg viewBox="0 0 32 32">
            <path fill="#06989c" d="M2 10 16 2l14 8-14 8z" />
            <path fill="#267fbd" d="m2 14 14 8 14-8v5l-14 8-14-8z" />
          </svg>
          GeoCSV
        </div>
        <nav>
          <button className="active">开始</button>
          <button onClick={() => (last ? location.assign(runUrl(last.id)) : start('blank'))}>
            场景工作台
          </button>
          <button onClick={() => location.assign((last ? runUrl(last.id) : '?studio&example') + '&findings')}>
            场景应用
          </button>
        </nav>
        <div className="rs-head-end">
          <a href="?legacy">经典工作台 ↗</a>
          <button title="切换深浅主题" onClick={() => changeMode(dark ? 'light' : 'dark')}>
            {dark ? <Sun /> : <Moon />}
          </button>
        </div>
      </header>
      <main className="rg-home">
        <h1>从哪里开始？</h1>
        <div className="rg-intro">
          <section>
            <div className="rg-eyebrow">区域统计</div>
            <h2>把点位按区域汇总</h2>
            <p>
              上传边界和点位，比较各区的设施或事件数量。
              <br />
              加上人口表，还能查看每万人的设施数。
            </p>
            <div className="rg-actions">
              <button className="rg-action" onClick={() => start('blank')}>
                用自己的数据 <ArrowRight size={16} />
              </button>
              <button className="rg-alt" onClick={() => start('demo')}>
                试用医疗示例
              </button>
            </div>
          </section>
          <Figure />
        </div>
        <div className="rg-others">
          <button onClick={() => open('join')}>
            <b>
              已有指标表 <ArrowRight />
            </b>
            <span>按编码连接 CSV 和边界，做交叉透视</span>
          </button>
          <button onClick={() => open('compute')}>
            <b>
              从原始数据算指标 <ArrowRight />
            </b>
            <span>用土地覆被和道路提取城市形态指标</span>
          </button>
          <a href="?studio&example">
            <b>
              打开潍坊案例 <ArrowRight />
            </b>
            <span>对比 122 个街镇的建成空间变化</span>
          </a>
        </div>
        <div className="rg-history">
          <section>
            <h3>继续研究</h3>
            {error && <p role="alert">{error}</p>}
            {runs.slice(0, 8).map((r) => (
              <a key={r.id} href={runUrl(r.id)}>
                <b>{r.title}</b>
                <span>{tasks[r.mode]}</span>
                <time>
                  {new Date(r.created_at).toLocaleString('zh-CN', {
                    month: 'numeric',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </time>
              </a>
            ))}
            {!last && !error && <p>完成首次分析后，可在这里重新打开。</p>}
          </section>
          <section>
            <h3>我的工具</h3>
            {tools.map((t) => (
              <button key={t.id} onClick={() => start(t)}>
                <b>
                  {t.name} · v{t.version}
                </b>
                <span>{t.definition.mode === 'rate' ? '边界 + 点位 + 人口' : '边界 + 点位'}</span>
                <ArrowRight size={15} />
              </button>
            ))}
            {!tools.length && <p>在区域统计结果中选择「存为工具」，下次换一组数据直接复用。</p>}
          </section>
        </div>
      </main>
      {library && (
        <Library
          initial={{ mode: library, generic: library === 'join' } as Binding}
          close={() => open(undefined)}
        />
      )}
      {setup && (
        <Setup
          demo={setup === 'demo'}
          tool={typeof setup === 'object' ? setup : undefined}
          close={() => start(undefined)}
        />
      )}
    </div>
  );
}
