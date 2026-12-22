const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register');
const { validPatch, validCurrent, rulePatch, createResearchAssistantRouter } =
  require('../src/modules/research/assistant');
const express = require('express');

const current = { k: 3, stat: 'mean', row: 'base', col: 'edge', metric: 'shareChange' };
test('strict view contracts', () => {
  assert.equal(validCurrent(current), true);
  assert.equal(validCurrent({ ...current, extra: 1 }), false);
  assert.equal(validPatch({ k: 4, action: 'compare' }), true);
  assert.equal(validPatch({ row: 'shareChange' }), false);
  assert.equal(validPatch({ k: 8 }), false);
  assert.equal(validPatch({ explanation: 'text' }), false);
  assert.equal(validPatch({}), false);
  assert.deepEqual(rulePatch('换成四分位'), { k: 4 });
  assert.deepEqual(rulePatch('街镇样本按四个等频区间划分'), { k: 4 });
  assert.deepEqual(rulePatch('使用中位数'), { stat: 'median' });
  assert.deepEqual(rulePatch('查看最高组'), { action: 'top' });
  assert.deepEqual(rulePatch('对比两个版本'), { action: 'compare' });
  assert.deepEqual(rulePatch('四分位并改中位数'), { k: 4, stat: 'median' });
  assert.deepEqual(rulePatch('行改为路网密度，列改为边缘密度，统计值改为建成占比变化'),
    { row: 'road', col: 'edge', metric: 'shareChange' });
  assert.deepEqual(rulePatch('定位柳山镇'), { action: 'track' });
  assert.equal(rulePatch('定位未知村庄'), null);
});

test('local endpoint validates input, scope and origin without calling a model', async () => {
  const app = express();
  app.use(express.json(), createResearchAssistantRouter());
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const url = 'http://127.0.0.1:' + server.address().port + '/research/plan';
  const post = (body, origin = 'http://127.0.0.1:5173') => fetch(url, {
    method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body),
  });
  try {
    let res = await post({ question: '换成四分位', current });
    assert.equal(res.status, 200);
    assert.deepEqual((await res.json()).patch, { k: 4 });
    res = await post({ question: '换成四分位', current }, 'https://example.com');
    assert.equal(res.status, 403);
    res = await post({ question: '换成四分位', current: {} });
    assert.equal(res.status, 400);
    res = await post({ question: '预测人口', current });
    assert.equal(res.status, 422);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
