const { test } = require('node:test');
const assert = require('node:assert/strict');
const { rankPages, excerpt } = require('../src/modules/research/evidenceRouter');
const { cards } = require('../src/modules/research/methodCards');
const { builtinFields } = require('../src/modules/research/fieldSchema');
const { planIntent } = require('../src/modules/research/copilotIntent');
test('Each built-in metric has a source and scope notes', () => {
  for (const field of builtinFields) {
    const card = cards.find((c) => c[0] === field.key);
    assert.ok(card && card[2].includes(field.unit) && card[3].length);
  }
});
test('Extracts only the selected page including text across PDF line breaks', () => {
  const doc = { codes: ['street'], scene: true, pdf: true, source: '公告', title: '村庄补偿' };
  const first = { ...doc, page: 1, text: '征收土地总面积1.6439 公顷。' };
  const second = { ...doc, page: 2, text: '社会保障补贴资金按照2 万元/亩标准划入专户，共计49.\n317 万元。' };
  const hits = rankPages([first, second], '社会保障补贴', 'street', 'base');
  assert.equal(hits[0].page, 2);
  assert.match(excerpt(hits[0], '社保'), /49\.317/);
  assert.doesNotMatch(excerpt(first, '社保'), /49\.317/);
  assert.match(excerpt(first, '面积'), /1\.6439/);
});
test('Local planner keeps simple exclusions and refuses incomplete alternatives', async () => {
  const current = { row: 'base', col: 'edge', metric: 'shareChange', k: 3, stat: 'mean' };
  const r = await planIntent('不要路网密度低于1的街镇', current, 'local');
  assert.deepEqual(r.intent.filter, { field: 'road', op: 'gte', value: 1 });
  await assert.rejects(planIntent('四分位或者三分位', current, 'local'));
});
test('Model channel accepts schema-bound plans and rejects invented fields or a 401', async (t) => {
  const { createServer } = require('node:http');
  const { once } = require('node:events');
  let state = 0;
  const app = createServer((req, res) => {
    req.resume();
    res.setHeader('Content-Type', 'application/json');
    if (state === 2) {
      res.writeHead(401);
      res.end('{"error":{"message":"unauthorized"}}');
      return;
    }
    const patch = state === 0 ? { stat: 'median' } : { metric: 'invented' };
    res.end(
      JSON.stringify({ choices: [{ message: { content: JSON.stringify({ action: 'branch', patch }) } }] }),
    );
  });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(() => app.close());
  const config = {
    LLM_BASE_URL: 'http://127.0.0.1:' + app.address().port + '/v1',
    ALIYUN_API_KEY: 'test-only',
    LLM_PLANNER_MODEL: 'test-only',
    LLM_PROXY_URL: '',
    http_proxy: '',
    https_proxy: '',
  };
  for (const [k, v] of Object.entries(config)) {
    const prev = process.env[k];
    process.env[k] = v;
    t.after(() => {
      if (prev === undefined) delete process.env[k];
      else process.env[k] = prev;
    });
  }
  const current = { row: 'base', col: 'edge', metric: 'shareChange', k: 3, stat: 'mean' };
  const r = await planIntent('换一种统计方式', current, 'model');
  assert.equal(r.source, 'model');
  assert.equal(r.intent.patch.stat, 'median');
  state = 1;
  await assert.rejects(planIntent('使用未知指标', current, 'model'), /无效意图/);
  state = 2;
  await assert.rejects(planIntent('换一种统计方式', current, 'model'), /鉴权/);
  assert.equal((await planIntent('改用中位数', current, 'auto')).source, 'rules');
});
