const test = require('node:test');
const assert = require('node:assert/strict');
const { ruleIntent, planIntent, validIntent } = require('../src/modules/research/copilotIntent');
const current = { k: 3, stat: 'mean', row: 'base', col: 'edge', metric: 'shareChange' };

test('branch parameters and exclusion are combined', () => {
  assert.deepEqual(ruleIntent('排除路网密度低于 1，再用中位数算一次'), {
    action: 'branch',
    filter: { field: 'road', op: 'gte', value: 1 },
    patch: { stat: 'median' },
  });
  assert.deepEqual(ruleIntent('去掉无路网的街镇'), {
    action: 'branch',
    filter: { field: 'road', op: 'gt', value: 0 },
  });
  assert.deepEqual(ruleIntent('把路网密度下限改成 2'), {
    action: 'branch',
    filter: { field: 'road', op: 'gte', value: 2 },
  });
});
test('follow-up controls and read-only actions', () => {
  assert.deepEqual(ruleIntent('恢复全部样本'), { action: 'branch', clearFilters: true });
  assert.deepEqual(ruleIntent('基于 A 改为四分位'), { action: 'branch', base: 'A', patch: { k: 4 } });
  assert.deepEqual(ruleIntent('诊断阈值改成 5'), { action: 'branch', min: 5 });
  assert.deepEqual(ruleIntent('对比 A 和 B'), { action: 'compare', base: 'A', other: 'B' });
  assert.deepEqual(ruleIntent('解释前后差异'), { action: 'explain' });
  assert.deepEqual(ruleIntent('找出最高组'), { action: 'top' });
});
test('unsupported inputs and invalid model output are rejected', async () => {
  for (const q of ['预测 2030 年人口', '比较 2020 年', '因果分析']) {
    await assert.rejects(planIntent(q, current, 'local'));
  }
  assert.equal(
    validIntent({ action: 'branch', filter: { field: 'road', op: 'gte', value: Infinity } }),
    false,
  );
  assert.equal(validIntent({ action: 'branch', patch: { row: 'base', col: 'base' } }), false);
  assert.equal(validIntent({ action: 'branch', patch: { stat: 'median' }, sql: 'select' }), false);
  assert.equal(validIntent({ action: 'compare', patch: { k: 4 } }), false);
  assert.deepEqual(await planIntent('改用中位数', current, 'local'), {
    intent: { action: 'branch', patch: { stat: 'median' } },
    source: 'rules',
  });
});

test('compound filters cannot be partially interpreted', async () => {
  for (const q of ['排除路网低于1且建成占比高于5', '路网密度高于1并低于5']) {
    await assert.rejects(planIntent(q, current, 'local'));
  }
});

const { semanticAvailable, semanticIntent } = require('../src/modules/research/copilotSemantic');
test(
  'local BGE retrieves paraphrases and rejects unsupported requests',
  { skip: !semanticAvailable() },
  async () => {
    assert.deepEqual(await semanticIntent('把这些镇按样本数量尽量平分成四组'), {
      action: 'branch',
      patch: { k: 4 },
    });
    assert.deepEqual(await semanticIntent('极端值影响太大，换个稳健的统计量'), {
      action: 'branch',
      patch: { stat: 'median' },
    });
    assert.deepEqual(await semanticIntent('哪些组表现最突出'), { action: 'top' });
    assert.equal(await semanticIntent('预测人口增长'), null);
    assert.equal(await semanticIntent('排除路网低于1且建成占比高于5'), null);
  },
);

test('workflow questions use the same number of groups as the editor', async () => {
  assert.equal(ruleIntent('改成五分位').patch.k, 5);
  assert.equal(
    (
      await planIntent('改成10档', current, 'local', [
        { key: 'extra_aaaaaaaaaaaaaaaa', type: 'number', label: '点位数' },
      ])
    ).intent.patch.k,
    10,
  );
  assert.equal(ruleIntent('改用最大值').patch.stat, 'max');
  assert.throws(() => ruleIntent('改成11档'));
  assert.throws(() => ruleIntent('改成五分位或六分位'));
});

test('advanced classification requests create validated branch parameters', async () => {
  for (const [phrase, method] of [
    ['改用自然断点', 'jenks'],
    ['按标准差分级', 'stddev'],
    ['换成头尾断裂', 'headtail'],
    ['改为等距', 'equal'],
  ]) {
    const intent = ruleIntent(phrase);
    assert.deepEqual(intent.patch.rowBins, { method });
    assert.deepEqual(intent.patch.colBins, { method });
  }
  const result = await planIntent('改用自然断点', current, 'local', [
    { key: 'extra_aaaaaaaaaaaaaaaa', type: 'number', label: '点位数' },
  ]);
  assert.equal(result.intent.patch.rowBins.method, 'jenks');
  assert.throws(() => ruleIntent('改成自然断点或标准差'));
});
