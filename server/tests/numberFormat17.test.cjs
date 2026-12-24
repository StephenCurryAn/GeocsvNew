const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');
const { formatNumber } = require('../src/modules/research/shared/numberFormat');
test('counts and sums use grouped integer display', () => {
  assert.equal(formatNumber(15475, { unit: '个' }), '15,475');
  assert.equal(formatNumber(815, { unit: '条', stat: 'sum' }), '815');
  assert.equal(formatNumber(1234, { stat: 'count', unit: 'km' }), '1,234');
  assert.equal(formatNumber(1.5, { unit: '人', stat: 'sum' }), '1.50');
});
test('means, ratios and missing values retain their precision', () => {
  assert.equal(formatNumber(815, { unit: '个', stat: 'mean' }), '815.00');
  assert.equal(formatNumber(12, { unit: '个/km²' }), '12.00');
  assert.equal(formatNumber(1234.567, { unit: '%', positiveSign: true }), '+1,234.57');
  assert.equal(formatNumber(NaN), '—');
  assert.equal(formatNumber(null), '—');
  assert.equal(formatNumber(-0, { unit: '个' }), '0');
});
