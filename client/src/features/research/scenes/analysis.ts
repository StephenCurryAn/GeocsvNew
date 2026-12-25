import {
  fieldInfo,
  groupValue,
  pivot,
  scale,
  statLabels,
  summaryUnit,
  type Unit,
  type DataField,
} from '../pivot';
import { correlations, paired } from '../scatter';
import { study, getJson } from '../studyData';
import type { Chapter, Shot } from './model';
import { lisaColors } from '../regions/lisaColors';
export const num = (n: number, places = 0) =>
  n.toLocaleString('zh-CN', { maximumFractionDigits: places, minimumFractionDigits: places });
const fmt = (n: number | null | undefined, p: number) => (n == null ? '—' : num(n, p));
function lineage(schema: DataField[], key: string, seen = new Set<string>()): string[] {
  if (seen.has(key)) return [];
  seen.add(key);
  const f = schema.find((f) => f.key === key),
    o = f?.origin;
  if (!o) return [fieldInfo(key, schema)[0]];
  return [
    [
      f?.label,
      'v' + o.version,
      o.kind,
      o.title,
      o.category,
      o.expression,
      o.study,
      o.digest,
      o.from,
      o.parent,
    ]
      .filter(Boolean)
      .join(' · '),
    ...(o.inputs ?? []).flatMap((k) => lineage(schema, k, seen)),
  ];
}
export async function plate(s: Shot) {
  const { pack, run } = await study(s.run);
  const schema = run.binding?.fields ?? [],
    p = s.plan,
    field = (k: string) => fieldInfo(k, schema)[0];
  const selected = new Set(s.codes),
    rows = s.codes ? pack.rows.filter((r) => selected.has(r.code)) : pack.rows;
  const focus = pack.rows.find((r) => r.code === s.code);
  if (!focus || rows.length !== s.n) throw Error('单元与发布快照不一致');
  const grid = pivot(rows, p);
  const list = rows.includes(focus) ? grid.cell(focus).list : [];
  const cluster = schema.find((f) => f.key === s.topicKey),
    o = cluster?.origin;
  const topic = o
    ? {
        label: o.title ?? cluster!.label,
        clusters: Object.fromEntries(pack.rows.map((u) => [u.code, String(u[cluster!.key as keyof Unit])])),
        I: o.globalI,
        p: o.globalP,
        correction: o.correction,
      }
    : undefined;
  const axis = [p.row, p.col].find((k) =>
    schema.some((f) => f.key === k && f.type === 'category' && (!s.topicKey || k === s.topicKey)),
  );
  const group = s.category && axis ? rows.filter((r) => String(r[axis]) === s.category) : list;
  const value = groupValue(group, rows, p.metric, p.stat);
  const base = scale(pack.rows, s.view);
  const hh = rows.filter((u) => topic?.clusters[u.code] === 'HH');
  const legend = topic
    ? Object.keys(lisaColors)
        .filter((k) => rows.some((r) => topic.clusters[r.code] === k))
        .map((k) => [lisaColors[k], k + ' ' + num(rows.filter((r) => topic.clusters[r.code] === k).length)])
    : base.colors.map((color, i) => [
        color,
        s.view.color === 'shareChange' && !s.view.grading
          ? ['< 0', '0', '≤ 1', '≤ 2', '≤ 4', '> 4'][i]
          : i < base.cuts.length
            ? '≤ ' + num(base.cuts[i], 2)
            : base.cuts.length
              ? '> ' + num(base.cuts.at(-1)!, 2)
              : '全部',
      ]);
  const tags = topic ? o?.title + ' · LISA' : field(s.view.color) + ' ' + fieldInfo(s.view.color, schema)[1];
  const method = [
    run.binding?.title ?? '潍坊市 · 建成空间形态',
    'n = ' + num(rows.length) + ' · ' + focus.name + ' · ' + s.code,
    field(p.row) + ' × ' + field(p.col) + ' · ' + field(p.metric) + ' · ' + statLabels[p.stat],
    ...(
      [
        ['行', grid.y.cuts, p.rowBins],
        ['列', grid.x.cuts, p.colBins],
      ] as const
    ).flatMap(([name, cuts, b]) =>
      cuts.length ? [name + '切点 · ' + (b?.method ?? 'quantile') + ' · ' + cuts.join(' / ')] : [],
    ),
    topic
      ? o?.options?.contiguity +
        ' · ' +
        o?.options?.permutations +
        ' 次 · seed ' +
        o?.options?.seed +
        ' · ' +
        (o?.correction === 'bh' ? 'BH' : '未校正') +
        ' · α ' +
        o?.alpha +
        ' · I ' +
        fmt(o?.globalI, 4) +
        ' · p ' +
        fmt(o?.globalP, 4)
      : '设色 · ' +
        field(s.view.color) +
        ' · ' +
        (s.view.grading?.method ?? (s.view.color === 'shareChange' ? '固定阈值' : 'quantile')) +
        ' · ' +
        base.cuts.join(' / '),
    ...(s.view.solid ? ['高度 · ' + field(s.view.height)] : []),
    ...(run.binding?.reference
      ? ['台账 wf.csv · ' + run.binding.year + ' 年，2018 年建成占比 · OSM 2025 年路网 · 参考面积跨期复用']
      : !run.binding
        ? ['Esri Land Cover · 2018 / 2020 / 2023 · OSM 2025 年路网']
        : []),
    '运行 ' + s.run,
    '分支 ' + s.branch + ' · ' + (s.artifact ?? '快照'),
    ...[
      ...new Set(
        [p.metric, p.row, p.col, s.view.height, s.view.color, s.topicKey].filter(
          (k): k is string => !!k && k !== '__all',
        ),
      ),
    ].flatMap((k) => lineage(schema, k)),
  ];
  return {
    s,
    pack,
    schema,
    rows,
    focus,
    topic,
    method,
    group,
    selected,
    hh,
    value,
    legend,
    tags,
    field,
    unit: summaryUnit(p.stat, fieldInfo(p.metric, schema)[1]),
  };
}
export type Plate = Awaited<ReturnType<typeof plate>>;
type Report = {
  bias: { highMissed: number; highLinked: number };
  events: number;
  linked: number;
  compare: { scale: string; spearman: number; links: number }[];
};
export async function chapter(c: Chapter) {
  const [a, b, alt] = await Promise.all([
    plate(c.snapshot),
    c.peer ? plate(c.peer) : undefined,
    c.alternative ? plate(c.alternative) : undefined,
  ]);
  const facts: string[][] = [],
    lines: string[] = [],
    titles: string[] = [];
  const insight = (k: string, v: string) => facts.push([k, v]);
  const sum = (p: Plate) => p.rows.reduce((n, r) => n + Number(r[p.s.plan.metric]), 0);
  const cases = (p: Plate) => [...p.hh.map((r) => r.name)].join(' · ');
  let points: ReturnType<typeof paired> = [];
  switch (c.kind) {
    case 'form':
      for (const [name, v] of [
        ['三分位', a],
        ['四分位', alt!],
      ] as const)
        insight(name + ' · n = ' + v.group.length, '+' + num(v.value, 2) + ' 个百分点');
      lines.push('柳山镇所在组的建成占比净变化均值，单位为百分点。');
      break;
    case 'bias': {
      const report = await getJson<Report>(
        '/api/research/regions/projects/' + a.s.run + '/audit/' + a.s.plan.metric,
      );
      const { events, linked, bias } = report;
      for (const [i, side] of [a, b!].entries()) {
        const row = report.compare[i];
        titles.push(i ? '仅落村记录' : '街镇全量');
        insight(titles[i] + ' · ' + sum(side) + ' 次', 'ρ ' + num(row.spearman, 3));
      }
      insight('未落村批次涉及高路网街镇', num((bias.highMissed * 100) / (events - linked), 1) + '%');
      lines.push(
        '未落村 ' +
          bias.highMissed +
          ' / ' +
          (events - linked) +
          ' 批，已落村 ' +
          bias.highLinked +
          ' / ' +
          linked +
          ' 批。两项密度共用面积分母。',
      );
      break;
    }
    case 'area': {
      const metric = a.s.plan.metric;
      const v = (s: 'weightedDensity' | 'areaShare' | 'linkShare' | 'distinctEvents') =>
        groupValue(a.group, a.rows, metric, s);
      insight('参考面积份额', num(v('areaShare'), 2) + '%');
      insight('村批关联份额', num(v('linkShare'), 2) + '%');
      insight('每 100 km² 关联', num(v('weightedDensity'), 2) + ' 次');
      const rho = correlations(paired(a.rows, 'road', a.s.view.color)).spearman;
      lines.push(
        num(a.group.length) + ' 个村居 · ' + a.value + ' 次关联 · ' + v('distinctEvents') + ' 批',
        '全体村居路网与批次密度 ρ = ' + fmt(rho, 3) + '。无关联不代表未征地。',
      );
      break;
    }
    case 'correction':
      titles.push('未校正', 'BH 校正');
      insight('全局 Moran’s I', fmt(a.topic?.I, 4));
      insight('全局伪 p', fmt(a.topic?.p, 4));
      insight('未校正 HH', num(a.hh.length));
      insight(
        '校正后显著',
        num(b!.rows.filter((r) => ['HH', 'LL', 'HL', 'LH'].includes(b!.topic!.clusters[r.code])).length),
      );
      lines.push('Queen 邻接 · 9,999 次置换 · α = 0.05');
      break;
    case 'proof':
      insight('东七村公告', '1.6439 ha');
      insight('多村整批批复', '2.8619 ha');
      lines.push('寿光市 · 圣城街道 · 东七村', '寿征补公告〔2022〕23 号 / 鲁政土字G〔2022〕73 号');
      break;
    case 'total':
    case 'street':
      insight(c.kind === 'total' ? '全部请求' : '街道坑洞投诉', num(sum(a)) + ' 条');
      insight('全局 Moran’s I', fmt(a.topic?.I, 4));
      insight('全局伪 p', fmt(a.topic?.p, 4));
      lines.push(
        'Queen · ' +
          num(a.schema.find((f) => f.key === a.s.topicKey)!.origin!.options!.permutations) +
          ' 次置换 · BH 0.05',
      );
      if (a.hh.length) lines.push('HH　' + cases(a));
      break;
    case 'compare': {
      titles.push('街道坑洞', '巷道坑洞');
      for (const [i, p] of [a, b!].entries())
        insight(titles[i] + ' · ' + num(sum(p)) + ' 条', 'I ' + fmt(p.topic?.I, 4));
      const l = new Set(a.hh.map((u) => u.code)),
        r = new Set(b!.hh.map((u) => u.code));
      lines.push(
        ...[
          a.hh.filter((u) => r.has(u.code)),
          a.hh.filter((u) => !r.has(u.code)),
          b!.hh.filter((u) => !l.has(u.code)),
        ].map(
          (xs, i) =>
            ['共有', '仅街道', '仅巷道'][i] + ' ' + xs.length + '　' + xs.map((x) => x.name).join(' · '),
        ),
      );
      break;
    }
    case 'corr': {
      points = paired(a.rows, a.s.plan.metric, c.y!);
      const corr = correlations(points);
      insight('Pearson r', fmt(corr.pearson, 3));
      insight('Spearman ρ', fmt(corr.spearman, 3));
      lines.push('横轴 · 街道坑洞　纵轴 · 巷道坑洞');
      break;
    }
    default:
      for (const p of b ? [a, b] : [a]) {
        const tag = p.field(p.s.plan.metric) + ' · ' + statLabels[p.s.plan.stat];
        titles.push(tag);
        insight(
          tag + ' · n=' + num(p.group.length),
          Number.isFinite(p.value) ? num(p.value, Number.isInteger(p.value) ? 0 : 2) + ' ' + p.unit : '—',
        );
        if (p.topic) lines.push(p.tags + ' · I ' + fmt(p.topic.I, 4) + ' · p ' + fmt(p.topic.p, 4));
      }
  }
  return { c, a, b, alt, facts, lines, titles, points };
}
export type Content = Awaited<ReturnType<typeof chapter>>;
