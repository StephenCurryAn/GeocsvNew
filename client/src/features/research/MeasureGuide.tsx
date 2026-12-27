import { catalog } from '../../../../server/src/modules/research/shared/spatialPlan.ts';
import { steps } from './regions/data';
import { fields, metrics } from './pivot';
import { morphologyTerms, selectedPlan } from './measureInputs';
import './measureGuide.css';

const concepts: Record<string, [string, string]> = {
  density: ['哪里道路更密？', '区内线长 ÷ 区域面积。例如 2 km 道路分布在 4 km² 内，密度为 0.5 km/km²。'],
  nearest: ['离医院或干道多远？', '从区域内选一个代表点，量它到最近目标的直线距离。不能当作行车距离。'],
  change: ['哪片区域的占比增加了？', '末期减基期。20% 增至 35%，即增加 15 个百分点。'],
  first: ['某类用地占多少？', '只看一期也能算，目标类别像元数 ÷ 本期有效像元数 × 100%。'],
  last: ['单看较晚一期', '采用末期自己的有效像元作分母，可和基期对照。'],
  length: ['区域内共有多长？', '只加总落在区域内的部分。重合线会重复计长，共边线会分别计入两区。'],
  clip: ['有几条线经过？', '按原始线要素计数，只碰到边界一个点的不计。不会生成新的线文件。'],
};
const tasks = ['density', 'nearest', 'change', 'first', 'last', 'length', 'clip'];
export function Picker({
  chosen,
  choose,
  disabled = false,
  compact = false,
}: {
  chosen: string[];
  choose: (ids: string[]) => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  const plan = selectedPlan(chosen);
  const automatic = plan.steps.filter((s) => !chosen.includes(s.id)).map((s) => s.id);
  return (
    <div className={'measure-picker' + (compact ? ' compact' : '')}>
      {tasks.map((id) => {
        const auto = automatic.includes(id);
        const row = catalog.find((r) => r[0] === id)!;
        return (
          <label key={id} data-auto={auto} title={concepts[id][1]}>
            <input
              type="checkbox"
              aria-label={steps[id]}
              checked={auto || chosen.includes(id)}
              disabled={disabled || auto}
              onChange={() => choose(chosen.includes(id) ? chosen.filter((s) => s !== id) : [...chosen, id])}
            />
            <span>
              <strong>{steps[id]}</strong>
              <small>{auto ? '自动加入' : row[3]}</small>
              {!compact && (
                <>
                  <em>{concepts[id][0]}</em>
                  <span>{concepts[id][1]}</span>
                </>
              )}
            </span>
          </label>
        );
      })}
      {automatic.length > 0 && (
        <p className="mg-auto">
          {chosen
            .map((id) => {
              const deps = selectedPlan([id]).steps.filter((s) => automatic.includes(s.id));
              return deps.length ? steps[id] + '需要' + deps.map((s) => steps[s.id]).join('和') + '。' : '';
            })
            .join('')}
          灰色勾选项随指标自动增减，手动勾选的项目会保留。
        </p>
      )}
    </div>
  );
}
export function SpatialNotes() {
  return (
    <details className="mg-notes">
      <summary>坐标、栅格和字段怎么准备？</summary>
      <p>
        <b>区域编码</b>是每块面的唯一编号，例如街道代码。不能留空或重复。区名仅用于显示。
      </p>
      <p>
        <b>矢量</b>描述边界、道路和位置。请在 GIS 软件中重投影为 WGS84
        经纬度（EPSG:4326），按经度、纬度顺序导出 GeoJSON。长度和面积会自动用当地 UTM
        投影计算，适用于城市尺度。
      </p>
      <p>
        <b>分类栅格</b>把地面分成小格，每格用整数标明类别。需投影坐标系的单波段
        GeoTIFF，彩色截图不能使用。两期请用最近邻重采样，对齐投影、范围、原点与分辨率。
      </p>
      <p>
        按数据字典填写类别值。排除值与
        NoData（无数据）不参与分母。两期分别使用本期有效像元，缺失范围变化可能影响比较。无有效像元的区域留空。
      </p>
    </details>
  );
}
export function FormNotes() {
  return (
    <details className="mg-notes">
      <summary>形态测度要准备哪 5 份文件？</summary>
      <ol>
        <li>
          <b>一份区域边界</b> 面 GeoJSON，每个单元有唯一编码和名称，区县可选。
        </li>
        <li>
          <b>一份车行道路</b> 线 GeoJSON，用 1 或 true 标记国省道，其他为 0 或
          false。应包含附近国省道，去重并在实际通行的交叉口设置共用顶点。
        </li>
        <li>
          <b>三期土地覆被</b> 按早、中、晚各选一张单波段分类
          GeoTIFF。每个像元即一个小格，数值代表用地类别。要用同一米制投影、相同范围和对齐的正方形网格。
        </li>
      </ol>
      <p>
        两份矢量用 WGS84 经纬度（EPSG:4326）。建成类别和排除类别以数据字典为准。7、0、10 仅是内置样本的设置。
      </p>
      <p>
        只用三期都有效的像元，任一单元覆盖不足 95%
        会停止。中期用于核对变化过程、统一有效范围，净变化取末期减基期。
      </p>
    </details>
  );
}

export function SixTerms() {
  const terms = morphologyTerms();
  return (
    <details className="mg-notes">
      <summary>六项指标分别说明什么？</summary>
      {metrics.map((m) => (
        <p key={m}>
          <b>{fields[m].join(' · ')}</b> {terms[m]}
        </p>
      ))}
    </details>
  );
}
