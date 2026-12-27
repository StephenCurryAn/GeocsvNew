const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ruleGuide, validateGuide } = require('../src/modules/research/guide');
const q = '你好，我想知道六安市的气温、降雨和空气质量之间有没有什么关系';
test('use observed variables, not an unrelated spatial source from an incomplete proposal', () => {
  for (const proposal of [
    undefined,
    { variables: ['假设指标', '气温'], steps: ['first', 'density', 'eventMatch', 'correlation'] },
  ]) {
    const p = ruleGuide(q, undefined, proposal);
    assert.deepEqual(p.table.variables, ['气温', '降雨', '空气质量']);
    assert.equal(p.design.intent.region, '六安市');
    assert.deepEqual(
      p.roles.map((r) => r.id),
      ['observations'],
    );
    assert.equal(p.table.pairs.length, 3);
    assert.doesNotMatch(p.design.goal, /街道|待确认指标/);
    assert.deepEqual(validateGuide(p).table, p.table);
  }
  const other = ruleGuide('人均收入、消费额与用电量的关系');
  assert.deepEqual(other.table.variables, ['人均收入', '消费额', '用电量']);
  const model = ruleGuide('光照强度越高，产量是否也越高，二者有关吗？', undefined, {
    variables: ['光照强度', '产量'],
    steps: ['correlation'],
  });
  assert.deepEqual(model.table.variables, ['光照强度', '产量']);
});
test('step preferences survive follow-up, unsupported methods and forged roles never run', () => {
  const p = ruleGuide(q);
  p.table.pairs = ['1-2'];
  p.table.methods = ['spearman'];
  const next = ruleGuide('按天看2024年', validateGuide(p, true));
  assert.deepEqual(next.table, p.table);
  assert.equal(next.design.intent.scale, '按天');
  assert.equal(next.design.intent.period, '2024 年');
  for (const bad of [
    { methods: ['pearson', 'invalid'] },
    { pairs: ['3-4'] },
    { variables: ['a', 'a'] },
    { pairs: [] },
    { methods: [] },
  ]) {
    assert.throws(() => validateGuide({ ...p, table: { ...p.table, ...bad } }));
  }
  assert.throws(() => validateGuide({ ...p, roles: [{ id: 'areas' }] }));
  assert.equal(ruleGuide('研究南京市的征地与建成区的关系', next).table, undefined);
  assert.equal(ruleGuide('你好', undefined, { steps: ['count', 'density', 'first'] }).steps.length, 0);
});

test('editing a variable preserves existing comparisons and changes the current explanation', () => {
  const p = ruleGuide(q);
  p.table.pairs = ['1-2'];
  p.table.methods = ['spearman'];
  const extra = ruleGuide('再加相对湿度', validateGuide(p, true));
  assert.deepEqual(extra.table.variables, ['气温', '降雨', '空气质量', '相对湿度']);
  assert.deepEqual(extra.table.pairs, ['1-2', '0-3', '1-3', '2-3']);
  const changed = ruleGuide('把空气质量换成AQI', validateGuide(extra, true));
  assert.deepEqual(changed.table.variables, ['气温', '降雨', 'AQI', '相对湿度']);
  assert.deepEqual(changed.table.methods, ['spearman']);
  assert.match(changed.design.answer, /AQI/);
  assert.doesNotMatch(changed.title, /空气质量/);
  assert.deepEqual(ruleGuide('相对湿度与能见度的关系').table.variables, ['相对湿度', '能见度']);
});

test('a measured column in a CSV does not require rebuilding a spatial layer', () => {
  const p = ruleGuide('CSV 中的道路密度和房价的关系');
  assert.deepEqual(p.table.variables, ['道路密度', '房价']);
  assert.deepEqual(
    validateGuide(p).roles.map((r) => r.id),
    ['observations'],
  );
});

test('conditions stay synchronized through source questions, corrections and uncertainty', () => {
  for (const city of ['六安市', '海口市']) {
    const start = ruleGuide(q.replace('六安市', city));
    start.table.pairs = ['0-2', '1-2'];
    start.table.methods = ['spearman'];
    const next = ruleGuide(
      '按天、' + city + '城区、2022全年、日均PM2.5，数据来源有哪些？',
      validateGuide(start, true),
      { scale: '乡镇', region: city, answer: '收到' },
    );
    const checked = validateGuide(next);
    assert.equal(checked.design.intent.region, city + '城区');
    assert.equal(checked.design.intent.scale, '按天');
    assert.equal(checked.design.intent.period, '2022 年');
    assert.deepEqual(checked.design.questions, []);
    assert.deepEqual(checked.table.variables, ['气温', '降雨', '日均PM2.5']);
    const fixed = ruleGuide('更正为2023年，按月，全市，改用月均PM10', checked);
    assert.equal(fixed.design.intent.region, city);
    assert.equal(fixed.design.intent.period, '2023 年');
    assert.equal(fixed.design.intent.scale, '按月');
    assert.deepEqual(fixed.table.pairs, start.table.pairs);
    assert.equal(fixed.table.variables[2], '月均PM10');
    const maybe = ruleGuide('年份还没定', fixed);
    assert.throws(() => validateGuide(maybe), /不确定/);
    const confirmed = ruleGuide('改为2021年', validateGuide(maybe, true));
    assert.deepEqual(validateGuide(confirmed).design.questions, []);
  }
});

test('older conversations recover missing table conditions without modifying the choices', () => {
  const { restoreTableScope } = require('../src/modules/research/tableScope');
  const plan = ruleGuide(q);
  plan.table.methods = ['spearman'];
  delete plan.design.intent.uncertain;
  const turns = [
    { question: q, plan },
    { question: '按天、六安市城区、2022全年、日均PM2.5，哪里下载？', plan },
  ];
  restoreTableScope(turns);
  assert.deepEqual(turns[1].plan.design.questions, []);
  assert.deepEqual(turns[1].plan.table.methods, ['spearman']);
  assert.equal(turns[1].plan.table.variables[2], '日均PM2.5');
  assert.equal(turns[0].plan.table.variables[2], '空气质量');
});
