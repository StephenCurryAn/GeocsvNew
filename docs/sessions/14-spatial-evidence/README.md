# Session 14 · 统一工作台与空间证据

[潍坊五分支实验](http://127.0.0.1:5173/?studio&run=1a60d3de-1598-41f9-a1ce-8af0c833955f) · [流程画布](http://127.0.0.1:5173/?studio&run=1a60d3de-1598-41f9-a1ce-8af0c833955f&flow) · [通用字段演示，模拟属性](http://127.0.0.1:5173/?studio&run=376a6622-8c60-44b9-b21d-10176fd15041)

运行编号指向本机研究数据库。分支 `codex/14-spatial-evidence` 基于 Session 13 的 `3104f8d`。启动入口为 `scripts/start-research.ps1`。服务使用本机 3000、5173 和共享研究库 5458。

## 界面评估

原来地图、流程、AI 页分别维护选区和入口。切换页面时需要重新判断当前单元、分支和比较基准。现在保留一个全局顶栏，工作台中央切换地图、流程和双屏，底表和右栏共用分支与单元。旧 `&flow` 和 `&copilot` 链接兼容。运行记录仍可按产物编号追溯。

| 观察点 | 上一版 | 当前版 |
| --- | --- | --- |
| 地图与助手 | [独立助手页](../13-research-copilot/light.png) | [亮色](light.png) · [暗色](dark.png) · [AG Grid 明细](grid.png) |
| 分支结构 | [带缩略图的节点](../13-research-copilot/flow.png) | [62 px 节点](flow.png) · [双屏](compare.png) |
| 追问记录 | [文字解释](../13-research-copilot/filtered.png) | [实验差异表](diff.png) · [自定义字段筛选](dynamic-diff.png) |
| 来源核对 | — | [目录](evidence.png) · [方法卡](method.png) · [页码定位](pdf.png) · [原件与地图](answer.png) |

保留右侧单元值、底表组统计值和 n。柳山镇自身变化为 +7.60 个百分点，三分位组只有 1 个样本，所以数值恰好相同。四分位组 n=5，组均值 +3.33。切换分组不会改变街镇自身指标。默认三维倍率 0.7，注记按照柱顶投影调整，市县参考地名使用邻近单元估算高度。

## 建议演示顺序

1. 选择柳山镇，在工作台切换 A、B 分支和双屏对比。底部查看切点、单位和组内样本数。点击流程节点查看参数，编辑后预览与已执行结果分开。运行后再保存发现。
2. 提问“东七村社保安置补贴共计多少万元？” 打开公告第 2 页，核对 49.317 万元。点击“定位 圣城街道”返回地图。关联依据是文书所列街道，不能外推为全街道样本。
3. 提问“东七村公告和整批批复的征地面积分别是多少公顷？” 公告 wf12_0.pdf 第 1 页为 1.6439 公顷，批复 wf12_1.pdf 第 1 页为 2.8619 公顷。两者覆盖范围不同。实算结果、场景文书和方法出处分别可点开。不同街道的文书不附加当前单元的实算引用。
4. 点击“知识资料”，翻阅公共方法卡或上传 Markdown、TXT、PDF。场景上传绑定当前运行和选中编码，公共上传可跨运行读取。内置指标卡可将指标映射到地图。点击“保存发现”，刷新后到“场景应用”打开。若节点已被替换，将读取保存当时的产物。
5. “导入数据”中选择“CSV 指标挂接”，用“通用字段”指定编码。核对一一匹配后运行。[绑定界面](binding.png) · [结果](bound.png)。六项形态指标仍可显式映射。

## 数据与模型契约

- `binding.fields` 携带稳定键、显示名、数值或类别类型和可选单位。标准六键同时存在时保留旧键，其他键按列名派生。非空值都可转为有限数时推断为数值，编码等数字型分类需在源表中表达为文本类别。空值不补零。通用挂接要求编码以外至少两列，且至少一列为数值。分类用于筛选和行列，均值或中位数只使用数值。高基数透视超过 400 格时提示缩减维度。标准形态轴的零值单独分组，普通数值列保留有符号值。
- `research_documents` 用空 run_id 表示共享方法，其他记录绑定已成功的运行。原始 PDF 按 SHA-256 与页数核对，从 LandScope 的 `weifang/cases.json` 选择两份寿光原件，在 PostgreSQL 内保存原始字节和逐页文本。当前已核对 9 张公共卡、2 份 PDF 共 3 页、1 份运行说明。公开方法卡引用 [FRAGSTATS](https://fragstats.org/index.php/fragstats-metrics/patch-based-metrics/area-and-edge-metrics/l4-edge-density)、[PySAL](https://pysal.org/esda/v2.9.0/source/generated/esda.Moran_Local.html) 和 [ArcGIS 分级方法](https://pro.arcgis.com/en/pro-app/2.9/help/mapping/layer-properties/data-classification-methods.htm) 等资料，具体计算口径以本仓库 Python 算子为准。
- 上传文件上限 24 MiB，PDF 最多 300 页。文本按页提取，扫描版缺少文本层时可阅读，未实现 OCR。Python 解析器按 `EVIDENCE_PYTHON` 或系统 Python 查找 PyMuPDF。BGE 从 `RESEARCH_BGE_DIR` 或 `.tmp/bge` 读取。先按词、编码和指标召回至多 32 页，再用本地 BGE 重排。
- 默认“自动”优先规则和本地语义。必要时云端规划接收提问、字段契约和参数。自动证据检索限定内置方法卡，场景资料命中时走本地。选择“本地”可完全关闭云端，显式选择 DeepSeek 可提交提问及检索片段。模型仅返回通过 Schema 校验的意图或句子编号，服务端取回原句，页码与实算数字来自数据库。云端超时或返回无效索引时保留本地检索。未验证的机制不作因果归因。
- 本机 `.env` 由启动脚本优先加载，显式 `-Config` 优先级最高，缺少工作区配置时沿用主目录配置。密钥不入版本库。模型实测使用 `deepseek-flash`。云端验收仅用模拟字段及公共方法卡。[结构化规划](cloud-plan.png) · [MAUP 原句](cloud-evidence.png)。
- `research_findings` 按运行保存相机、视图、计划、编码、样本范围和分支产物。保存时检查单元与产物所属运行，回读最近 40 条。未自动迁移旧浏览器的 localStorage。场景应用当前用于本机回看，未做面向外部访问的权限和发布服务。原通用分析端仍保留，Moran/LISA 已做后端回归，尚未接成新画布执行节点。

## 验收

| 检查 | 结果 |
| --- | --- |
| 客户端全部 *.test.mjs | 31 通过 |
| 服务端 npm test | 51 通过 |
| 独立 PostGIS 测试库 npm run test:integration | 10 通过，含资料隔离、重启回读、场景资源、Moran 和空间透视 |
| 真实研究库 | PostGIS 3.7.0，122 个空间单元，圣城街道保存发现与产物回读均为 122 个样本 |
| 通用挂接 | 真实街镇边界与模拟属性。用途为工业保留 41 个，批次面积高于 10 保留 21 个。六项与分类混合表实测保留 41 个，透视 12 格。DeepSeek 保留筛选条件并生成四分位中位数分支 |
| 类型与构建 | 服务端 typecheck，客户端 tsc、Vite build 和研究模块 ESLint。Vite 提示大包。全客户端 lint 仍有旧模块 151 个错误、9 个警告 |

在仓库根目录运行 `node client/tests/evidenceStudio.cjs`，需可解析 Playwright 且已安装 Chrome。可选 GENERIC_RUN 指向上面的模拟业务筛选运行，BIND_TABLE 指向模拟表的资产编号。浏览器检查会写入验收发现，带 BIND_TABLE 时会创建新运行。真实云端检查使用 `node client/tests/evidenceLive.cjs`，需显式设置 LIVE_FIXTURE 指向混合字段运行，会产生模型调用及测试对话。测试运行编号分别为 `060747c1-c52c-4d08-afda-f64758e68d7c` 和 `6b1f311f-f12a-43fb-8d50-6836471a4a63`。集成测试的 TEST_DATABASE_URL 与 SCENE_TEST_DATABASE_URL 应使用独立的 `geocsv_*_test` 数据库。
