const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ruleGuide, validateGuide } = require('../src/modules/research/guide');

test('generic scale comparison requires event matching and parent boundaries', () => {
  const plan = ruleGuide('上卷去重与双尺度相关对照');
  const enabled = plan.steps.filter((s) => s.enabled).map((s) => s.id);
  for (const id of ['eventMatch', 'rollup', 'audit', 'scaleCompare']) assert.ok(enabled.includes(id), id);
  for (const id of ['areas', 'eventTable', 'parentAreas'])
    assert.ok(
      plan.roles.some((r) => r.id === id),
      id,
    );
  assert.doesNotThrow(() => validateGuide(plan));
  assert.throws(() => validateGuide({ ...plan, roles: plan.roles.filter((r) => r.id !== 'parentAreas') }));
  assert.throws(() => validateGuide({ ...plan, steps: plan.steps.filter((s) => s.id !== 'rollup') }));
  assert.throws(() => validateGuide({ ...plan, steps: plan.steps.filter((s) => s.id !== 'eventMatch') }));
});
