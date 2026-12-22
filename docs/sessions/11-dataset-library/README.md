# Session 11 · 数据集库与城市形态输入绑定

开发目录为 `D:\GeoCSV\.worktrees\11-dataset-library`，分支为 `codex/11-dataset-library`。Session 10 的工作目录保持原状。本机仍使用 geocsv-local 中的独立 research-db，前端和 API 运行于 5173、3000，数据库映射到 5458。

[研究工作台](http://127.0.0.1:5173/?studio) · [本机潍坊三期实算](http://127.0.0.1:5173/?studio&run=822c599b-4a08-45da-8025-347363e7f011&atlas=2020) · [本机 CSV 复核](http://127.0.0.1:5173/?studio&run=3994cc22-a3c2-472b-a53f-d1612da6804e)

后两个链接引用当前电脑的运行记录。在其他机器先从数据集库确认运行。普通入口默认保留原潍坊案例。带 run 参数的链接单独加载该次绑定和完整单元，刷新后可复现。浏览器保存的发现按 run 隔离。数据集库的运行记录列出最近 40 次绑定运行。

## 如何使用

1. 点击「导入数据」。在内置数据与我的数据之间切换，点击文件检查版本、摘要、字段样例或空间范围。文件可批量拖入。导入不会立即替换当前分析。确认前在右侧选择各个角色。
2. 「源数据计算」使用一套街镇面、三期覆被和一套车行道路线。可逐项引用内置数据或更换为新文件。绑定编码、名称、可选县区和国省道标志，检查年份与分类字典后运行。运算按街镇窗口读取栅格并检查共同有效覆盖。自定义路网可在图层列表打开「导入道路」，自动转入二维核对覆盖。
3. 「CSV 指标挂接」适合已有六项指标的表。可下载 CSV 表头。选择边界，指定匹配编码和六个字段。选择匹配编码后，底部会核对整张表，列出唯一匹配率、漏配、多余编码、重复编码和空值。匹配率的分母是边界总数，指标表存在多余编码时，即使匹配率 100% 仍会提示异常。提交时重新检查指标数值和编码。编码按字符串精确关联，保留前导零，须一一对应。拒绝重复、缺失、多余编码或无效数值。挂接结果与栅格实算有不同状态标记。
4. 点击顶栏的沉浸浏览图标查看全图。左边为当前颜色指标的前八名。底部为图例及当前选中单元各年建成占比。选择年份会将高度和颜色同时切到该期建成占比，使用固定 0 到 100% 高度基准和 10、25、50、75% 色阶切点。退出后恢复分析映射和透视口径。仅三期实算结果提供切片，CSV 或旧存档缺少三期值时只显示原始映射。

## 输入约定与边界

| 输入 | 数据契约 |
| --- | --- |
| 研究边界 | UTF-8 GeoJSON FeatureCollection，WGS84 经纬度，单一 Polygon 或 MultiPolygon 类别，编码唯一且有名称 |
| 车行道路 | UTF-8 GeoJSON LineString 或 MultiLineString，国省道属性为数字 1、字符串 1 或布尔 true，至少一条干道。按共享顶点至少三个不同邻点识别路口，未打断的交叉线不会自动变为路口 |
| 土地覆被 | 三张单波段 GeoTIFF，投影单位米，网格、尺寸、范围相同，正方形像元。年份递增。内置产品建成码 7，排除 0 与 10。自定义产品使用用户指定的同一分类字典，排除 NoData，覆盖不足 95% 的批次会被拒绝 |
| 外部指标 | UTF-8 CSV。建成占比为百分数、边缘密度为 m/ha、路网密度为 km/km²、路口密度为个/km²、距国省道为 km、净变化为百分点。年份与单位由用户确认，系统不从 CSV 推断来源真实性 |

本阶段围绕城市形态模板。按同一角色引用数据时保留摘要、原文件名和版本。用户上传文件位于工作目录下的 `.research-assets`，可用 RESEARCH_ASSETS 指定固定目录。备份或切换工作目录时需同时保留该目录和 PostGIS 数据卷。文件与显示包不加入 Git。相同字节复用一份数据，同名内容更改产生新版本。单个 CSV 或 GeoJSON 至多 64 MiB，GeoTIFF 至多 1 GiB。内置资源从 LandScope 路径直接读取，记录摘要，未额外复制源文件。用户资源属于本机研究实例，没有多用户隔离和外部数据中心连接。

本地底图包含潍坊与周边区域。其他区域可按新边界定位、显示名称和用户道路，背景地理要素取决于本机底图范围。上传道路须预先筛选好车行线。表格挂接使用表内数值，不执行原始指标计算。完整可编辑算子图仍属后续阶段。

## 运行与验证

先启动 Docker Desktop。服务已在运行时直接打开工作台即可。停止后从本目录启动，脚本保留启动进程号输出，日志在 .tmp。

```powershell
Set-Location D:\GeoCSV\.worktrees\11-dataset-library
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/start-research.ps1
```

沿用 Session 10 的 Node 24、现有锁文件依赖与本地主机 Python 环境。本机开发复用了上一阶段相同锁文件的 node_modules 和显示包。新环境需按照 [前置准备](../10-research-studio/README.md) 安装依赖和准备 LandScope 数据。

```powershell
npm --prefix server run typecheck
npm --prefix server test
npm --prefix client run test:research
npm --prefix client run test:analysis
npm --prefix client run test:pipeline
npm --prefix client run test:basemaps
npm --prefix client run build
$env:LANDSCOPE_ROOT = 'D:\Land\LandCodex\landscope'
$python = "$env:LANDSCOPE_ROOT\.analysis\Scripts\python.exe"
& $python -B -m unittest discover -s python_engine/tests -p 'test_research*.py'
& $python -B python_engine/tests/create_research_fixture.py .tmp/fixture
$env:NODE_PATH = "$env:USERPROFILE\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\node_modules"
node client/tests/researchStudio.cjs
node client/tests/researchLibrary.cjs
```

最后两个脚本通过 Chrome 和 Playwright 访问真实后端，写入本机研究库并更新截图。以「示例」开头的文件和模拟县运行用于跨区域测试。另保留了一份 122 行逆序潍坊 CSV 供用户在「我的数据」复核。

- 新绑定的内置源数据计算约 16.4 秒，逆序 CSV 挂接约 1.2 秒。这是单次本机测试，含查询等待。两批结果均与基准 732 个数值逐项一致，均有 122 个唯一代码及有效、非空的 EPSG:4326 面。
- 服务端 30 项、前端 24 项、Python 7 项测试通过。浏览器验证了五个自定义输入文件、字段绑定、道路图层、重复文件复用、时序切换、刷新恢复、错误类型及过期摘要拒绝、CSV 逆序关联和历史返回。原有双屏同步、框选及发现恢复回归通过。
- 生产构建通过，部分地图和表格资源包仍大于 Vite 的 500 kB 提示阈值。未改动外部模型配置。

## 实机截图

[浅色工作台](light.png) · [深色工作台](dark.png) · [沉浸模式](atlas.png) · [数据集库](library.png) · [潍坊 122 行编码核对](weifang-match.png) · [CSV 挂接示例](join.png) · [双屏透视](compare.png)
