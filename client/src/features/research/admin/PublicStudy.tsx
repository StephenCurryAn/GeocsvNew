import { useState, useMemo } from 'react';
import type { Map as GLMap } from 'maplibre-gl';
import { ArrowLeft, Globe2, Moon, Sun } from 'lucide-react';
import { useWorkbenchAppearance } from '../../../layouts/WorkbenchTheme';
import { type Pack, type Metric, defaultView, metrics, scale, fieldInfo, signed } from '../pivot';
import { StudioMap } from '../StudioMap';
import type { Run } from '../studyData';
import { Brand } from '../Brand';
import './admin.css';

export default function PublicStudy({ run, pack }: { run: Run; pack: Pack }) {
  const { dark, changeMode } = useWorkbenchAppearance();
  const [maps] = useState(() => new Set<GLMap>());
  const schema = run.binding?.fields ?? [];
  const options = [
    ...new Set([
      ...(run.binding?.generic ? [] : metrics),
      ...schema.filter((f) => f.type === 'number').map((f) => f.key),
    ]),
  ] as Metric[];
  const [metric, choose] = useState<Metric>(options[0]),
    [focus, pick] = useState(pack.rows[0]);
  const [query, search] = useState('');
  const [selection] = useState(() => new Set<string>());
  const view = useMemo(
    () => ({ ...defaultView, color: metric, solid: false, provider: 'local' as const }),
    [metric],
  );
  const legend = useMemo(() => scale(pack.rows, view), [pack, view]);
  const label = fieldInfo(metric, schema);
  return (
    <div className={'research adm' + (dark ? ' dark' : '')}>
      <header className="rs-header">
        <a href="?studio">
          <Brand />
        </a>
        <span className="adm-head">
          <Globe2 />
          公共案例 · 只读
        </span>
        <div className="rs-head-end">
          <a href="?studio">
            <ArrowLeft />
            返回首页
          </a>
          <button title="切换深浅主题" onClick={() => changeMode(dark ? 'light' : 'dark')}>
            {dark ? <Sun /> : <Moon />}
          </button>
        </div>
      </header>
      <main className="pub-body">
        <aside>
          <h1>{run.binding?.title}</h1>
          <p>
            {pack.rows.length} 个单元 · 版本 {run.runId?.slice(0, 8)}
          </p>
          {options.length ? (
            <select aria-label="显示指标" value={metric} onChange={(e) => choose(e.target.value as Metric)}>
              {options.map((k) => (
                <option key={k} value={k}>
                  {fieldInfo(k, schema).filter(Boolean).join(' · ')}
                </option>
              ))}
            </select>
          ) : (
            <p>没有可公开的数值指标</p>
          )}
          {metric && (
            <div className="pub-legend">
              低
              <span>
                {legend.colors.map((color, i) => (
                  <i key={i} style={{ background: color }} />
                ))}
              </span>
              高
            </div>
          )}
          <input
            type="search"
            placeholder="查找单元名称或编号"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          <div>
            {pack.rows
              .filter((u) => [u.name, u.code].join(' ').includes(query.trim()))
              .map((u) => (
                <button key={u.code} aria-current={focus === u ? 'true' : undefined} onClick={() => pick(u)}>
                  {u.name || u.code}
                  <strong>{Number.isFinite(u[metric]) ? signed(u[metric], metric, schema) : '—'}</strong>
                </button>
              ))}
          </div>
        </aside>
        {focus && metric && (
          <StudioMap
            pack={pack}
            focus={focus}
            schema={schema}
            dark={dark}
            maps={maps}
            view={view}
            label={[
              focus.name,
              label[0],
              Number.isFinite(focus[metric]) ? signed(focus[metric], metric, schema) : '—',
            ].join(' · ')}
            selected={selection}
            onPick={pick}
            onBrush={() => {}}
          />
        )}
      </main>
    </div>
  );
}
