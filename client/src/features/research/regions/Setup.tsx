import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PracticeButton } from '../MeasurePractice';
import { X, Upload as UploadIcon } from 'lucide-react';
import { api, runUrl, parseFile, type RegionalConfig, type Tool, type Upload } from './data';
export function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      className="rg-modal"
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header>
        <h2>{title}</h2>
        <button title="关闭" onClick={close}>
          <X />
        </button>
      </header>
      {children}
    </dialog>
  );
}
const roles = { boundaries: '区域边界', points: '点位数据', population: '人口表' };
type Role = keyof typeof roles;
type Files = Partial<Record<Role, Upload>>;
function find(u: Upload | undefined, names: string[]) {
  return names.map((n) => u?.columns.find((k) => k.toLowerCase() === n)).find(Boolean) || '';
}
function inputs(u: Files, tool?: Tool): RegionalConfig {
  const code = ['community_id', 'code', '区域编码', '街道编码', '编码', 'adcode', 'id', 'parcel_id'];
  return {
    title: tool?.name || '区域点位统计',
    boundary: {
      code: find(u.boundaries, code),
      name: find(u.boundaries, ['community', 'name', '名称', '区域名称', '街道名称']),
    },
    point: {
      id:
        tool && !tool.definition.parameters.deduplicate
          ? ''
          : find(u.points, ['id', '编号', 'point_id', '机构编码', '机构编号', '设施编号', 'code']),
      category: find(u.points, ['category', 'type', '类型', '类别', 'kind']),
      x: find(u.points, ['x', '经度', 'lng', 'lon', 'longitude']),
      y: find(u.points, ['y', '纬度', 'lat', 'latitude']),
    },
    population: u.population
      ? {
          code: find(u.population, code),
          value: find(u.population, ['population', '人口', '常住人口', 'pop', '人数']),
        }
      : undefined,
    includeBoundary: tool?.definition.parameters.includeBoundary ?? false,
    per: tool?.definition.parameters.per ?? 10000,
    toolId: tool?.id,
  };
}
export function Setup({
  initialFiles,
  onDone,
  tool,
  close,
}: {
  initialFiles?: File[];
  onDone?: (id: string) => void;
  tool?: Tool;
  close: () => void;
}) {
  const [files, setFiles] = useState<Files>({}),
    [form, update] = useState<RegionalConfig>(),
    [error, fail] = useState(''),
    [busy, wait] = useState(false);
  const mode = tool?.definition.mode;
  useEffect(() => {
    if (!initialFiles) return;
    let active = true;
    async function load(list: File[]) {
      const picked: Files = {};
      for (const file of list) {
        const csv = /\.csv$/i.test(file.name);
        const role = csv
          ? /经度|longitude|\blon\b|\blng\b|\bx\b/i.test((await file.slice(0, 2048).text()).split('\n')[0])
            ? 'points'
            : 'population'
          : /Point"/.test(await file.slice(0, 6000).text())
            ? 'points'
            : 'boundaries';
        if (picked[role]) throw Error('存在相同类型的文件，请分别指定输入');
        picked[role] = await parseFile(file, role);
      }
      if (active) setFiles(picked);
    }
    load(initialFiles).catch((e) => {
      if (active) fail(e.message);
    });
    return () => {
      active = false;
    };
  }, [initialFiles]);
  async function choose(k: Role, f?: File) {
    if (!f) return;
    try {
      fail('');
      wait(true);
      const u = await parseFile(f, k);
      setFiles((prev) => ({ ...prev, [k]: u }));
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  const ready = files.boundaries && files.points && (mode !== 'rate' || files.population);
  async function run() {
    if (!form) return;
    wait(true);
    fail('');
    try {
      const data = new FormData();
      for (const [k, u] of Object.entries(files)) if (u) data.append(k, u.file);
      data.append('config', JSON.stringify(form));
      const result = await api<{ runId: string }>('', data);
      if (onDone) onDone(result.runId);
      else location.assign(runUrl(result.runId));
    } catch (e) {
      fail((e as Error).message);
      wait(false);
    }
  }
  function selector(role: Role, k: string, label: string, empty = '请选择', disabled = false) {
    const u = files[role],
      key = role === 'boundaries' ? 'boundary' : role === 'points' ? 'point' : 'population';
    if (!u || !form) return;
    const group = form[key] as Record<string, string>;
    return (
      <label>
        {label}
        <select
          disabled={disabled}
          value={group[k] || ''}
          onChange={(e) => update({ ...form, [key]: { ...group, [k]: e.target.value } })}
        >
          <option value="">{empty}</option>
          {u.columns.map((col, i) => (
            <option key={col} value={col}>
              {col} {u.sample[i]?.slice(0, 18)}
            </option>
          ))}
        </select>
      </label>
    );
  }
  return (
    <Modal title={tool ? tool.name + ' · v' + tool.version : '按区域统计点位'} close={close}>
      <main>
        <div className="rg-stages">
          <b className={!form ? 'on' : ''}>01 选择文件</b>
          <b className={form ? 'on' : ''}>02 核对字段</b>
          <span>03 查看地图</span>
        </div>
        {!form ? (
          <>
            {!tool && (
              <div className="mg-brief">
                <p>看看共边、重复和区域外的点怎么算。</p>
                <PracticeButton mode="points" />
              </div>
            )}
            <p>使用 WGS84 经纬度坐标，CSV 请用 UTF-8 编码。每份文件最多 40 MB。</p>
            {(Object.keys(roles) as Role[])
              .filter((k) => k !== 'population' || mode !== 'count')
              .map((k, i) => {
                const u = files[k];
                return (
                  <div
                    className="rg-upload"
                    key={k}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      void choose(k, e.dataTransfer.files[0]);
                    }}
                  >
                    <label>
                      <input
                        type="file"
                        aria-label={roles[k]}
                        disabled={busy}
                        accept={['.geojson,.json', '.geojson,.json,.csv', '.csv'][i]}
                        onChange={(e) => {
                          void choose(k, e.target.files?.[0]);
                          e.target.value = '';
                        }}
                      />
                      <div>
                        <b>
                          {roles[k]} {k === 'population' && !mode ? '· 可选' : ''}
                        </b>
                        <span>
                          {u
                            ? u.file.name + ' ' + u.size + ' 行'
                            : ['面 GeoJSON', '点 GeoJSON 或经纬度 CSV', '含区域编码和人口数的 CSV'][i]}
                        </span>
                      </div>
                      <span>
                        <UploadIcon size={15} />
                        {u ? '更换' : '选择或拖入文件'}
                      </span>
                    </label>
                    {u && (
                      <button
                        aria-label={'移除' + roles[k]}
                        onClick={() => setFiles({ ...files, [k]: undefined })}
                      >
                        <X size={15} />
                      </button>
                    )}
                  </div>
                );
              })}
          </>
        ) : (
          <>
            <label className="rg-field">
              研究名称
              <input
                value={form.title}
                maxLength={80}
                onChange={(e) => update({ ...form, title: e.target.value })}
              />
            </label>
            <h4>区域边界 · {files.boundaries?.size} 个面</h4>
            <div className="rg-pair">
              {selector('boundaries', 'code', '唯一区域编码')}
              {selector('boundaries', 'name', '显示名称', '使用编码')}
            </div>
            <h4>点位 · {files.points?.size} 条</h4>
            <div className="rg-pair">
              {files.points?.csv && (
                <>
                  {selector('points', 'x', '经度')}
                  {selector('points', 'y', '纬度')}
                </>
              )}
              {selector(
                'points',
                'id',
                '按编号去重',
                tool?.definition.parameters.deduplicate ? '请选择编号' : '每行计一次',
                !!tool && !tool.definition.parameters.deduplicate,
              )}
              {selector('points', 'category', '分类字段', '不区分类别')}
            </div>
            <label className="rg-check">
              <input
                type="checkbox"
                checked={form.includeBoundary}
                onChange={(e) => update({ ...form, includeBoundary: e.target.checked })}
              />
              包含边界上的点，涉及多个区域的点单列核对
            </label>
            {form.population && (
              <>
                <h4>人口表 · {files.population?.size} 行</h4>
                <div className="rg-pair">
                  {selector('population', 'code', '对应区域编码')}
                  {selector('population', 'value', '同一年份人口数')}
                </div>
                <label className="rg-field">
                  按每多少人计算
                  <input
                    type="number"
                    min={1}
                    value={form.per}
                    onChange={(e) => update({ ...form, per: Number(e.target.value) })}
                  />
                </label>
              </>
            )}
            <p>每个区域保留一行，输出点位数、面积{form.population ? '和按人口标准化的结果' : ''}。</p>
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </main>
      <footer>
        <button
          onClick={() => {
            fail('');
            if (form) update(undefined);
            else close();
          }}
          disabled={busy}
        >
          {form ? '上一步' : '取消'}
        </button>
        <button
          className="rg-action"
          disabled={busy || !ready}
          onClick={() => {
            fail('');
            if (form) void run();
            else update(inputs(files, tool));
          }}
        >
          {busy ? '处理中…' : form ? '计算并查看地图' : '核对字段'}
        </button>
      </footer>
    </Modal>
  );
}
