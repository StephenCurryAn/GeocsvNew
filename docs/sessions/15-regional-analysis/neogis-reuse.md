# NeoGIS 复用核查 · Session 15

核查对象为本机后端副本 `1a93e87` 和配套演示文件。访问校内网页入口时 TLS 握手阶段连接被重置。未登录或调用内网分析接口，未上传研究数据。下面的服务路径是副本中可见的路由，部署前缀、版本、账号权限、可用工具及配额仍须在线确认。

## 最值得接入的能力

| 能力 | 本机源码可确认的行为 | 对 GeoCSV 的决定 |
|---|---|---|
| 已发布工作流 | 支持生成工具草稿、发布、列举、分享、调用。输入按槽位名对应文件 ID，运行有实例及输出文件信息 | 优先将已发布工具作为一个有版本和输入输出说明的节点。无需搬运对方编辑器或重写整条专业流程 |
| 内置工具发现 | MCP 提供本人和获分享的工具入口。内置目录还需通过 `search_tools` 检索，使用 `invoke_tool` 执行 | 按当前数据类型找相关工具，核实具体执行环境后展示。不能根据目录条数推算可用性 |
| 空间连接 | 矢量服务调用 GeoPandas 左连接，默认 intersects，可设置 within 等谓词 | 未来可取回点区配对结果。共边或重叠可能产生多行，区外点也可保留空匹配。须以点记录 ID 对账 |
| 聚合与分级 | Lakehouse 透视 COUNT 使用 COUNT(1)，另有等距、分位和自然断点 | 直接数连接行会受重叠、重复和空匹配影响。先核对唯一归属。副本的自然断点取最小的 2,000 个有效数，含长尾的数据须与全量对照 |
| 缓冲与线网量测 | 矢量服务有固定 EPSG:3857 路径，PostGIS 工具另有工作坐标系参数 | 下阶段以同一组线跨区裁剪、测长和投影误差做验收，优先接入能明确工作投影与单位的工具 |

## 本次实际复用

本次在 GeoCSV 复用已有 PostGIS 点面判断、运行快照、流程分支、AG Grid 和地图。新增的部分负责去重、唯一归属、有效分母、原始行回查和工具版本。没有引入第二份 GIS 服务或复制 NeoGIS 后端代码。

从医疗模拟研究中保存「按区域统计点位」，在[字段重绑界面](rebind.png)把区域换成 `landuse_demo.geojson` 的 `parcel_id`，点换成 `residences_demo.geojson` 的 `id`。下表是这两份 NeoGIS 演示数据在 **GeoCSV 本机 PostGIS** 的实际输出，计算单位为居住点个数，未按 households 求和。

| 输入 | [严格落面](http://127.0.0.1:5173/?studio&run=0b4d3330-d5d2-4de3-b474-6dd4b61a71c6) | [包含边界](http://127.0.0.1:5173/?studio&run=150bbd6f-478b-4362-8836-962ec0ffddc0) |
|---|---|---|
| S01 | 计入 L03 | 计入 L03 |
| S02，118.792°E、32.039°N | 落在边界，待核对 | 计入 L01 |
| S03 | 区外 | 区外 |
| 合计 | 1 个点 | 2 个点 |

这也是将来内网联调的最小验收用例。另需加一个共边点、重复 ID 和位置冲突 ID。比对每条点区配对、每区计数和待核对原因，避免仅对齐全表总数。

## 对接顺序

1. 从部署方确认开放的 API 入口、授权范围、上传文件生命周期和输出格式。通过工具列表选择一个已发布流程，核对槽位、字段、坐标系、版本与运行限制。
2. 先用上述非敏感样例测试一个点面工具和一个已发布流程。在服务端将输入角色映射到文件 ID，保留实例 ID、工具版本和输出引用。确认能否取回原始点编号、未匹配项及多重命中。
3. 分开记录传输、排队、计算与取回耗时。用相同样本、谓词和投影与本机结果对账。无法确认时保留本地路径，远程任务失败要显示失败原因，避免静默替换算法。

## 复核源码

- `ngis-workflow/src/main/java/io/ngis/workflow/controller/WorkflowController.java` 第 32、148–172 行。包括 GET `/api/workflows/definitions/{definitionId}/tool-draft`、GET `/api/workflows/tools`、POST `/api/workflows/tools/{toolId}/invoke`。
- 同模块 `service/WorkflowToolService.java` 第 313–325、428–433 行，槽位和文件映射。
- `docs/services/service-ngis-mcp.md` 与 `ngis-mcp/ngis_mcp/services/tool_invocation.py`，目录与调用路径。
- `ngis-geoprocess/ngis_geoprocess/tools/vector_tools.py` 第 33、83–91 行，缓冲与空间连接。另见 `ngis-geoanalysis/ngis_geoanalysis/registry/postgis_seed.py`。
- `ngis-lakehouse/ngis_lakehouse/queries.py` 第 272、305 行及 `_JENKS_SAMPLE_LIMIT` 所在查询。
