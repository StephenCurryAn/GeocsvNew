import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adjustPlan, updateSteps, candidates } from '../src/features/research/guide/guideData.ts';
test('edits replace raster periods, keep both sources and recheck correlation eligibility', () => {
  let p = { domain: 'custom', title: '手动标题', roles: [], steps: [] };
  for (const s of ['eventMatch', 'first', 'correlation']) p = updateSteps(p, s, true);
  assert.deepEqual(
    p.steps.map((s) => s.id),
    ['eventMatch', 'audit', 'first', 'join', 'correlation'],
  );
  p = updateSteps(p, 'change', true);
  assert.deepEqual(
    p.roles.map((r) => r.id),
    ['areas', 'eventTable', 'firstGrid', 'lastGrid'],
  );
  assert.deepEqual(
    p.design.metrics.map((m) => m.field),
    ['分类占比变化', '事件关联密度'],
  );
  assert.equal(p.title, '手动标题');
  p = updateSteps(p, 'change', false);
  assert.match(p.design.blockers.join(), /第二个/);
  assert.ok(!p.steps.some((s) => s.id === 'join'));
  assert.deepEqual(updateSteps(p, 'correlation', false).design.blockers, []);
});
test('library matches only user imports of the correct kind and ranks named areas first', () => {
  const assets = [
    { kind: 'raster', name: '2020.tif', fields: [] },
    { kind: 'raster', name: '南京2023.tif', fields: [] },
    { kind: 'raster', name: '内置', builtin: true, fields: [] },
    { kind: 'boundary', name: '南京边界', fields: ['code'] },
  ];
  assert.deepEqual(
    candidates(assets, 'firstGrid', '南京市').map((a) => a.name),
    ['南京2023.tif', '2020.tif'],
  );
  assert.deepEqual(candidates(assets, 'eventTable'), []);
});

test('path and ledger controls edit the plan without mutating history or a custom title', () => {
  let p = { domain: 'custom', title: '手动标题', roles: [], steps: [] };
  for (const step of ['eventMatch', 'change', 'correlation']) p = updateSteps(p, step, true);
  p.design.intent.period = '2018–2023';
  const first = adjustPlan(p, 'first');
  assert.equal(first.design.intent.period, '');
  assert.equal(
    first.roles.some((r) => r.id === 'lastGrid'),
    false,
  );
  for (const [key, unit] of [
    ['batch', '批/100 km²'],
    ['records', '条'],
    ['total', '批'],
  ]) {
    const changed = adjustPlan(first, key);
    assert.equal(changed.title, p.title);
    assert.equal(changed.design.metrics[1].unit, unit);
    assert.equal(changed.design.intent.measure, key);
  }
  assert.equal(p.design.intent.measure, 'batch');
  assert.equal(p.design.intent.period, '2018–2023');
});
