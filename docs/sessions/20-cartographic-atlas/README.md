# GeoCSV · Session 20 地图集版

[打开改版前后对读页](compare.html)　·　[开始](http://127.0.0.1:5180/?studio)　·　[专题地图集](http://127.0.0.1:5180/?studio&scenes)　·　[潍坊](http://127.0.0.1:5180/?scene=weifang&chapter=1)　·　[芝加哥双屏](http://127.0.0.1:5180/?scene=chicago&chapter=3)

## 看图

下表为实机截图。对读页可在并排、原版与新版之间切换，点击图片打开原尺寸。对读页依赖相邻的 Session 19 截图目录，脱机查看请一并保留。

| 视图 | 纸本 | 深色 |
|---|---|---|
| 开始 | [图](start.png) | [图](startDark.png) |
| 专题目录，含自建场景 | [图](gallery.png) | [图](galleryDark.png) |
| 研究工作台 | [默认](work.png) · [图廓](framed.png) | [图廓](workDark.png) |
| 潍坊 01　建成空间演变与分组敏感性 | [图](weifang1.png) | [图](weifang1Dark.png) |
| 潍坊 02　征地样本匹配与选择偏差 | [图](weifang2.png) | [图](weifang2Dark.png) |
| 潍坊 03　村居建成形态与征地关联密度 | [图](weifang3.png) | [图](weifang3Dark.png) |
| 潍坊 04　征地密度集聚与多重检验 | [图](weifang4.png) | [图](weifang4Dark.png) |
| 潍坊 05　东七村征地范围与文书核查 | [公告](weifang5.png) · [批复](approval.png) | [图](weifang5Dark.png) |
| 芝加哥 01　城市服务请求空间分布格局 | [图](chicago1.png) | [图](chicago1Dark.png) |
| 芝加哥 02　街道坑洞投诉局部集聚格局 | [图](chicago2.png) | [图](chicago2Dark.png) |
| 芝加哥 03　街道与巷道坑洞热点的空间分异 | [图](chicago3.png) | [图](chicago3Dark.png) |
| 芝加哥 04　街道与巷道投诉社区尺度相关性 | [图](chicago4.png) | [图](chicago4Dark.png) |
| 潍坊 01 高清图版 · 2600 × 2615 | [PNG](weifangPlate.png) | [PNG](weifangPlateDark.png) |
| 芝加哥 03 高清图版 · 2600 × 2633 | [PNG](chicagoPlate.png) | [PNG](chicagoPlateDark.png) |

另有 1280 × 800 窗口下的[双屏](compact.png)、[原件](compactProof.png)、[复核工作台](review20.png)与[自建场景编辑](editor20.png)。

## 使用与读图

- 工作台地图右侧工具条首个按钮「图廓与经纬刻度」控制整饰显示。场景应用默认显示，平移、旋转、缩放结束后更新。图幅四边标注视图边缘反投影与经纬线交点，地图采用 Web Mercator，经纬读数采用 WGS 84。倾斜透视图上的分段比例尺仅表示图面下缘该处的地面距离，不能用于全图统一量距。
- 图名、自然地理注记、界面与数字采用不同字体。五种开源可变字体通过 Fontsource 随前端打包，按字符范围加载。图例以单位和分级切点为准，单元统计与分组计算精度保持不变。工作台与场景的同名色带一起更新，旧研究重开时也会使用新版色彩。
- 工作台保留操作工具。场景隐藏矢量底图的重复符号，使用自有地理注记。导出按关注单元、显著组与面积排序，通过文字包围盒排除重叠，三维文字按柱面高度校正。导出会抽稀地名，屏幕与 PNG 的标签数量可能不同。
- 在章节右上角点「高清图版」导出当前主题 PNG。图版保留摘要、参数、来源、投影与短编号，[研究简报](chicago.md)提供完整的运行、视图和分组记录。导出为屏幕地图的高分辨率栅格图，未做印刷厂 CMYK 校色。
- 内置封面取自已核实的研究版本，使用本机底图生成两套静态图。用户场景在进入目录时按首章数据和专题色带自动绘制全区预览，同一页面内按修订和主题缓存。其他地区的离线上下文细节取决于本机底图覆盖。

## 校核与复现

在工作树根目录运行 `./scripts/start-research.ps1`，本机前端 5180、API 3020。仍使用现有研究数据库、文档和本地地理数据包。未向外部发布，Session 19 保留在独立工作树。

| 检查 | 结果 |
|---|---|
| 服务端单测 | 77 通过 |
| 独立库 PostGIS 集成 | 18 通过 |
| Python 单测 | 8 通过 |
| 客户端单测，含存量芝加哥研究 | 42 通过，含新增 4 项制图测试 |
| 合计 | 145 通过，0 跳过 |
| 构建 | 前后端成功，修改范围内 TypeScript ESLint 通过。Vite 仍提示部分 JS 分块大于 500 kB |
| 浏览器 | 1600 × 1000 双主题九章、页面可见注记碰撞检查、高清图版、PDF 两份原件、9,343 村居要素数。另以 1280 × 800 复测缩放更新与复核入口 |

通过 [Chrome 验收脚本](../../../client/tests/scenesStudio.cjs) 和 [图廓单测](../../../client/tests/cartography20.test.mjs) 可复验。前者从根目录运行 `node client/tests/scenesStudio.cjs`，需要可解析 Playwright 和本机 Chrome。客户端测试在 client 目录设置 RESEARCH_LIVE_URL 为本机 5180 地址并执行 `node --experimental-strip-types --test tests/*.test.mjs`。

**数值对照**　潍坊三分位和四分位为 +7.60 与 +3.33 个百分点，街镇两口径 ρ 为 0.402 和 0.074，9,343 村居中的高路网高建成组占 14.13% 参考面积、58.07% 关联。村级未校正 HH 117 个，BH 后显著 0 个。东七村 2022 年两份文件分别为 1.6439、2.8619 公顷。芝加哥全量请求 I 为 0.0116，街道与巷道坑洞 I 分别为 0.2672、0.3189，共同 HH 仅 Lincoln Park。两列相关系数 r 为 0.478，ρ 为 0.649。
