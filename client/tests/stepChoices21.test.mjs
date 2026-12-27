import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepChoices, explainStep } from '../src/features/research/guide/stepChoices.ts';
import { updateSteps, steps, tableFromQuestion } from '../src/features/research/guide/guideData.ts';
import { compareRows, checkColumns, initialColumns } from '../src/features/research/guide/observations.ts';

const blank = { domain: 'custom', steps: [], roles: [], title: '方案' };
const active = (...ids) => ids.reduce((p, id) => updateSteps(p, id, true), blank);
const choices = (p) => stepChoices(p).map((c) => c.id);
test('editor derives actions from actual input roles and valid dependencies', () => {
  assert.deepEqual(choices(blank), []);
  assert.deepEqual(choices(active('count')), ['count', 'rate', 'lisa']);
  assert.deepEqual(choices(active('density')), ['density', 'lisa']);
  const pair = active('eventMatch', 'first', 'correlation');
  assert.ok(choices(pair).includes('change'));
  assert.ok(!choices(pair).some((id) => ['density', 'count', 'scaleCompare', 'rate'].includes(id)));
  const checked = stepChoices(pair)
    .filter((s) => s.enabled && s.fixed)
    .map((s) => s.id);
  assert.deepEqual(checked, ['audit', 'join']);
  assert.ok(choices(active('eventMatch')).includes('scaleCompare'));
  assert.deepEqual(choices({ ...pair, table: {} }), []);
  for (const id of Object.keys(steps)) {
    const help = explainStep(pair, id);
    for (const key of ['title', 'meaning', 'input', 'example', 'output']) assert.ok(help[key].length);
  }
});
test('each variable pair has its own valid sample; blanks and invalid inputs never become zero', () => {
  const t = tableFromQuestion('甲、乙和丙之间有什么关系', '');
  const cols = initialColumns(t, ['日期', '甲', '乙', '丙']);
  const rows = [
    ['1', '3', '3'],
    ['2', '2', '4'],
    ['3', '1', '5'],
    ['', '0', '6'],
    ['NA', '-1', '7'],
  ].map(([甲, 乙, 丙], i) => ({ 日期: String(i), 甲, 乙, 丙 }));
  const results = compareRows(t, cols, rows);
  assert.deepEqual(
    results.map((r) => r.n),
    [3, 3, 5],
  );
  assert.equal(results[0].values.pearson.toFixed(3), '-1.000');
  assert.equal(results[1].values.spearman.toFixed(3), '1.000');
  assert.throws(() => compareRows(t, cols, rows.concat(rows[0])), /重复/);
  assert.ok(checkColumns(t, { ...cols, values: ['甲', '甲', '乙'] }));
  const one = { ...t, pairs: ['1-2'] };
  assert.equal(checkColumns(one, { ...cols, values: ['', '乙', '丙'] }), '');
  assert.equal(compareRows(one, cols, rows.slice(0, 2))[0].values.pearson, null);
  assert.equal(
    compareRows(
      one,
      cols,
      rows.map((r) => ({ ...r, 丙: '2' })),
    )[0].values.spearman,
    null,
  );
});

test('only checked methods run and a constant decimal column has no defined coefficient', () => {
  const t = tableFromQuestion('甲和乙的关系', '');
  const cols = initialColumns(t, ['日期', '甲', '乙']);
  const rows = Array.from({ length: 7 }, (_, i) => ({ 日期: String(i), 甲: String(i), 乙: String(i * 2) }));
  const one = compareRows({ ...t, methods: ['pearson'] }, cols, rows)[0].values;
  assert.equal(one.pearson.toFixed(3), '1.000');
  assert.equal(one.spearman, null);
  assert.deepEqual(
    compareRows(
      t,
      cols,
      rows.map((r) => ({ ...r, 甲: '0.1', 乙: '0.2' })),
    )[0].values,
    { pearson: null, spearman: null },
  );
});
