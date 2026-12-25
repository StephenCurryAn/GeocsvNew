import { test } from 'node:test';
import assert from 'node:assert/strict';
import { categoryComparison } from '../src/features/research/flow/categoryCompare.ts';
import { updateSteps } from '../src/features/research/guide/guideData.ts';

const branch = (id, row, metric = 'n') => ({
  id,
  kind: 'pivot',
  parent: 'source',
  params: { row, col: '__all', metric, k: 3, stat: 'sum' },
});
const fields = [
  { key: 'a', type: 'category', label: '街道', origin: { prop: 'cluster' } },
  { key: 'b', type: 'category', label: '巷道', origin: { prop: 'cluster' } },
  { key: 'other', type: 'category', label: '其他' },
];
function output(rows, field) {
  const groups = new Map();
  for (const r of rows) groups.set(r[field], [...(groups.get(r[field]) || []), r.code]);
  return { cells: [...groups.values()].map((codes) => ({ id: '', value: 0, codes })) };
}
test('aligns semantic LISA categories independently of focus and branch ordering', () => {
  const rows = [
    { code: '1', a: 'HH', b: 'HH', n: 2 },
    { code: '2', a: 'HH', b: '不显著', n: 3 },
    { code: '3', a: '不显著', b: 'HH', n: 5 },
    { code: '4', a: '不显著', b: '不显著', n: 7 },
  ];
  const outputs = { source: { codes: rows.map((r) => r.code) }, x: output(rows, 'a'), y: output(rows, 'b') };
  const comparison = categoryComparison([branch('x', 'a'), branch('y', 'b')], fields, outputs, rows);
  assert.equal(comparison.keys[0], 'HH');
  assert.deepEqual(comparison.select('HH').delta, { same: ['1'], left: ['2'], right: ['3'] });
  assert.deepEqual(
    comparison.select('HH').cells.map((c) => c.value),
    [5, 7],
  );
  assert.equal(
    categoryComparison([branch('x', 'a'), branch('y', 'other')], fields, outputs, rows),
    undefined,
  );
});
test('generic event guide adds and removes dependent steps and roles', () => {
  const p = { domain: 'custom', roles: [{ id: 'areas' }], steps: [{ id: 'eventMatch', enabled: true }] };
  const enabled = updateSteps(p, 'scaleCompare', true);
  for (const id of ['eventMatch', 'rollup', 'scaleCompare', 'audit'])
    assert.ok(
      enabled.steps.some((s) => s.id === id && s.enabled),
      id,
    );
  for (const id of ['areas', 'eventTable', 'parentAreas'])
    assert.ok(
      enabled.roles.some((r) => r.id === id),
      id,
    );
  const disabled = updateSteps(enabled, 'rollup', false);
  assert.ok(!disabled.steps.some((s) => ['rollup', 'scaleCompare'].includes(s.id)));
  assert.ok(!disabled.roles.some((r) => r.id === 'parentAreas'));
});
test(
  'live Chicago LISA HH membership from the stored project',
  { skip: !process.env.RESEARCH_LIVE_URL },
  async () => {
    const base = process.env.RESEARCH_LIVE_URL;
    const id = process.env.RESEARCH_LIVE_RUN || '6c16cc21-77df-4e9f-b548-2f64c3eca13d';
    const response = await fetch(base + '/api/research/status?id=' + id);
    assert.equal(response.status, 200);
    const { rows, binding } = await response.json();
    const clusters = binding.fields.filter((f) => f.origin?.prop === 'cluster');
    const street = clusters.find((f) => f.origin.title === '街道坑洞投诉');
    const alley = clusters.find((f) => f.origin.title === '巷道坑洞投诉');
    assert.ok(street && alley);
    const outputs = {
      source: { codes: rows.map((r) => r.code) },
      x: output(rows, street.key),
      y: output(rows, alley.key),
    };
    const comparison = categoryComparison(
      [
        branch('x', street.key, street.origin.options.field),
        branch('y', alley.key, alley.origin.options.field),
      ],
      binding.fields,
      outputs,
      rows,
    );
    const { delta } = comparison.select('HH');
    const names = (codes) => codes.map((c) => rows.find((r) => r.code === c).name).sort();
    assert.deepEqual(names(delta.same), ['LINCOLN PARK']);
    assert.deepEqual(names(delta.left), ['LOOP', 'NEAR NORTH SIDE', 'WEST TOWN']);
    assert.deepEqual(names(delta.right), ['LINCOLN SQUARE', 'LOGAN SQUARE']);
  },
);
