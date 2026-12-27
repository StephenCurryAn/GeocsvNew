const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ruleGuide, validateGuide } = require('../src/modules/research/guide');
const question = '我想知道南京市的征地和建成区的关系';
const fields = (p) => p.design.metrics.map((m) => m.field);
const ids = (rows) => rows.map((x) => x.id);

test('known data dependencies survive a partial cloud proposal and a local fallback', () => {
  for (const suggestion of [
    undefined,
    { steps: ['correlation', 'eventMatch'], answer: '建议对比各单元。' },
    { steps: ['count', 'change', 'density', 'correlation'] },
  ]) {
    const p = ruleGuide(question, undefined, suggestion);
    assert.deepEqual(ids(p.roles), ['areas', 'eventTable', 'firstGrid']);
    assert.deepEqual(ids(p.steps), ['eventMatch', 'audit', 'first', 'join', 'correlation']);
    assert.deepEqual(fields(validateGuide(p)), ['基期分类占比', '事件关联密度']);
    assert.equal(p.design.intent.region, '南京市');
    assert.equal(p.design.paths.length, 2);
    assert.match(p.design.cautions.join(''), /共同分母/);
    assert.match(p.design.cautions.join(''), /漏配/);
    assert.throws(() => validateGuide({ ...p, steps: p.steps.filter((s) => s.id !== 'join') }));
    assert.throws(() => validateGuide({ ...p, roles: p.roles.filter((r) => r.id !== 'firstGrid') }));
  }
});
test('follow-ups preserve the city and pair through changed periods, units, event semantics and extra branches', () => {
  const p = ruleGuide('按街道，2018年和2023年，建成类编码为7，按记录计数', ruleGuide(question));
  assert.equal(p.design.intent.targetClass, '7');
  assert.equal(p.design.intent.period, '2018–2023 年');
  assert.match(p.design.goal, /南京市.*街道/);
  assert.deepEqual(fields(validateGuide(p)), ['分类占比变化', '命中记录']);
  assert.deepEqual(ids(p.roles), ['areas', 'eventTable', 'firstGrid', 'lastGrid']);
  const x = ruleGuide('改成单期，按批次去重，再加入路网密度', p);
  assert.deepEqual(fields(validateGuide(x)), ['基期分类占比', '事件关联密度', '线网密度']);
  assert.ok(!ids(x.roles).includes('lastGrid'));
  assert.equal(ruleGuide('换到扬州市', x).design.intent.region, '扬州市');
});
test('a single-year clarification removes the second raster even after a two-date plan', () => {
  const p = ruleGuide('我想看2020至2023年的变化，按街道统计。', ruleGuide(question));
  for (const q of ['只用2023年的建成区', '我只有 2023 年的建成区栅格', '仅看2023年']) {
    const next = ruleGuide(q, p, { steps: ['change', 'correlation'] });
    assert.equal(next.design.intent.period, '2023 年');
    assert.equal(next.design.intent.region, '南京市');
    assert.equal(next.design.intent.scale, '街道');
    assert.deepEqual(ids(next.roles), ['areas', 'eventTable', 'firstGrid']);
    assert.deepEqual(fields(validateGuide(next)), ['基期分类占比', '事件关联密度']);
    assert.match(next.title, /建成区占比与征地批次密度/);
  }
  assert.equal(ruleGuide('改成单期占比', p).design.intent.period, '');
  assert.ok(ids(ruleGuide('只用2020年和2023年', p).roles).includes('lastGrid'));
  assert.ok(ids(ruleGuide('为什么不只用2023年的建成区？', p).roles).includes('lastGrid'));
  assert.ok(ids(ruleGuide('只看2023年的征地台账', p).roles).includes('lastGrid'));
});

test('an alternative data question preserves the plan, but changing land cover clears its old class code', () => {
  const p = ruleGuide('建成类编码为7', ruleGuide(question));
  const table = ruleGuide('我只有建成区占比表，没有栅格怎么办？', p);
  assert.match(table.design.answer, /关联 CSV/);
  assert.deepEqual(table.steps, p.steps);
  assert.equal(table.design.intent.targetClass, '7');
  const green = ruleGuide('换成绿地', table);
  assert.equal(green.design.intent.targetClass, '');
  assert.equal(green.design.metrics[0].name, '绿地占比');
});

test('a conversational relationship question requests a pair, not just two map layers', () => {
  const p = ruleGuide('上海市医院的分布与路网密度有关吗？');
  assert.ok(ids(p.steps).includes('correlation'));
  assert.deepEqual(fields(validateGuide(p)), ['线网密度', '每百平方公里点位数']);
  assert.ok(!ids(ruleGuide('有关医院点位的空间自相关').steps).includes('correlation'));
});

test('area aggregation and incomplete correlations are visible but cannot run', () => {
  const p = ruleGuide('改为征地总面积', ruleGuide(question));
  assert.match(p.design.blockers.join(''), /分摊/);
  assert.throws(() => validateGuide(p), /汇总/);
  assert.doesNotThrow(() => validateGuide(ruleGuide('改用批次密度', p)));
  const incomplete = ruleGuide('征地与房价的关系');
  assert.throws(() => validateGuide(incomplete), /第二个/);
  assert.throws(() => validateGuide(ruleGuide('分析医院可达性')), /不支持/);
  assert.equal(ruleGuide('想做个研究').steps.length, 0);
});
test('unrelated studies use the appropriate geographic measures and units', () => {
  assert.deepEqual(fields(validateGuide(ruleGuide('苏州市河网密度与城市开发强度的关系'))), [
    '基期分类占比',
    '线网密度',
  ]);
  const education = ruleGuide('杭州市教育设施与人口分布是否匹配？');
  assert.deepEqual(fields(validateGuide(education)), ['人口', '点位数']);
  assert.deepEqual(fields(validateGuide(ruleGuide('改用每万人点位数', education))), ['每万人点位数']);
  assert.deepEqual(ids(ruleGuide('上海市医疗设施是否均衡').roles), ['areas', 'points']);
  assert.deepEqual(fields(validateGuide(ruleGuide('长三角城市群建设用地扩张的空间分异'))), ['分类占比变化']);
  assert.deepEqual(ids(ruleGuide('对医院做空间自相关').steps), ['count', 'lisa']);
  assert.equal(ruleGuide('潍坊市征地与建成区的关系').domain, 'custom');
});
test('asking for an explanation does not mutate a prior decision', () => {
  const p = ruleGuide('改用两期变化，按记录统计', ruleGuide(question));
  const next = ruleGuide('为什么不用单期，按批去重是什么意思？', p);
  assert.deepEqual(fields(next), fields(p));
  assert.deepEqual(next.steps, p.steps);
  assert.match(next.design.answer, /去重|计一次/);
  assert.throws(() => validateGuide(ruleGuide('我只有地名，没有区域编码', next)), /补齐编码/);
  assert.doesNotThrow(() => validateGuide(ruleGuide('已经补齐编码', ruleGuide('没有编码', next))));
});

test('regional matching cannot answer a parcel overlay question', () => {
  const p = ruleGuide('我想看征地地块是否落在建成区内部', ruleGuide(question));
  assert.throws(() => validateGuide(p), /逐地块叠加/);
  assert.throws(() => validateGuide(ruleGuide('按面积呢', ruleGuide(question))), /分摊/);
});
