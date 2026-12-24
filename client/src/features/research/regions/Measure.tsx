import { useState, useEffect } from 'react';
import { Modal } from './Setup';
import { api, runUrl, parseFile, type Tool } from './data';
import type { Binding } from '../Library';

import { roles, steps } from './data';
export function Measure({
  close,
  tool,
  prior,
  from,
  initial = {},
  onDone,
  legacy,
}: {
  close: () => void;
  tool?: Tool;
  prior?: Binding;
  from?: string;
  initial?: Record<string, File>;
  onDone?: (id: string) => void;
  legacy?: () => void;
}) {
  const plan = tool?.definition ?? prior?.plan;
  const [chosen, choose] = useState<string[]>(
    () =>
      plan?.steps.map((s) => s.id) ??
      (initial.firstGrid
        ? [
            initial.lastGrid ? 'change' : 'first',
            ...(initial.lines ? ['density'] : []),
            ...(initial.targets ? ['nearest'] : []),
          ]
        : ['density', ...(initial.targets ? ['nearest'] : [])]),
  );
  const [files, bind] = useState(initial);
  const [columns, setColumns] = useState<string[]>([]);
  const [code, setCode] = useState(prior?.code ?? 'code'),
    [name, setName] = useState(prior?.name ?? 'name');
  const [title, rename] = useState(tool?.name ?? (prior ? prior.title + ' · 重算' : ''));
  const [category, setCategory] = useState(String(plan?.parameters.category ?? 7)),
    [ignore, exclude] = useState(plan?.parameters.ignore?.join(',') ?? '');
  const [error, fail] = useState(''),
    [busy, wait] = useState(false);
  useEffect(() => {
    if (!initial.areas) return;
    let alive = true;
    parseFile(initial.areas, 'boundaries')
      .then((u) => {
        if (!alive) return;
        setColumns(u.columns);
        setCode(u.columns.find((k) => /^(code|id|编码|community_id)$/i.test(k)) || u.columns[0] || '');
        setName(u.columns.find((k) => /^(name|名称|community)$/i.test(k)) || '');
      })
      .catch((e) => {
        if (alive) fail(e.message);
      });
    return () => {
      alive = false;
    };
  }, [initial.areas]);
  const has = (key: string) => chosen.includes(key);
  const line = has('density') || has('length') || has('clip'),
    first = has('first') || has('change'),
    last = has('last') || has('change');
  const required = [
    'areas',
    ...(line ? ['lines'] : []),
    ...(has('nearest') ? ['targets'] : []),
    ...(first ? ['firstGrid'] : []),
    ...(last ? ['lastGrid'] : []),
  ];
  async function fileFor(role: string, file?: File) {
    if (!file) return;
    try {
      if (role === 'areas') {
        const u = await parseFile(file, 'boundaries');
        setColumns(u.columns);
        setCode(u.columns.find((k) => /^(code|id|编码|community_id)$/i.test(k)) || u.columns[0] || '');
        setName(u.columns.find((k) => /^(name|名称|community)$/i.test(k)) || '');
      }
      bind((p) => ({ ...p, [role]: file }));
      fail('');
    } catch (e) {
      fail((e as Error).message);
    }
  }
  async function demo() {
    wait(true);
    try {
      const docs = await Promise.all(
        ['areas.geojson', 'roads.geojson', '2018.tif', '2023.tif'].map(async (filename) => {
          const response = await fetch('/research/wf/' + filename);
          if (!response.ok || response.headers.get('content-type')?.includes('text/html'))
            throw Error('请先运行 scripts/sample_weifang.py 生成潍坊测度样本');
          return new File([await response.blob()], filename);
        }),
      );
      choose(['density', 'change']);
      setCategory('7');
      exclude('0,10');
      setCode('code');
      setName('name');
      setColumns(['code', 'name']);
      bind({ areas: docs[0], lines: docs[1], firstGrid: docs[2], lastGrid: docs[3] });
      rename('潍坊 · 四街道建成占比与道路密度');
      fail('');
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  async function run() {
    try {
      fail('');
      wait(true);
      const data = new FormData();
      for (const k of required) {
        if (files[k]) data.append(k, files[k]);
        else if (!prior?.names?.[k]) throw Error('请绑定' + roles[k]);
      }
      if ((first || last) && !category.trim()) throw Error('请输入目标类别编码');
      const options = {
        steps: chosen,
        code,
        name,
        title: title.trim() || chosen.map((k) => steps[k]).join(' · '),
        category: Number(category),
        ignore: ignore.trim()
          ? ignore
              .trim()
              .split(/[，,\s]+/)
              .map(Number)
          : [],
        from,
        toolId: tool?.id,
      };
      data.append('config', JSON.stringify(options));
      const res = await api<{ runId: string }>('/measure', data);
      if (onDone) onDone(res.runId);
      else location.assign(runUrl(res.runId));
    } catch (e) {
      fail((e as Error).message);
      wait(false);
    }
  }
  return (
    <Modal title={tool ? tool.name + ' · v' + tool.version : '空间测度'} close={close}>
      <main className="ms-form">
        {legacy && (
          <div className="ms-shortcuts">
            <button disabled={busy} onClick={demo}>
              载入潍坊四街道样本
            </button>
            <button onClick={legacy}>三期城市形态六指标 →</button>
          </div>
        )}
        <label>
          研究名称
          <input placeholder="可选，默认使用指标名" value={title} onChange={(e) => rename(e.target.value)} />
        </label>
        <section>
          {Object.entries(steps).map(([k, v]) => (
            <label className="rg-check" key={k}>
              <input
                type="checkbox"
                disabled={!!tool}
                checked={has(k)}
                onChange={() => choose(has(k) ? chosen.filter((id) => id !== k) : [...chosen, k])}
              />
              {v}
            </label>
          ))}
        </section>
        <p>自动加入依赖步骤。矢量使用 WGS84 GeoJSON，栅格使用投影一致的单波段 GeoTIFF。</p>
        {required.map((k) => (
          <label className="ms-input" key={k}>
            {roles[k]}
            <span>
              {files[k]?.name ||
                prior?.names?.[k] ||
                (k.endsWith('Grid') ? '选择 GeoTIFF' : k === 'targets' ? '选择点、线或面' : '选择 GeoJSON')}
            </span>
            <input
              type="file"
              aria-label={roles[k]}
              accept={k.endsWith('Grid') ? '.tif,.tiff' : '.geojson,.json'}
              onChange={(e) => fileFor(k, e.target.files?.[0])}
            />
          </label>
        ))}
        <datalist id="fields16">
          {columns.map((k) => (
            <option key={k}>{k}</option>
          ))}
        </datalist>
        <div className="rg-pair">
          <label>
            区编码
            <input list="fields16" value={code} onChange={(e) => setCode(e.target.value)} />
          </label>
          <label>
            区名
            <input list="fields16" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
        </div>
        {(first || last) && (
          <div className="rg-pair">
            <label>
              类别值
              <input type="number" value={category} onChange={(e) => setCategory(e.target.value)} />
            </label>
            <label>
              排除值
              <input placeholder="如 0,10" value={ignore} onChange={(e) => exclude(e.target.value)} />
            </label>
          </div>
        )}
        {has('nearest') && <p>距离从每个区域的内部代表点量到最近的目标要素。</p>}
        {error && <p role="alert">{error}</p>}
      </main>
      <footer>
        <button onClick={close}>取消</button>
        <button className="rg-action" disabled={!chosen.length || busy} onClick={run}>
          {busy ? '正在计算…' : '计算并查看地图'}
        </button>
      </footer>
    </Modal>
  );
}
