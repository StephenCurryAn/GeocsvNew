import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  toggleStep,
  updateSteps,
  tableFromQuestion,
  readIntent,
} from '../src/features/research/guide/guideData.ts';
import {
  prepare,
  preview,
  sheet,
  calendar,
  assign,
  emptyInputs,
} from '../src/features/research/guide/prepare.ts';
import { compareRows } from '../src/features/research/guide/observations.ts';

test('changes suspend and restore compatible dependencies, never a deliberately unselected method', () => {
  const start = ['eventMatch', 'first', 'correlation'].reduce((p, k) => updateSteps(p, k, true), {
    domain: 'custom',
    steps: [],
    roles: [],
    title: 'test',
  });
  const ids = (p) => p.steps.map((s) => s.id);
  const off = toggleStep(start, 'eventMatch', false);
  assert.deepEqual(ids(off), ['first']);
  assert.deepEqual(
    off.roles.map((r) => r.id),
    ['areas', 'firstGrid'],
  );
  assert.equal(off.design.metrics.length, 1);
  const back = toggleStep(JSON.parse(JSON.stringify(off)), 'eventMatch', true);
  assert.deepEqual(ids(back), ids(start));
  assert.deepEqual(back.design.metrics, start.design.metrics);
  const manual = toggleStep(start, 'correlation', false);
  assert.deepEqual(ids(toggleStep(toggleStep(manual, 'eventMatch', false), 'eventMatch', true)), ids(manual));
});
test('calendar checks leap days, compact dates and local hours, never shifts a time zone', () => {
  for (const raw of ['2024年2月29日', '20240229', '2024/02/29 23:30:00', '2024-2-29'])
    assert.equal(calendar(raw), '2024-02-29');
  for (const raw of [
    '2023/02/29',
    '2024-13-01',
    '2022-02-31',
    '2022-01-01T13:00:00Z',
    '2022-01-01 29:00',
    '2022111',
  ])
    assert.equal(calendar(raw), '');
});
test('match by date and object, not row position; filter, distinguish duplicates, zeroes and missing', () => {
  const t = tableFromQuestion('光照和产量的关系', '');
  const scope = readIntent({ scale: '按天', period: '2024 年' });
  const a = sheet(
    'x.csv',
    ['日期', '站号', '光照(h)'],
    [
      { 日期: '2024/2/29', 站号: '01', '光照(h)': '0' },
      { 日期: '2024/2/29', 站号: '02', '光照(h)': '32' },
      { 日期: '2024-02-29', 站号: '02', '光照(h)': '64' },
      { 日期: '2024-03-01', 站号: '02', '光照(h)': '-9999' },
      { 日期: '', 站号: '02', '光照(h)': '1' },
      { 日期: '2023-03-01', 站号: '02', '光照(h)': '0' },
      { 日期: '2024-03-02', 站号: '02', '光照(h)': 'bad' },
    ],
    'a',
  );
  const b = sheet(
    'y.csv',
    ['date', 'station', '产量'],
    [
      { date: '20240229', station: '02', 产量: '4' },
      { date: '20240229', station: '01', 产量: '3' },
      { date: '20240301', station: '2', 产量: '8' },
    ],
    'b',
  );
  a.sentinel = '-9999';
  const inputs = assign(t, emptyInputs(), [a, b]);
  const p = prepare(t, scope, inputs);
  const d = p.details[0];
  assert.equal(d.unit, 'h');
  assert.deepEqual(
    [d.gaps, d.blank, d.invalid, d.outside, d.nonNumeric, d.duplicates, d.omitted],
    [363, 1, 1, 1, 1, 1, 2],
  );
  assert.equal(p.pairs[0].matched, 1);
  assert.equal(p.pairs[0].excluded, 4);
  assert.equal(p.rows[0]['@0'], '0');
  inputs.bindings[0].duplicates = 'mean';
  const m = prepare(t, scope, inputs);
  assert.equal(m.rows[1]['@0'], '48');
  assert.equal(m.rows[1]['@1'], '4');
  assert.equal(compareRows(t, m.cols, m.rows)[0].n, 2);
  inputs.bindings[0].duplicates = 'sum';
  assert.equal(prepare(t, scope, inputs).rows[1]['@0'], '96');
  b.object = '';
  assert.match(preview(t, scope, inputs).issue, /观测对象/);
});
