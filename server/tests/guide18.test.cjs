const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ruleGuide, validateGuide } = require('../src/modules/research/guide');

test('Chicago alternatives retain distinct event definitions', () => {
  const p = ruleGuide('比较芝加哥街道与巷道坑洞热点');
  assert.equal(p.domain, 'chicago');
  assert.doesNotThrow(() => validateGuide(ruleGuide('芝加哥 311 道路坑洞投诉有哪些空间热点？')));
  assert.equal(ruleGuide('芝加哥311其他诉求').domain, 'custom');
  assert.equal(ruleGuide('潍坊医院与路网密度').domain, 'custom');
  assert.equal(ruleGuide('潍坊 2022 年征地').year, 2022);
  assert.deepEqual(
    p.alternatives.map((a) => a.n),
    [6453, 637, 7090],
  );
  assert.deepEqual(validateGuide({ ...p, selection: ['street', 'alley'] }).selection, ['street', 'alley']);
  assert.throws(() => validateGuide({ ...p, selection: ['unknown'] }));
});
test('Weifang requires a supported subject and exposes three scales', () => {
  const p = ruleGuide('潍坊征地与路网形态双尺度');
  assert.equal(p.domain, 'weifang');
  assert.deepEqual(p.selection, ['town', 'matched', 'village']);
  assert.equal(ruleGuide('潍坊医院每万人数量').domain, 'custom');
  assert.equal(ruleGuide('其他城市征地记录').domain, 'custom');
});
test('facility density does not imply a road network', () => {
  const p = ruleGuide('陌生城市各街道医疗设施密度与路网关系');
  assert.equal(p.domain, 'custom');
  assert.deepEqual(
    p.roles.map((r) => r.id),
    ['areas', 'points', 'lines'],
  );
  assert.ok(p.steps.some((s) => s.id === 'correlation'));
  assert.ok(p.steps.some((s) => s.id === 'join'));
  assert.ok(!ruleGuide('按街道统计医疗设施密度').steps.some((s) => s.id === 'density'));
});
test('invalid or incomplete plans are rejected', () => {
  const p = ruleGuide('每万人医院数量与路网相关性');
  assert.doesNotThrow(() => validateGuide(p));
  assert.throws(() => validateGuide({ ...p, roles: p.roles.filter((r) => r.id !== 'population') }));
  assert.throws(() => validateGuide({ ...p, steps: [{ id: 'arbitrary', enabled: true }] }));
  assert.throws(() => validateGuide({ ...p, steps: [] }));
});
