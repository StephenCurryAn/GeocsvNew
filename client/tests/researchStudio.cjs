// Preview only by default. RESEARCH_FULL_MORPHOLOGY=1 runs the full local dataset and writes a private version.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const target = process.env.RESEARCH_URL || 'http://127.0.0.1:5173/?studio&example';
const expected = require('../public/research/units.json');
const screenshots = path.resolve(__dirname, '../../docs/sessions/11-dataset-library');

async function main() {
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader'],
  });
  try {
    const p = await browser.newPage({ viewport: { width: 1536, height: 960 }, deviceScaleFactor: 1.25 });
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (e) => {
      if (e.type() === 'error') errors.push(e.text().slice(0, 220));
    });
    p.setDefaultTimeout(25000);
    const btn = (name) => p.getByRole('button', { name, exact: true }).first().click();
    const text = (selector) => p.locator(selector).first().innerText();
    const snap = async (name) => {
      await p.mouse.move(100, 20);
      await p.waitForTimeout(1600);
      assert.equal(await p.locator('.rs-map [role=alert]').count(), 0);
      assert(
        await p.evaluate(
          () => document.body.scrollWidth <= innerWidth && document.body.scrollHeight <= innerHeight,
        ),
      );
      await p.screenshot({ path: path.join(screenshots, name + '.png') });
    };
    await p.goto(target, { waitUntil: 'domcontentloaded' });
    await p.waitForSelector('.rs-matrix');
    await btn('运行形态测度');
    await btn('配置数据与重算范围');
    await btn('预览重算范围');
    assert.ok(await p.getByRole('button', { name: '确认启动重算' }).isDisabled());
    if (process.env.RESEARCH_FULL_MORPHOLOGY !== '1') {
      await btn('返回修改');
      console.log('Preview only. No calculation requested.');
      return;
    }
    await p.locator('.measure-review input[type=checkbox]').check();
    const start = p.waitForResponse((r) => r.url().endsWith('/api/research/run'));
    const begin = Date.now();
    await btn('确认启动重算');
    const run = await (await start).json();
    assert.equal(run.status, 'running');
    await p.getByText('打开此版本').click({ timeout: 150000 });
    await p.locator('.rs-state').filter({ hasText: '实算结果' }).waitFor({ timeout: 150000 });
    const result = await (
      await p.request.get(new URL('/api/research/status?id=' + run.runId, target).href)
    ).json();
    assert.equal(result.runId, run.runId);
    assert.equal(result.rows.length, 122);
    for (const row of expected.rows) {
      const actual = result.rows.find((r) => r.code === row.code);
      for (const field of ['base', 'edge', 'road', 'distance', 'junction', 'shareChange'])
        assert.equal(actual[field], row[field], row.code + ' ' + field);
    }
    console.log('Matched 732 metrics in', Date.now() - begin, 'ms, run', run.runId);
    assert.match(await text('.rs-alert'), /柳山镇/);
    assert.match(await text('.rs-big'), /7\.60/);
    await snap('light');
    await p.getByTitle('切换深浅主题').click();
    await snap('dark');
    await btn('换成四分位');
    await p.locator('.rs-pending').waitFor();
    assert.match(await text('.rs-pending'), /3\.33/);
    assert.match(await text('.rs-big'), /7\.60/);
    await btn('确认应用');
    assert.match(await text('.rs-big'), /3\.33/);
    await btn('双屏');
    await p.locator('.rs-map canvas').nth(1).waitFor();
    assert.deepEqual(await p.locator('.rs-map-label').allTextContents(), [
      '三分位 · 1 个街镇',
      '四分位 · 5 个街镇',
    ]);
    await p.getByTitle('放大', { exact: true }).first().click();
    await p.waitForTimeout(1200);
    const positions = await p.locator('.rs-map .geo-label.main').evaluateAll((markers) =>
      markers.map((m) => {
        const rect = m.getBoundingClientRect(),
          parent = m.closest('.rs-gl').getBoundingClientRect();
        return [rect.x - parent.x, rect.y - parent.y];
      }),
    );
    assert.equal(positions.length, 2);
    // The map that initiated the movement rounds the marker to CSS pixels on moveend.
    assert(
      positions[0].every((v, i) => Math.abs(v - positions[1][i]) <= 1),
      JSON.stringify(positions),
    );
    await p.getByTitle('回到全市').first().click();
    await p.locator('.rs-link').first().click();
    assert.match(await text('.rs-big'), /4\.00/);
    await snap('compare');
    await btn('保存发现');
    await btn('双屏');
    await btn('改用中位数');
    await btn('确认应用');
    await btn('场景应用');
    await p.locator('.rs-drawer button').filter({ hasText: '4 分位' }).first().click();
    await p.locator('.rs-state').filter({ hasText: '本地发现' }).waitFor();
    assert.match(await text('.rs-big'), /4\.00/);
    await btn('双屏');
    await btn('2D');
    await p.getByTitle('回到全市').first().click();
    await p.waitForTimeout(1300);
    const { x, y, width: w, height: h } = await p.locator('.rs-map canvas').first().boundingBox();
    const before = await text('.rs-scope');
    await p.mouse.click(x + w * 0.5, y + h * 0.5);
    await p.waitForTimeout(300);
    assert.notEqual(await text('.rs-scope'), before);
    assert(await p.locator('.rs-matrix button.active').count());
    await p.getByTitle('框选街镇代表点').click();
    await p.mouse.move(x + w * 0.3, y + h * 0.3);
    await p.mouse.down();
    await p.mouse.move(x + w * 0.7, y + h * 0.7, { steps: 8 });
    await p.mouse.up();
    await p.locator('.rs-scope').filter({ hasText: '框选' }).waitFor();
    await btn('街镇明细');
    const size = await p.locator('.rs-bottom tbody tr').count();
    assert(size > 0 && size < 122);
    await btn('分析流程');
    assert.equal(await p.locator('.rs-flow button').count(), 5);
    await btn('交叉透视');
    await p.setViewportSize({ width: 1280, height: 720 });
    await p.waitForTimeout(500);
    assert(
      await p.evaluate(
        () => document.body.scrollWidth <= innerWidth && document.body.scrollHeight <= innerHeight,
      ),
    );
    assert.deepEqual(errors, []);
    console.log(
      'Verified themes, preview, comparison, camera sync, restore, selection, brush, table and workflow',
    );
  } finally {
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
