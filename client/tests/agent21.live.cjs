// Explicit live check. Uses the configured research model, built-in data and a fresh guest cookie.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const host = process.env.RESEARCH_HOST || 'http://127.0.0.1:5182';
const api = host + '/api/research';
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const shot = (key) =>
      process.env.SHOTS
        ? page.screenshot({ path: process.env.SHOTS + '/' + key + '.png' })
        : Promise.resolve();
    page.setDefaultTimeout(42000);
    await page.goto(host + '/?studio&planner');
    const select = page.getByLabel('规划模型');
    await select.selectOption('model');
    await shot('agent-start');
    const send = async (question, path, planner = false) => {
      const response = page.waitForResponse((r) => r.url().endsWith(path) && r.request().method() === 'POST');
      if (planner) {
        await page.locator('#guide-question').fill(question);
        await page.locator('#guide-question').press('Enter');
      } else {
        await page.getByLabel('研究问题', { exact: true }).fill(question);
        await page.getByTitle('发送', { exact: true }).click();
      }
      const r = await response;
      assert.ok(r.ok(), await r.text());
      return r.json();
    };
    const first = await send('我想知道南京市的征地和建成区的关系', '/guide/plan', true);
    assert.equal(first.source, 'model');
    assert.equal(first.agent.provider, 'DeepSeek');
    await page.locator('.guide-title').waitFor();
    if (first.design.guidance?.hypothesis)
      await page.locator('details.gp-review').evaluate((e) => (e.open = true));
    await shot('agent-plan');
    const next = await send('按街道看 2018 至 2023 年的变化，按记录统计', '/guide/plan', true);
    assert.equal(next.agent.context, 1);
    assert.equal(next.design.intent.measure, 'records');
    assert.equal(next.design.intent.region, '南京市');
    assert.ok(next.roles.some((x) => x.id === 'lastGrid'));
    console.log('Planner', next.agent);
    await select.selectOption('local');
    const local = await send('改成单期，只看2023年', '/guide/plan', true);
    assert.equal(local.source, 'rules');
    const patch = await page.request.post(api + '/plan', {
      data: {
        question: '请将透视表的统计方式换成中位数',
        mode: 'model',
        current: { row: 'base', col: 'edge', k: 3, metric: 'shareChange', stat: 'mean' },
      },
    });
    assert.ok(patch.ok(), await patch.text());
    const view = await patch.json();
    assert.equal(view.source, 'model');
    assert.equal(view.patch.stat, 'median');
    console.log('View', view.model);
    const sample = await page.request.post(api + '/regions/chicago', { data: {} });
    assert.ok(sample.ok(), await sample.text());
    const { runId } = await sample.json();
    await page.goto(host + '/?studio&run=' + runId);
    await page.getByLabel('解析方式').waitFor();
    await shot('agent-ready');
    const evidence = await send('什么是 MAUP？', '/search');
    assert.ok(
      evidence.hits.some((h) => h.id === 'method-maup' && h.cloudQuoted),
      evidence.channel,
    );
    console.log('Evidence', evidence.channel);
    await page
      .getByText(/DeepSeek 摘录/)
      .first()
      .waitFor();
    await shot('agent-evidence');
    await page.getByLabel('解析方式').selectOption('model');
    const { turn } = await send('保留现有指标，分成四档并使用中位数汇总，创建一条分支。', '/dialogue');
    assert.equal(turn.source, 'model');
    assert.equal(turn.b.params.k, 4);
    assert.equal(turn.b.params.stat, 'median');
    console.log('Workflow', turn.model, turn.b.count);
    await page.locator('.desk-turn table').first().waitFor();
    await shot('agent-flow');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
