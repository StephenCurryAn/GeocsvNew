const { chromium } = require('playwright');
const assert = require('node:assert/strict'),
  fs = require('node:fs');
const dir = 'docs/sessions/14-spatial-evidence';
fs.mkdirSync(dir, { recursive: true });
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 960 }, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', (e) => {
      console.error(e.message);
      errors.push(e.message);
    });
    page.on('console', (e) => {
      if (e.type() === 'error') console.error(e.text().slice(0, 240));
    });
    page.setDefaultTimeout(22000);
    const shot = async (name) => {
      await page.waitForTimeout(1100);
      await page.screenshot({ path: dir + '/' + name + '.png' });
      console.log(name);
    };
    const click = (name) => page.getByRole('button', { name, exact: true }).first().click();
    const go = async (id, extra = '') => {
      await page.goto('http://127.0.0.1:5173/?studio&run=' + id + extra);
      await page.waitForTimeout(3100);
      await page.locator('.desk-side').waitFor();
    };
    await go(process.env.TEST_RUN || '1a60d3de-1598-41f9-a1ce-8af0c833955f');
    await page.locator('.rs-matrix').waitFor();
    const waitMap = async () => {
      await page.waitForFunction(
        () =>
          document.querySelectorAll('.maplibregl-canvas').length &&
          [...document.querySelectorAll('.maplibregl-canvas')].every((e) => e.width > 150),
      );
      await page.waitForFunction(() =>
        [...document.querySelectorAll('.rs-gl')].every((e) => e.dataset.rendered === 'true'),
      );
      await page.waitForTimeout(780);
    };
    const ask = async (q) => {
      await page.getByLabel('研究问题').fill(q);
      const res = page.waitForResponse((x) => x.url().endsWith('/search'));
      await page.getByTitle('发送', { exact: true }).click();
      const r = await res;
      assert.equal(r.status(), 200);
      const data = await r.json();
      console.log(
        data.channel,
        data.hits.filter((d) => d.matched).map((d) => [d.title, d.page, d.quote.slice(0, 90)]),
      );
      return data;
    };
    await waitMap();
    await shot('light');
    await page.getByTitle('切换深浅主题').click();
    await waitMap();
    await shot('dark');
    await click('流程');
    await page.locator('.wf-node').first().waitFor();
    await shot('flow');
    await click('双屏对比');
    await waitMap();
    await shot('compare');
    await click('地图');
    await waitMap();
    await click('单元明细');
    await page.locator('.ag-row').first().waitFor();
    await shot('grid');
    await click('交叉透视');
    await page.locator('.desk-side').getByRole('button', { name: '知识资料', exact: true }).click();
    await shot('evidence');
    await page.getByLabel('解析方式').selectOption('local');
    const q = await ask('东七村社保安置补贴共计多少万元？');
    assert.ok(q.hits.some((d) => d.page === 2 && d.quote.includes('49.317')));
    await page.locator('.desk-cite').filter({ hasText: '第 2 页' }).first().click();
    await page.locator('.desk-reader canvas[data-ready=true]').waitFor();
    await shot('pdf');
    await click('上一页');
    await page.locator('.desk-reader canvas[data-ready=true]').waitFor();
    await click('定位 圣城街道 ↗');
    await waitMap();
    assert.ok(
      await page
        .locator('.desk-context')
        .innerText()
        .then((v) => v.includes('圣城街道')),
    );
    const result = await ask('东七村公告和整批批复的征地面积分别是多少公顷？');
    for (const n of ['1.6439', '2.8619']) assert.ok(result.hits.some((d) => d.quote.includes(n)));
    await shot('answer');

    await click('保存发现');
    await page.getByText('发现已保存到场景应用').waitFor();
    await page.reload();
    await page.locator('.desk-side').waitFor();
    await click('场景应用');
    await page
      .getByRole('button', { name: /圣城街道.*分位/ })
      .first()
      .click();
    await page
      .locator('.desk-context')
      .getByText(/圣城街道/)
      .first()
      .waitFor();
    await click('建成占比净变化 ↗');
    await page.locator('.desk-reader article').waitFor();
    await shot('method');
    await click('映射到地图 ↗');
    await page.locator('.desk-reader').waitFor({ state: 'hidden' });
    await click('流程');
    await click('模板');
    await page.locator('.wf-templates').waitFor();
    await page.getByTitle('关闭模板').click();
    await click('历史');
    await page.locator('.desk-turn table').first().waitFor();
    await shot('diff');
    if (process.env.GENERIC_RUN) {
      await go(process.env.GENERIC_RUN);
      await page.locator('.dynamic-matrix table').waitFor();
      await waitMap();
      await shot('dynamic');
      const reply = page.waitForResponse(
        (r) => r.url().endsWith('/dialogue') && r.request().method() === 'POST',
      );
      await page.getByLabel('研究问题').fill('批次面积高于10');
      await page.getByTitle('发送', { exact: true }).click();
      const response = await reply;
      assert.equal(response.status(), 200);
      const { turn } = await response.json();
      assert.equal(turn.b.count, 21);
      await page.locator('.desk-turn table').first().waitFor();
      await shot('dynamic-diff');
    }
    if (process.env.BIND_TABLE) {
      await click('导入数据');
      await click('CSV 指标挂接');
      await page.getByLabel('指标表', { exact: true }).selectOption(process.env.BIND_TABLE);
      await click('通用字段');
      await page.getByLabel('研究区名称').fill('Session 14 · 模拟属性导入验收');
      console.log('key', await page.getByLabel('匹配编码').inputValue());
      await shot('binding');
      const res = page.waitForResponse((r) => r.url().endsWith('/research/run'));
      await click('核对并挂接指标');
      const response = await res;
      console.log('import', response.status());
      assert.ok(response.ok());
      await page.locator('.dynamic-matrix').waitFor();
      console.log(page.url());
      const ex = page.waitForResponse((r) => r.url().endsWith('/execute'));
      await click('运行流程');
      const ran = await ex;
      console.log('execution', ran.status());
      assert.ok(ran.ok());
      await page.locator('.desk-tools').getByText('保存发现').waitFor();
      await shot('bound');
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
