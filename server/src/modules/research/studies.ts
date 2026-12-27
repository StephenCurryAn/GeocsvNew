import { formExample } from './shared/formArchive';
import type { Pool } from 'pg';
// This edition is pinned to local Session 18 runs. Do not replace missing studies with synthetic data.
const versions = {
  form: formExample,
  town: 'f05cdc0e-931c-4790-be02-57626346d525',
  matched: '6ca4ef25-755f-4db5-be15-bc328c553f64',
  village: 'ccc45881-2b4d-4e1c-8cd8-8456eb76abbd',
  raw: '81687f03-d0fb-4793-921b-59f2caf3a120',
  bh: '03d824e8-bfca-4598-8db3-5a51b0ce7afd',
  all: 'f1a40755-c912-4d52-ae78-07ac01c4629a',
  street: '1e0c0be1-13f0-4416-a626-c2b60df2b69c',
  pairs: 'c4a68363-aaa0-4dcd-87dd-53c03503ddc9',
};
export const publicRuns = Object.values(versions);
type Key = keyof typeof versions;
export async function installStudies(pool: Pool) {
  const missing = new Set(['weifang', 'chicago']);
  for (const x of (await pool.query('select slug from geocsv_story_apps where builtin')).rows)
    missing.delete(x.slug);
  if (!missing.size) return;
  const { rows } = await pool.query(
    `select r.id,r.binding->'fields' as fields,f.graph,f.outputs,(select count(*)::int from geocsv_research_units u where u.run_id=r.id) as n from geocsv_research_runs r join geocsv_research_flows f on f.run_id=r.id where r.id=ANY($1::uuid[]) and status='succeeded'`,
    [Object.values(versions)],
  );
  const runs = new Map(rows.map((r) => [r.id, r]));
  function shot(
    key: Key,
    branch: string,
    code: string,
    center: number[],
    zoom: number,
    pitch = 0,
    bearing = 0,
  ) {
    const run = versions[key],
      r = runs.get(run);
    const plan = r.graph?.nodes.find((x: { id: string }) => x.id === branch)?.params,
      artifact = r.outputs?.[branch]?.id;
    if (!plan || !artifact) throw Error('缺少可复核的节点结果 ' + key + ' ' + branch);
    const lisa = branch.startsWith('lisa'),
      form = key === 'form',
      chi = ['all', 'street', 'pairs'].includes(key);
    const color =
      lisa || form ? plan.metric : r.fields.find((f: { label: string }) => f.label === '批次密度').key;
    return {
      run,
      n: r.n,
      branch,
      artifact,
      plan,
      code,
      topicKey: lisa ? plan.row : '',
      active: true,
      brush: [],
      camera: { center, zoom, pitch, bearing },
      view: {
        solid: pitch !== 0,
        color,
        height: chi ? color : 'base',
        baseMap: true,
        labels: true,
        lift: form ? 83 : 52,
        palette: form ? 'sea' : 'ember',
        units: true,
        ...(!form ? { grading: { k: 5, method: 'quantile', zero: true } } : {}),
      },
    };
  }
  const add = (slug: string, title: string, region: string, chapters: unknown[]) =>
    pool.query(
      'insert into geocsv_story_apps(slug,title,region,chapters,builtin) values($1,$2,$3,$4,true) on conflict do nothing',
      [slug, title, region, JSON.stringify(chapters)],
    );
  if (
    missing.has('weifang') &&
    (['form', 'town', 'matched', 'village', 'raw', 'bh'] as Key[]).every(
      (k) => runs.get(versions[k])?.n === (['form', 'town', 'matched'].includes(k) ? 122 : 9343),
    )
  ) {
    const docs = (
      await pool.query(
        `select id,title,source,codes,jsonb_array_length(pages) as count,1 as page,true as pdf,true as scene from research_documents where run_id=$1 and original is not null and '370783001250'=any(codes) and (title like '%wf12_0.pdf' or title like '%wf12_1.pdf') order by title asc`,
        [versions.village],
      )
    ).rows;
    const town = '370783001',
      dong = '370783001250',
      v = '370702006045';
    if (docs.length === 2)
      await add('weifang', '多尺度城市形态与土地征收', '山东 · 潍坊市', [
        {
          kind: 'form',
          title: '五年变化与分组敏感性',
          text: '高度表示基期建成占比，颜色表示 2018 至 2023 年的净变化。柳山镇在三分位下单独成组，改为四分位后，同组均值明显回落。',
          snapshot: shot('form', 'pivot0', '370724113', [119.12, 36.3], 7.92, 48, -20),
          alternative: shot('form', 'pivot1', '370724113', [119.12, 36.3], 7.92, 48, -20),
        },
        {
          kind: 'bias',
          title: '落村样本改变了相关性',
          text: '固定 122 个街镇，右图只保留能匹配到村居的记录。漏配批次更多涉及高路网街镇，解读相关性时需考虑样本选择。',
          snapshot: shot('town', 'pivot0', town, [119.12, 36.5], 7.35),
          peer: shot('matched', 'pivot0', town, [119.12, 36.5], 7.35),
        },
        {
          kind: 'area',
          title: '少量面积承载多数关联',
          text: '金色边界标出高路网、高建成组。同一批次可能涉及多个村居，关联次数与跨村去重批次数回答不同问题。',
          snapshot: shot('village', 'pivot0', dong, [119.05, 36.39], 8.04, 44, -11),
        },
        {
          kind: 'correction',
          title: '全局集聚与局部显著性',
          text: '同一组置换检验，左图为探索结果，右图控制多重检验。全局自相关显著，校正后没有村居达到局部显著阈值。',
          snapshot: shot('raw', 'lisa4', v, [119.1, 36.5], 7.35),
          peer: shot('bh', 'lisa3', v, [119.1, 36.5], 7.35),
        },
        {
          kind: 'proof',
          title: '东七村的两份面积口径',
          text: '补偿公告只涉及东七村，批复覆盖多个村。两份文件均为 2022 年，仅作空间关联核查，不能证明 2020 年发生了对应征收。',
          docs,
          snapshot: shot('village', 'pivot0', dong, [118.7722, 36.8427], 11.95, 0, 0),
        },
      ]);
  }
  if (
    missing.has('chicago') &&
    (['all', 'street', 'pairs'] as Key[]).every((k) => runs.get(versions[k])?.n === 77)
  ) {
    const city = [-87.68, 41.83],
      core = [-87.665, 41.917];
    const street = shot('pairs', 'lisa18', '7', core, 10.52),
      alley = shot('pairs', 'lisa19', '7', core, 10.52);
    await add('chicago', '311 城市服务请求的空间热点', '美国 · 芝加哥', [
      {
        kind: 'total',
        title: '先看全部服务请求',
        text: '汇总所有类型后，社区间的请求量差异很大。全局检验没有发现显著的空间自相关。',
        snapshot: shot('all', 'lisa10', '76', city, 9.67, 38, -14),
      },
      {
        kind: 'street',
        title: '街道坑洞集中在四个社区',
        text: '单独提取街道坑洞投诉，核心区出现相邻的高值社区。红色表示经多重检验校正后仍显著的高–高集聚。',
        snapshot: shot('street', 'lisa18', '24', [-87.66, 41.9], 10.78, 0, 0),
      },
      {
        kind: 'compare',
        title: '两类投诉的共同热点',
        text: '两侧都比较高–高集聚。Lincoln Park 在两种口径下均为热点，巷道热点还包括 Logan Square 和 Lincoln Square。',
        snapshot: street,
        peer: alley,
      },
      {
        kind: 'corr',
        title: '街道与巷道是否同步？',
        text: '两类投诉总体同向变化，局部热点仍有差异。优先核查重叠社区，再按道路类型分配巡检。投诉量受人口和报告习惯影响。',
        snapshot: {
          ...street,
          topicKey: '',
          camera: { center: city, zoom: 9.55, pitch: 44, bearing: -23 },
          view: { ...street.view, solid: true, height: alley.plan.metric },
        },
        y: alley.plan.metric,
      },
    ]);
  }
}
