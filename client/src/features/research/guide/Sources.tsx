import type { Plan, Role } from './guideData';

function Link({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children} ↗
    </a>
  );
}
export function Sources({ plan }: { plan: Plan }) {
  const scope = plan.design?.intent;
  if (!scope || plan.domain !== 'custom') return null;
  const names = plan.design!.metrics.map((m) => m.name).join('、');
  const weather = /气温|降温|温度|降水|降雨|湿度|风速|气压|日照/.test(names);
  const air = /空气|污染|PM2|PM10|AQI|细颗粒/i.test(names);
  const has = (role: Role) => plan.roles.some((r) => r.id === role);
  const years = scope.period.match(/\d{4}/g)?.map(Number) ?? [];
  const outside = (a: number, b = Infinity) => years.some((y) => y < a || y > b);
  return (
    <details className="prep sources">
      <summary>还没有文件？查看来源与准备步骤</summary>
      <p>
        检索范围 {scope.region || '地区未指定'} · {scope.period || '年份未指定'} ·{' '}
        {scope.scale || '尺度未指定'}
        。以下是候选入口，没有代你下载或验证本地覆盖。请保留来源网址、版本、单位和许可说明。
      </p>
      {weather && (
        <div>
          <b>
            气象 ·{' '}
            <Link href="https://open-meteo.com/en/docs/historical-weather-api">Open-Meteo 历史天气</Link>
          </b>
          <p>
            全球 ERA5 自 1940 年起。{outside(1940) && '所选时段超出覆盖。'}选择经纬度、起止日和当地时区，在
            Daily 选日均气温与降水量或降雨量，下载 CSV。删除列名之前的坐标说明行。降水含雪，请核实口径。
          </p>
          <p>
            这是网格再分析值，一个坐标无法代表整个城区。数据按{' '}
            <Link href="https://open-meteo.com/en/license">CC BY 4.0 署名</Link>，免费 API{' '}
            <Link href="https://open-meteo.com/en/terms">限非商业使用</Link>。
          </p>
        </div>
      )}
      {air && (
        <div>
          <b>
            空气质量 · <Link href="https://zenodo.org/records/15208529">ChinaHighPM₂.₅</Link>
          </b>
          <p>
            中国 1 km 日尺度估算，记录覆盖 2022 年起，核对版本末年。{outside(2022) && '有年份早于此版本。'}
            仅适合 PM2.5，不能替代 AQI 或其他污染物。条目标注 CC BY 4.0，文件受限，登录 Zenodo
            核实权限并联系发布者申请。
          </p>
          <p>
            若已获栅格，在 QGIS
            统一投影，按同一城区边界逐日做分区统计，导出日期、区域编码与平均浓度。当前页面不能批量提取这些栅格。需要实测时，向当地监测部门申请同一时期的日表，核对站点、有效天数、单位与授权。多站数据可按日期和站号对齐。
          </p>
        </div>
      )}
      {has('areas') && (
        <div>
          <b>
            区域边界 · <Link href="https://www.geoboundaries.org/countryDownloads.html">geoBoundaries</Link>
          </b>
          <p>
            按国家和层级查 gbOpen，逐层核对参考年、数据来源与许可（CC BY 或 ODbL
            等）。不保证提供街道级边界。若层级不符，向当地主管部门申请当年区划矢量及编码对照表。
          </p>
          <p>
            在 QGIS 筛选目标区域，修复无效几何，保留唯一编码和名称，另存为 EPSG:4326 面
            GeoJSON。编码列用文本以保留前导零。
          </p>
        </div>
      )}
      {has('eventTable') &&
        (scope.event === '征地' ? (
          <div>
            <b>
              征地批文 ·{' '}
              <Link href="https://zrzyt.hunan.gov.cn/xxgk/gzdt/ywzz/201804/t20180416_4991602.html">
                全国征地信息共享平台说明
              </Link>
            </b>
            <p>
              按省级自然资源部门公开目录查「征地信息公开」或「建设用地审批」。例如{' '}
              <Link href="https://www.jiangsu.gov.cn/col/col84597/index.html">江苏政务公开导航</Link>{' '}
              中可进入征地信息公开平台。逐区按批准年份和文号检索，历史完整性及批量下载、再利用授权需另核实。
            </p>
            <p>
              从批文核对批准文号、批准日期、涉及区域，按区划对照表补编码。跨区分行、保留同一批号，用 UTF-8
              CSV。缺文号或重名需人工复核。扫描件不自动识别。
            </p>
          </div>
        ) : (
          has('eventTable') && (
            <p>
              向业务登记机构申请包含事件编号、日期、区域编码的脱敏清单，核对统计年份与使用授权。没有核实到可直接下载的统一台账。
            </p>
          )
        ))}
      {has('firstGrid') && (
        <div>
          <b>
            分类栅格 · <Link href="https://zenodo.org/records/8176941">CLCD 年度土地覆被</Link>
          </b>
          <p>
            中国 30 米，所列版本含 1985 年及 1990–2022 年，CC BY 4.0。
            {years.some((y) => y !== 1985 && (y < 1990 || y > 2022)) &&
              '有年份不在此版本中，请另找同口径版本。'}
            下载对应年份省级包，核对图例。不透水面只能作为建成区的代理。
          </p>
          <p>
            解压后在 QGIS 裁到研究区，按最近邻对齐像元、投影、范围和分辨率，导出单波段投影 GeoTIFF。确认
            NoData、目标类别和两期年份。此处不自动转换栅格或识别类别。
          </p>
        </div>
      )}
      {(has('lines') || has('points')) && (
        <div>
          <b>
            <Link href="https://www.openstreetmap.org/export">OpenStreetMap 导出</Link>
          </b>
          <p>
            全球现状数据，不能直接代表历史年份。选小范围导出后用 QGIS 筛选所需类型，导出 WGS84 点或线
            GeoJSON，检查遗漏。按 <Link href="https://www.openstreetmap.org/copyright">ODbL</Link>{' '}
            核对署名和再分发要求。
          </p>
        </div>
      )}
      {((plan.table && !air && !weather) || has('population')) && (
        <p>
          暂未核实这些指标在所选范围的直接下载。请按「地区 + 年份 + 指标 +
          统计年鉴」检索原发布机构，核对表注、许可和口径，按日期或地区编码分列导出
          CSV。缺少细尺度数据时请改用共同可得的尺度。
        </p>
      )}
    </details>
  );
}
