import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { axes, initial, metrics, pivot, defaultView, scale } from '../src/features/research/pivot.ts';

test('zero, missing, tied values and even median stay distinct', () => {
  const rows = [0, 1, 1, 1, 2, NaN].map((base, i) => ({
    code: String(i),
    base,
    edge: 1,
    shareChange: [0, 5, 7, 8, 11, 12][i],
  }));
  const p = pivot(rows, initial);
  assert.deepEqual(p.y.ids, [-1, 0, 1, 2]);
  assert.deepEqual(p.y.cuts, [1]);
  assert.equal(p.cell(rows[1]).list.length, 3);
  assert.equal(p.cell(rows[0]).value, 0);
  assert.equal(p.cell(rows[5]).value, 12);
  const pair = rows.slice(1, 3);
  assert.equal(pivot(pair, { ...initial, stat: 'median' }).cell(pair[0]).value, 6);
});

const pack = new URL('../public/research/units.json', import.meta.url);
const skip = !existsSync(pack) && 'prepare the local Weifang display pack first';
test('Weifang snapshot reproduces the two cohorts and the moving maximum', { skip }, () => {
  const { rows, features } = JSON.parse(readFileSync(pack, 'utf8'));
  assert.equal(rows.length, 122);
  assert.deepEqual(new Set(features.map((f) => f.properties.code)), new Set(rows.map((r) => r.code)));
  const town = rows.find((r) => r.name === '柳山镇');
  const a = pivot(rows, initial);
  const b = pivot(rows, { ...initial, k: 4 });
  assert.equal(a.ranking[0], a.cell(town));
  assert.equal(a.cell(town).list.length, 1);
  assert.equal(a.cell(town).value.toFixed(2), '7.60');
  assert.equal(b.cell(town).list.length, 5);
  assert.equal(b.cell(town).value.toFixed(2), '3.33');
  assert.equal(b.ranking[0].list.length, 19);
  assert.equal(b.ranking[0].value.toFixed(2), '4.00');
  assert.equal(
    pivot(rows, { ...initial, k: 4, stat: 'median' })
      .cell(town)
      .value.toFixed(2),
    '3.13',
  );
});

test('all 480 supported field and aggregation combinations preserve 122 unique units', { skip }, () => {
  const { rows } = JSON.parse(readFileSync(pack, 'utf8'));
  for (const row of axes)
    for (const col of axes)
      if (row !== col)
        for (const metric of metrics)
          for (const stat of ['mean', 'median'])
            for (const k of [3, 4]) {
              const p = pivot(rows, { row, col, metric, stat, k });
              const all = p.ranking.flatMap((c) => c.list.map((r) => r.code));
              assert.equal(all.length, 122);
              assert.equal(new Set(all).size, 122);
            }
});

test('advanced map grades use the same thresholds as analysis', () => {
  const rows = [1, 2, 3, 30, 31, 32, 300, 301, 900].map((v) => ({ base: v }));
  const map = scale(rows, { ...defaultView, color: 'base', grading: { method: 'jenks', k: 3 } });
  assert.equal(map.cuts.length, 2);
  assert.deepEqual(map.cuts, [32, 301]);
  assert.equal(map.hex(rows[0]), map.hex(rows[5]));
  assert.notEqual(map.hex(rows[5]), map.hex(rows[6]));
  const manual = scale(rows, {
    ...defaultView,
    color: 'base',
    grading: { method: 'manual', k: 3, cuts: [5, 100] },
  });
  assert.deepEqual(manual.cuts, [5, 100]);
  assert.equal(manual.hex({ base: NaN }), '#9aa7b5');
});
