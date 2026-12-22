const morphology = 'GeoCSV · research_bound.py / research_morphology.py';
export const cards = [
  [
    'base',
    '建成占比',
    '首期建成像元数 ÷ 三期共同有效像元数 × 100，单位 %。按边界栅格化选取像元，建成类别由数据字典指定。仅反映平面覆盖，不能替代容积率。小单元更易受分类和边界误差影响。',
    morphology + ' · FRAGSTATS, Percentage of Landscape (PLAND)',
  ],
  [
    'shareChange',
    '建成占比净变化',
    '（末期建成像元数 − 首期建成像元数）÷ 三期共同有效像元数 × 100，单位为百分点。采用相同像元范围和分类。适用于相同街镇边界的跨期比较；净额掩盖增减抵消，不能推断征地的作用。',
    morphology + ' · Pontius et al. (2004), Detecting important categorical land changes',
  ],
  [
    'edge',
    '建成边缘密度',
    '首期建成与非建成相邻像元的公共边长 ÷ 有效面积，单位 m/ha。仅统计横、纵方向共同有效的内部边，每条计一次。适用于相同分辨率的街镇对比；斜向连接和行政区外边界不计入，结果受像元尺度影响。',
    morphology + ' · FRAGSTATS, Edge Density (ED)',
    'https://fragstats.org/index.php/fragstats-metrics/patch-based-metrics/area-and-edge-metrics/l4-edge-density',
  ],
  [
    'road',
    '路网密度',
    '面内车行道路总长度 ÷ 单元面积，单位 km/km²。投影后按单元裁切，累计线段长度。同一资料版本、道路分类和尺度下比较，平行车道和重复线可能抬高结果。零值也可能来自数据缺失。',
    morphology + ' · Boeing (2017), OSMnx, Computers, Environment and Urban Systems 65',
    'https://doi.org/10.1016/j.compenvurbsys.2017.05.004',
  ],
  [
    'junction',
    '路口密度',
    '面内道路共节点数 ÷ 单元面积，单位 个/km²。按线顶点建立邻接关系，至少连接三个不同邻点才计数，面边界节点不计。街镇尺度的连通性代理量；未打断的几何交叉不自动算路口，复杂路口可能重复。',
    morphology + ' · Boeing (2017), OSMnx',
    'https://doi.org/10.1016/j.compenvurbsys.2017.05.004',
  ],
  [
    'distance',
    '距国省道',
    '单元代表点到最近国省道线的最短投影距离 ÷ 1000，单位 km。优先用面内质心，否则取面内代表点。候选道路包含研究区外可用道路。街镇尺度的区位代理量，非出行时间，代表点及路网边界影响结果。',
    morphology + ' · OGC Simple Features, Distance',
  ],
  [
    'maup',
    'MAUP · 可变空间单元问题',
    '改变统计尺度或同尺度下的分区边界，都可能改变样本分布与相关关系。建议保持指标时间和分母一致，对村与街镇尺度分别计算并检查匹配率。分位切点变化本身不能验证 MAUP。',
    'Openshaw (1984), The Modifiable Areal Unit Problem, CATMOG 38',
  ],
  [
    'bins',
    '分箱敏感性与小样本',
    '城市形态轴将零值单列，正值排序按分位取切点，重复切点合并。三分位与四分位的同名格不必具有相同成员。按编码跟踪组员，先固定成员比较均值与中位数。n 小于阈值只作预警。',
    'GeoCSV · flowEngine.ts；Esri, Data classification methods',
    'https://pro.arcgis.com/en/pro-app/2.9/help/mapping/layer-properties/data-classification-methods.htm',
  ],
  [
    'moran',
    '空间统计 · Moran 与 LISA',
    '全局 Moran I 衡量空间自相关，局部统计量描述聚集和离群。应报告空间权重、孤岛处理、置换次数与多重检验方法。局部聚集不构成因果证据。当前卡片不代表已执行空间检验。',
    'Anselin (1995), Local Indicators of Spatial Association；PySAL esda',
    'https://pysal.org/esda/v2.9.0/source/generated/esda.Moran_Local.html',
  ],
];
