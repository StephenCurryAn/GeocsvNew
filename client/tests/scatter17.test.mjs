import test from 'node:test';
import assert from 'node:assert/strict';
import { paired, correlations, extent, commonDenominator } from '../src/features/research/scatter.ts';
test('pairwise missing values and tied rank correlations', () => {
  const rows = [
    { code: 'a', name: 'A', x: 1, y: 3 },
    { code: 'b', name: 'B', x: 2, y: 2 },
    { code: 'c', name: 'C', x: 2, y: 2 },
    { code: 'd', name: 'D', x: 4, y: 1 },
    { code: 'e', name: 'E', x: null, y: 1 },
  ];
  const pairs = paired(rows, 'x', 'y');
  assert.equal(pairs.length, 4);
  const stats = correlations(pairs);
  assert.ok(stats.pearson < 0);
  assert.ok(Math.abs(stats.spearman + 1) < 1e-12);
});
test('constant or insufficient values have no correlation', () => {
  assert.deepEqual(
    correlations([
      { x: 1, y: 1 },
      { x: 1, y: 2 },
    ]),
    { pearson: null, spearman: null },
  );
  assert.deepEqual(correlations([]), { pearson: null, spearman: null });
});
test('viewport and denominator do not alter sample statistics', () => {
  assert.deepEqual(extent([1, 2, 3], false), [1, 3]);
  assert.ok(extent([1, 2, 3], true)[0] > 1);
  assert.deepEqual(extent([0], true), [-1, 1]);
  assert.equal(commonDenominator({ denominator: 'area' }, { denominator: 'area' }), true);
  assert.equal(commonDenominator({}, {}), false);
});
