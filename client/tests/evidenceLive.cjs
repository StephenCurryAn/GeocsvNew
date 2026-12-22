const { chromium } = require('playwright');
const assert = require('node:assert/strict');
(async () => {
  const run = process.env.LIVE_FIXTURE;
  if (!run)
    throw Error('请指定 LIVE_FIXTURE，使用混合字段测试运行。此检查会调用已配置的模型并写入测试对话。');
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 960 } });
    page.setDefaultTimeout(40000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('http://127.0.0.1:5173/?studio&run=' + run);
    const send = async (q, path) => {
      const response = page.waitForResponse((r) => r.url().endsWith(path) && r.request().method() === 'POST');
      await page.getByLabel('研究问题').fill(q);
      await page.getByTitle('发送', { exact: true }).click();
      const r = await response;
      assert.equal(r.status(), 200);
      return r.json();
    };
    await page.locator('.dynamic-matrix table').waitFor();
    await page.locator('.rs-gl[data-rendered=true]').waitFor();
    const result = await send('什么是 MAUP？', '/search');
    console.log(result.channel);
    assert.ok(result.hits.some((h) => h.id === 'method-maup' && h.cloudQuoted));
    await page
      .getByText(/DeepSeek 摘录/)
      .first()
      .waitFor();
    await page.screenshot({ path: 'docs/sessions/14-spatial-evidence/cloud-evidence.png' });
    await page.getByLabel('解析方式').selectOption('model');
    const { turn } = await send(
      '保留现有筛选和指标，改为四分位分组并使用中位数汇总，创建一条分支。',
      '/dialogue',
    );
    console.log(turn.source, turn.model, turn.a.count, turn.b.count, turn.b.params.k, turn.b.params.stat);
    assert.equal(turn.source, 'model');
    assert.equal(turn.b.count, 41);
    assert.equal(turn.b.params.k, 4);
    assert.equal(turn.b.params.stat, 'median');
    await page.locator('.desk-turn table').first().waitFor();
    await page.waitForTimeout(1300);
    await page.screenshot({ path: 'docs/sessions/14-spatial-evidence/cloud-plan.png' });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
