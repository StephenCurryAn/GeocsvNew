const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');
const { evaluateFormula: calc } = require('../src/modules/research/formula');
const rows = [
  { a: 1, b: 2 },
  { a: 3, b: 0 },
  { a: null, b: 4 },
  { a: 5, b: 2 },
];
test('arithmetic and safe missing/zero handling', () => {
  assert.deepEqual(calc('([a]+2)/[b]', rows, ['a', 'b']), {
    values: [1.5, null, null, 3.5],
    inputs: ['a', 'b'],
  });
  assert.deepEqual(calc('-2 * [a] + 1e1', rows, ['a']).values, [8, 4, null, 0]);
  assert.deepEqual(calc('sqrt(-1) + log(0)', rows, []).values, [null, null, null, null]);
});
test('standardization uses population variance and ignores missing values', () => {
  const z = calc('zscore([a])', rows, ['a']).values;
  assert.ok(Math.abs(z[0] + Math.sqrt(1.5)) < 1e-12);
  assert.equal(z[1], 0);
  assert.deepEqual(calc('minmax([a])', rows, ['a']).values, [0, 0.5, null, 1]);
  assert.deepEqual(calc('zscore(3)', rows, []).values, [null, null, null, null]);
});
test('rejects unknown fields, scripts and invalid syntax', () => {
  for (const expression of [
    '[unknown]',
    'process.exit()',
    'globalThis',
    '[a];1',
    '([a]',
    '1 2',
    'constructor(1)',
    '1 +',
  ]) {
    assert.throws(() => calc(expression, rows, ['a']));
  }
});
