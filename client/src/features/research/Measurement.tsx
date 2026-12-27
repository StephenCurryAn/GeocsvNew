import { useState } from 'react';
import { formExample } from '../../../../server/src/modules/research/shared/formArchive.ts';
import type { Binding } from './Library';
import { useMember } from './identity';
import { studyPeriod, stages } from './studyScope';
import './measurement.css';

type Input = {
  name: string;
  version: number;
  bytes: number;
  builtin: boolean;
  sourceFiles?: string[];
  year?: number;
  crs?: string;
  bounds?: number[];
  resolution?: number;
  count?: number;
  width?: number;
  height?: number;
};
export type Measurement = { parent?: string; expected: number; sources: Input[] };
export type Preview = Measurement & { id: string; expires: number; binding: Binding };
const size = (bytes: number) =>
  bytes < 1024
    ? bytes + ' B'
    : bytes >= 1048576
      ? (bytes / 1048576).toFixed(1) + ' MB'
      : (bytes / 1024).toFixed(1) + ' KB';
export function Inventory({ meta, binding }: { meta: Measurement; binding: Binding }) {
  const [boundary, ...rest] = meta.sources;
  const bounds = boundary.bounds;
  const bytes = meta.sources.reduce((total, f) => total + f.bytes, 0);
  const rasters = rest.slice(0, 3);
  const pixels = rasters.every((f) => f.width && f.height)
    ? rasters.reduce((n, f) => n + f.width! * f.height!, 0)
    : undefined;
  return (
    <>
      <h3>计算范围与负载</h3>
      <p>
        <b>{meta.expected.toLocaleString()} 个面单元 · 6 项指标</b>{' '}
        全部边界参与计算，地图高亮和明细筛选不裁剪范围。
      </p>
      {bounds && (
        <p>
          WGS84 经纬度范围{' '}
          {bounds
            .slice(0, 2)
            .map((x) => x.toFixed(5))
            .join('，')}{' '}
          至{' '}
          {bounds
            .slice(2)
            .map((x) => x.toFixed(5))
            .join('，')}
        </p>
      )}
      <p>
        5 组本机数据合计约 {size(bytes)}
        {pixels !== undefined ? '，三期完整栅格共 ' + pixels.toLocaleString() + ' 个网格像元' : ''}
        。仅按面读取相交窗口，内存用量和耗时取决于单元大小与路网密度。一次只能运行一项。
      </p>
      <p>{studyPeriod(binding).label}</p>
      <div className="measure-inputs">
        {meta.sources.map((file, i) => (
          <div key={i}>
            <span>
              {['边界', ...stages, '道路'][i]} {i > 0 && i < 4 ? binding.years[i - 1] : (file.year ?? '')}
            </span>
            <div>
              <b>{file.name}</b>
              <small>
                {file.builtin ? '内置目录' : '个人数据集'} · v{file.version} · {file.crs || '坐标系待核实'}
                {file.resolution ? ' · ' + file.resolution + '\u00a0m' : ''}
                {i > 0 && i < 4 && !file.year ? ' · 年份由用户核对' : ''}
              </small>
            </div>
            <span>{size(file.bytes)}</span>
          </div>
        ))}
      </div>

      <details>
        <summary>来源文件、字段、单位与缺失规则</summary>
        {meta.sources.map(
          (file) =>
            file.sourceFiles && (
              <p key={file.name}>
                {file.name} · {file.sourceFiles.join('、')}
              </p>
            ),
        )}
        <p>
          编码 {binding.code} · 名称 {binding.name} · 国省道标识 {binding.major || '内置标识'}。建成类别{' '}
          {binding.built}，排除 {binding.excluded.join('、') || '无'} 及
          NoData。仅统计三期都有效且中心落在单元内的像元。有效像元总面积除以单元面积，低于 95% 时整次停止。
        </p>
        <p>
          同一米制网格上计算建成占比（%）、边缘密度（m/ha）、占比变化（百分点）、路网密度（km/km²）、路口密度（个/km²）与面质心或内部代表点至最近国省道的直线距离（km）。单元无道路可为零，全区无道路匹配或无国省道标识将停止。
        </p>
        <p>
          道路按输入线段裁剪累加。请先去重并在相交处打断线段。路口只计面内至少连接三个不同邻点的共用顶点。距离不沿路网计算，需包含边界外可能更近的国省道。
        </p>
      </details>
    </>
  );
}

export function ReviewMeasurement({
  review,
  busy,
  error,
  back,
  start,
  receipt,
}: {
  review: Preview;
  busy: string;
  error: string;
  back: () => void;
  start: () => void;
  receipt: string;
}) {
  const [checked, check] = useState(false);
  const member = useMember();
  return (
    <section className="measure-review">
      <div className="rs-scroll measure-copy">
        <small>形态测度 / 启动前核对</small>
        <h2>{review.binding.title}</h2>
        <p>
          {error
            ? '启动状态请以运行记录为准。'
            : busy
              ? '正在提交启动请求，请勿重复操作。'
              : '当前尚未启动。'}
          预览有效至 {new Date(review.expires).toLocaleTimeString()}。
        </p>
        <p>来源版本 {review.parent === formExample ? '公共快照' : review.parent || '独立绑定'}</p>
        <p>
          新版本 <code>{review.id}</code>
        </p>
        <p className="measure-note">
          成功后写入本机 PostGIS，生成{member.name ? '账号 ' + member.name : '当前访客'}
          的私有结果。{!member.name && '清除浏览器数据可能失去访客访问权限。'}
          保留原始文件、旧版本及公共案例。旧流程、发现与对话不会自动迁移。计算时可取消，写入阶段不可取消。关页不会停止任务。
        </p>
        <Inventory meta={review} binding={review.binding} />
        <p>启动后可从「数据集库 → 运行记录」继续查看。</p>
      </div>
      <footer>
        {error ? (
          <p role="alert">
            {error} <a href={receipt}>核实该版本状态</a>
          </p>
        ) : (
          <label>
            <input
              type="checkbox"
              checked={checked}
              disabled={!!busy}
              onChange={(e) => check(e.target.checked)}
            />{' '}
            已核对数据、范围与新版本
          </label>
        )}
        <button disabled={!!busy} onClick={back}>
          返回修改
        </button>
        <button className="rs-primary" disabled={!checked || !!error || !!busy} onClick={start}>
          {busy || '确认启动重算'}
        </button>
      </footer>
    </section>
  );
}
