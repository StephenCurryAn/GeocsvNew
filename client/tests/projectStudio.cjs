// Requires an installed Chicago study. Exercise the UI without resetting projects or existing flows.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const base = process.env.RESEARCH_HOST || 'http://127.0.0.1:5177';
async function main() {
  const folder = path.resolve(__dirname, '../../.tmp/project17');
  await fs.mkdir(folder, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  try {
    const p = await browser.newPage({ viewport: { width: 1440, height: 920 } });
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    const snap = async (name) => {
      await p.waitForTimeout(800);
      await p.screenshot({ path: path.join(folder, name + '.png') });
    };
    const theme = () => p.getByTitle('切换深浅主题').click();
    const click = (name) => p.getByText(name, { exact: true }).first().click();
    await p.goto(base + '/?studio');
    await p.waitForSelector('.home-panels aside a');
    await p.evaluate(() => document.fonts.ready);
    await snap('start17');
    await theme();
    await snap('dark17');
    await click('芝加哥 · 街道坑洞投诉');
    await p.waitForSelector('.pr-legend', { timeout: 60000 });
    const id = new URL(p.url()).searchParams.get('run');
    const status = await (await p.request.get(base + '/api/research/status?id=' + id)).json();
    const { binding, rows } = status;
    assert.equal(rows.length, 77);
    const type = binding.project.lisaKey,
      field = binding.fields.find((f) => f.key === type);
    const hotspots = rows.filter((x) => x[type] === 'HH');
    assert.deepEqual(hotspots.map((u) => u.name).sort(), [
      'LINCOLN PARK',
      'LOOP',
      'NEAR NORTH SIDE',
      'WEST TOWN',
    ]);
    assert.equal(field.origin.globalP, 0.0003);
    const sum = (units, k) => units.reduce((n, u) => n + u[k], 0);
    assert.equal(sum(rows, field.origin.inputs[0]), 6453);
    assert.equal(sum(hotspots, field.origin.inputs[0]), 669);
    assert.equal(
      sum(rows, binding.fields.find((x) => x.origin?.category === 'Alley Pothole Complaint').key),
      637,
    );
    await p.waitForSelector('.rs-gl canvas');
    await p.waitForTimeout(5800);
    await snap('LISA');
    await theme();
    await p.waitForTimeout(4600);
    await snap('LISAlight');
    await click('3D');
    await p.waitForTimeout(1500);
    await snap('LISA3d');
    await click('2D');
    await p.waitForTimeout(900);
    await click('相关分析');
    const axes = p.locator('.rs-scatter-head select');
    await axes.first().selectOption({ label: '街道坑洞投诉' });
    await axes.last().selectOption({ label: '巷道坑洞投诉' });
    const stats = () => p.locator('.rs-scatter-stats b').allTextContents();
    const original = await stats();
    assert.deepEqual(original, ['0.478', '0.649', '77', '0']);
    await p.getByTitle('框选单元代表点').click();
    const drag = async (el, x0, y0, x1, y1) => {
      const b = await el.boundingBox();
      await p.mouse.move(b.x + b.width * x0, b.y + b.height * y0);
      await p.mouse.down();
      await p.mouse.move(b.x + b.width * x1, b.y + b.height * y1, { steps: 8 });
      await p.mouse.up();
    };
    await drag(p.locator('.rs-brush'), 0.45, 0.22, 0.62, 0.49);
    await p.waitForSelector('.rs-scatter-selected');
    assert.ok((await p.locator('.rs-scatter-selected').count()) > 1);
    await snap('mapSelection');
    const plot = p.locator('.rs-scatter-chart svg');
    assert.match(await plot.locator(':scope > text').textContent(), /Y · 巷道坑洞投诉/);
    assert.match(await p.locator('.rs-scatter-axis').textContent(), /X · 街道坑洞投诉/);
    // Keep the original data-space brush bounds after reserving space for the Y label.
    const { height } = await plot.boundingBox();
    const oldRange = height - 28 - 12;
    const fraction = (0.52 * height - 12) / oldRange;
    await drag(plot, 0.35, 0.01, 0.81, (24 + fraction * (height - 28 - 24)) / height);
    await p.getByText('框选 4 ×', { exact: true }).waitFor();
    await snap('scatter17');
    await click('99% 视窗');
    assert.deepEqual(await stats(), original);
    await snap('viewport');
    await click('完整范围');
    await theme();
    await p.waitForTimeout(4200);
    await snap('scatterDark');
    await click('交叉透视');
    await click('流程');
    await click('指标来源');
    await p.waitForTimeout(900);
    await snap('lineage');
    if (process.env.PROJECT_COMPARE_ID) {
      await p.goto(base + '/?studio&run=' + process.env.PROJECT_COMPARE_ID + '&compare');
      await p.waitForSelector('.wf-sides .wf-map canvas');
      await p.waitForTimeout(6500);
      const text = await p.locator('.wf-sides').innerText();
      assert.match(text, /0\.0116/);
      assert.match(text, /0\.2672/);
      await snap('twoLISA');
    }
    assert.deepEqual(errors, []);
    console.log('Chicago LISA, linked brush, view-only zoom and project lineage verified', id);
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
