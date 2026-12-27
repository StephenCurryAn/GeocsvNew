import { useState, useEffect } from 'react';
import { Modal } from './Setup';
import { api, roles, steps, runUrl, parseFile, type Tool } from './data';
import { Library, type Binding } from '../Library';

import { selectedPlan, hints } from '../measureInputs';
import { Picker, SpatialNotes } from '../MeasureGuide';
import { PracticeButton } from '../MeasurePractice';
export function Measure({
  close,
  tool,
  prior,
  from,
  initial = {},
  onDone,
  allowMorphology = false,
}: {
  close: () => void;
  tool?: Tool;
  prior?: Binding;
  from?: string;
  initial?: Record<string, File>;
  onDone?: (id: string) => void;
  allowMorphology?: boolean;
}) {
  const [handoff, setHandoff] = useState<File[]>();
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
  const [code, setCode] = useState(prior?.code ?? ''),
    [name, setName] = useState(prior?.name ?? '');
  const [title, rename] = useState(tool?.name ?? (prior ? prior.title + ' · 重算' : ''));
  const [category, setCategory] = useState(String(plan?.parameters.category ?? '')),
    [ignore, exclude] = useState(plan?.parameters.ignore?.join(',') ?? '');
  const [error, fail] = useState(''),
    [busy, wait] = useState(false);
  const [reading, setReading] = useState(!!initial.areas);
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
      })
      .finally(() => {
        if (alive) setReading(false);
      });
    return () => {
      alive = false;
    };
  }, [initial.areas]);
  const { inputs: required } = selectedPlan(chosen);
  const grids = required.some((k) => k.endsWith('Grid'));
  const missing = required.filter((k) => !files[k] && !prior?.names?.[k]);
  const excluded = ignore.trim()
    ? ignore
        .trim()
        .split(/[，,\s]+/)
        .map(Number)
    : [];
  const warning = !chosen.length
    ? '至少选择一项指标'
    : missing.length
      ? '还需要' + missing.map((k) => roles[k]).join('、')
      : !code.trim() || (columns.length && !columns.includes(code))
        ? '请选择边界的唯一编码字段'
        : name.trim() && columns.length && !columns.includes(name)
          ? '名称字段不存在，可清空并使用编码显示'
          : grids &&
              (!category.trim() ||
                !Number.isInteger(Number(category)) ||
                !excluded.every(Number.isInteger) ||
                excluded.includes(Number(category)))
            ? '类别值和排除值应为整数，目标类别不能被排除'
            : '';
  const [restore, setRestore] = useState<() => void>();

  async function fileFor(role: string, file?: File) {
    if (!file) return;
    setReading(true);
    try {
      if (file.size > 180 * 1024 ** 2) throw Error('单份文件不能超过 180 MB。');
      if (role.endsWith('Grid') ? !/\.tiff?$/i.test(file.name) : !/\.geojson$|\.json$/i.test(file.name))
        throw Error('请按提示为' + roles[role] + '选择正确的文件格式。');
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
    } finally {
      setReading(false);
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
      if (!restore)
        setRestore(() => () => {
          choose(chosen);
          setCategory(category);
          exclude(ignore);
          setCode(code);
          setName(name);
          setColumns(columns);
          bind(files);
          rename(title);
          fail('');
          setRestore(undefined);
        });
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
    if (busy || warning || reading) return;
    try {
      fail('');
      wait(true);
      const data = new FormData();
      for (const k of required) {
        if (files[k]) data.append(k, files[k]);
        else if (!prior?.names?.[k]) throw Error('请绑定' + roles[k]);
      }
      if (grids && !category.trim()) throw Error('请输入目标类别编码');
      const options = {
        steps: chosen,
        code,
        name,
        title: title.trim() || chosen.map((k) => steps[k]).join(' · '),
        category: grids ? Number(category) : 7,
        ignore: grids ? excluded : [],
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
    <>
      <Modal
        title={tool ? tool.name + ' · v' + tool.version : '空间测度 · 自选指标'}
        close={() => {
          if (!busy) close();
        }}
      >
        <main className="mg-form">
          <div className="mg-brief">
            <div>
              <strong>想回答什么问题？</strong>
              <p>选一项或多项，只准备对应文件。例如，算道路密度只需边界和道路。</p>
            </div>
            <PracticeButton mode="spatial" />
          </div>
          {allowMorphology && (
            <div className="mg-switch">
              <span>要一次看建成空间和路网的六项指标？需边界、道路和三期土地覆被。</span>
              <button
                type="button"
                disabled={busy || reading}
                onClick={() =>
                  setHandoff(
                    ['areas', 'lines', 'firstGrid', 'lastGrid'].flatMap((k) =>
                      required.includes(k) && files[k] ? [files[k]] : [],
                    ),
                  )
                }
              >
                改用形态测度 →
              </button>
            </div>
          )}
          <div className="mg-columns">
            <div>
              <h3>01 选择指标</h3>
              {tool && <p>已按保存的工具锁定计算步骤。</p>}
              <Picker
                chosen={chosen}
                choose={(ids) => {
                  choose(ids);
                  fail('');
                }}
                disabled={busy || !!tool || reading}
              />
            </div>
            <div>
              <h3>
                02 准备数据{' '}
                {required.length > 0 && (
                  <small>
                    {required.length - missing.length} / {required.length} 已选
                  </small>
                )}
              </h3>
              {allowMorphology && (
                <div className="mg-sample">
                  <button type="button" onClick={restore || demo} disabled={busy || reading}>
                    {restore ? '恢复载入前的配置' : '载入潍坊四街道样本'}
                  </button>
                  <p>
                    {restore
                      ? '已载入四街道样本，可核对或更换文件。'
                      : '这是潍坊案例节选。要免保存练习，请用上方模拟数据。'}
                  </p>
                </div>
              )}
              {!required.length && <p>选中指标后，这里会列出需要的文件。</p>}
              {required.map((k) => (
                <div className="mg-file" key={k}>
                  <label className="ms-input">
                    <b>{roles[k]}</b>
                    <span>
                      {files[k]?.name ||
                        prior?.names?.[k] ||
                        (k.endsWith('Grid') ? '选择 GeoTIFF' : '选择 GeoJSON')}
                    </span>
                    <input
                      type="file"
                      aria-label={roles[k]}
                      disabled={busy || reading}
                      accept={k.endsWith('Grid') ? '.tif,.tiff' : '.geojson,.json'}
                      onChange={(e) => {
                        void fileFor(k, e.target.files?.[0]);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  <small>
                    {hints[k]}
                    {!files[k] && prior?.names?.[k] && ' 沿用原版本文件。'}
                  </small>
                </div>
              ))}
              <SpatialNotes />
              <h3>03 核对字段</h3>
              <div className="rg-pair">
                {(['区编码', '区名'] as const).map((label, i) => {
                  const value = i ? name : code,
                    set = i ? setName : setCode;
                  return (
                    <label key={label}>
                      {label}
                      {columns.length ? (
                        <select value={value} onChange={(e) => set(e.target.value)}>
                          <option value="">{i ? '按编码显示' : '请选择'}</option>
                          {columns.map((k) => (
                            <option key={k}>{k}</option>
                          ))}
                        </select>
                      ) : (
                        <input
                          placeholder={i ? '可选' : '选择边界后识别'}
                          value={value}
                          onChange={(e) => set(e.target.value)}
                        />
                      )}
                    </label>
                  );
                })}
              </div>
              {grids && (
                <>
                  <div className="rg-pair">
                    <label>
                      类别值
                      <input
                        type="number"
                        placeholder="查图例填写"
                        value={category}
                        onChange={(e) => setCategory(e.target.value)}
                      />
                    </label>
                    <label>
                      排除值
                      <input placeholder="如 0,10" value={ignore} onChange={(e) => exclude(e.target.value)} />
                    </label>
                  </div>
                  <p>请输入要统计的分类编码，多个排除值用逗号分隔。请核对原始图例，7 并非通用的建成类别。</p>
                </>
              )}
              <label className="rg-field">
                研究名称
                <input
                  maxLength={80}
                  placeholder="可选，默认使用指标名"
                  value={title}
                  onChange={(e) => rename(e.target.value)}
                />
              </label>
              <p>正式计算会保存输入，创建独立的私有研究。旧版本保留。</p>
            </div>
          </div>
        </main>
        <footer>
          <span role={error ? 'alert' : 'status'}>
            {error || (reading ? '读取字段中…' : warning || '输入已选齐，计算时会校验内容')}
          </span>
          <button disabled={busy} onClick={close}>
            取消
          </button>
          <button className="rg-action" disabled={!!warning || busy || reading} onClick={run}>
            {busy ? '正在计算…' : '计算并查看地图'}
          </button>
        </footer>
      </Modal>
      {handoff && (
        <Library initial={{ mode: 'compute' }} initialFiles={handoff} close={() => setHandoff(undefined)} />
      )}
    </>
  );
}
