# GeoCSV 研究工作台 · 阶段 10

本阶段在 `codex/10-research-studio` 分支实现潍坊城市形态案例。开发目录为 `D:\GeoCSV\.worktrees\10-research-studio`。原有工作台保留在 `/`，通过「城市形态工作台」进入 [研究工作台](http://127.0.0.1:5173/?studio)。两者在这个开发实例中使用独立的研究数据库，原数据库中的用户场景不会随之导入。

[浅色工作台](light.png) · [深色工作台](dark.png) · [同步双屏](compare.png)

## 演示路径

1. 打开工作台，检查右上角版本状态。「指标快照」来自 M3.9 存档。「实算结果」来自最近成功的 PostGIS 运行。「本地发现」来自浏览器中保存的历史快照。
2. 左下角选择「运行形态测度」，检查三类输入和六项说明，执行「载入数据并重算六项指标」。计算时地图仍可查看参考快照，完成后按街镇代码关联本次结果。
3. 默认按 2018 年建成占比和建成边缘密度分组，观察 2018 至 2023 年建成占比的净变化。柳山镇是三分位最高格的唯一街镇，+7.60 个百分点只描述了它自身。
4. 在助手选择「换成四分位」。确认前先看样本数和统计值预览。确认后同一街镇归入 5 个街镇的组，均值 +3.33 个百分点。柳山镇自身仍为 +7.60 个百分点。
5. 打开双屏，单击「定位当前最高组」。四分位下最高均值为 +4.00 个百分点，包含 19 个街镇。两屏跟踪同一街镇各自的组员，并共享视角、颜色及高度比例。分组边界变化会影响样本构成，不能据此推断成因。
6. 可切换中位数或改变行、列、统计值。点矩阵格默认追踪格中统计字段最高的街镇，点地图可指定跟踪对象。框选按地面代表点归属，仅改变选择名单与汇总，全市分位切点保持不变。
7. 从「街镇明细」导出当前筛选后的 CSV。从「分析流程」回看参数。从「保存发现」保存当前指标、参数、选区和视角，在「场景应用」恢复。同一浏览器、同一协议域名端口最多保存 20 条。

## 运行及复现

需要 Windows PowerShell、Node.js（本次为 24.11）、Docker Desktop 和本地 LandScope 数据。使用 LandScope 的 Python 环境，包含 numpy、rasterio、pyproj 和支持 interleaved 参数的 shapely。启动前检查 3000 和 5173 未被其他实例占用。

```powershell
Set-Location D:\GeoCSV\.worktrees\10-research-studio
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-research.ps1
```

脚本会在缺少依赖时执行 npm ci，缺少地图包时生成显示用数据。可添加 `-Prepare` 更新显示包，或用 `-LandScope` 和 `-Config` 指定数据目录和配置文件。默认读取 `D:\Land\LandCodex\landscope`、`D:\GeoCSV\.env`。若配置了 MORPH_PYTHON 则使用指定解释器。此机客户端 npm ci 遇到网络问题，使用相同锁文件的本地依赖补齐，完成构建和交互验收。新机器仍需下载依赖。

脚本保留共享 Compose 项目 geocsv-local，新服务 research-db 暴露到本机 5458，使用独立数据卷。启动时输出 API 和前端进程号，日志在 `.tmp`。退出时核对本次脚本的两个 PID 后分别使用 Stop-Process。仅停止研究库可运行下列命令，保留其他服务和数据卷。

```powershell
docker compose -f compose.yaml -f compose.research.yaml stop research-db
```

## 计算和接口

- `scripts/prepare_research.py` 从 LandScope seed 生成 `client/public/research` 下的定位面、指标快照和周边底图。显示包不纳入 Git。MapLibre 绘制海陆、水系、路网与行政线，deck.gl 的 MapLibreOverlay 使用 interleaved 模式绘制街镇。122 面整体载入，未增加结果 MVT 服务。
- `POST /api/research/run` 触发一次全市源数据重算，数据库 advisory lock 防止重复运行。`GET /api/research/status` 返回状态和进度，成功后附带指标。原始边界和 6 项计算结果随运行写入 geocsv_research_units，运行信息保存在 geocsv_research_runs。
- `python_engine/research_morphology.py` 读取 seed/regions.json.gz 的 122 个 town 和 .raster 目录中 2018、2020、2023 三期 50S GeoTIFF。EPSG:32650，10 米，逐街镇按窗口读像元，排除任一期为 0 或 10 的像元，类别 7 表示建成。有效覆盖不足 95% 时标缺测，当前完整案例拒绝将缺测批次作为有效全市结果。
- 基期占比按共同有效像元计算。边缘密度仅计共同有效面内部的水平和垂直建成界线。净变化为末期减基期的占比差，单位为百分点。路网与节点来自 .raster/pivot/roads.gz 和 nodes.json.gz，是 LandScope 预处理的道路几何与节点。计算线段面内总长、面内节点数各除以参考面积，另算质心（必要时面内代表点）到最近国省道的投影直线距离，保留区外候选道路。2025 路网与 2018 至 2023 年变化不同时。
- 浏览器在已算出的指标上重分组，正值升序取向下取整的分位下标，相同切点合并，等于切点归低档，零值单列。各街镇等权。边界显示值经过舍入，精确切点见口径抽屉。地图高度为归一化显示高度。
- `POST /api/research/plan` 接收 question 与 current。明确指令优先使用本地规则。配置有效时，其余相关问题可将问题与当前透视参数交给已有模型服务，返回的参数须通过白名单验证并经用户确认。本次模型端返回 401，未验收自由语言模型推理。快捷追问、连续改参、预览和确认可用。

## 回归

从开发目录运行。浏览器脚本需可解析的 Playwright 及 Chrome，使用独立浏览器上下文，会在研究库新增一次运行并刷新三张截图。下例的 NODE_PATH 为本机 Playwright 安装位置。

```powershell
npm --prefix server run typecheck
npm --prefix server test
npm --prefix client run test:research
npm --prefix client run test:analysis
npm --prefix client run test:pipeline
npm --prefix client run test:basemaps
npm --prefix client run build
$env:LANDSCOPE_ROOT = 'D:\Land\LandCodex\landscope'
& "$env:LANDSCOPE_ROOT\.analysis\Scripts\python.exe" -B -m unittest discover -s python_engine/tests -p test_research_morphology.py
$env:NODE_PATH = "$env:USERPROFILE\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\node_modules"
node client/tests/researchStudio.cjs
```

实测 25 项后端测试、24 项前端测试和 1 项 Python 回归通过。透视测试覆盖 480 种行列、统计值、分组及统计方式组合。浏览器完成实算、732 个值逐项对照、双屏相机同步、确认前预览、保存恢复、点选、框选、明细和流程切换。PostGIS 查得 122 个唯一代码，122 个几何有效、非空且 SRID 为 4326。生产构建通过，Vite 仍有大分包警告。

## 后续范围

本阶段限定潍坊预绑定案例。尚未实现跨城市角色绑定、原始 OSM 到道路与节点的在线制备、任意历史运行双屏、完整可编辑算子 DAG、文献原件检索或公开发布。当前知识抽屉展示来源与统计口径，流程条用于回看和进入步骤。下一阶段优先把预绑定数据注册为可替换的资源，并接入通用 Plan / Run / Artifact 体系，保留本阶段数字和截图作为重构回归依据。
