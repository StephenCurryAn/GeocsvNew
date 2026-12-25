const { chromium } = require('playwright'),
  fs = require('fs'),
  assert = require('node:assert/strict');
assert.ok(
  process.env.VILLAGE_RUN_ID && process.env.VILLAGE_LISA_ID,
  'Set VILLAGE_RUN_ID and VILLAGE_LISA_ID to saved 2020 village and LISA versions',
);
fs.mkdirSync('.tmp', { recursive: true });
(async () => {
  const b = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 1600, height: 1000 } });
  p.on('pageerror', (e) => console.log('error', e.message));
  p.on('response', (r) => {
    if (r.status() >= 400 && r.url().includes('127.0')) console.log('problem', r.url(), r.status());
  });
  const wait = (ms) => p.waitForTimeout(ms),
    s = async (n) => {
      await wait(500);
      await p.screenshot({ path: '.tmp/' + n + '.png' });
    },
    base = (process.env.RESEARCH_HOST || 'http://127.0.0.1:5178') + '/?studio',
    vill = base + '&run=' + process.env.VILLAGE_RUN_ID + '&data',
    click = (t) => p.getByText(t, { exact: true }).first().click({ timeout: 8000 }),
    theme = () => p.getByTitle('切换深浅主题').click();
  try {
    const times = {};
    const t = Date.now();
    await p.goto(vill);
    const map = p.locator('.rs-gl');
    await p.waitForSelector('.rs-gl[data-rendered=true]', { timeout: 50000 });
    times.initial = Date.now() - t;
    assert.equal(await map.getAttribute('data-feature-count'), '9343');
    await wait(1300);
    await s('village3d');
    await click('2D');
    await wait(1200);
    await s('village2d');
    await p.locator('.ev-open').first().click();
    await wait(900);
    await s('audit');
    await p.keyboard.press('Escape');
    const box = await map.boundingBox(),
      sel = p.locator('.desk-context .ant-select');
    const name = () => sel.innerText();
    console.log('start', await name());
    const before = await name();
    let now = Date.now();
    await p.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await p.waitForFunction(
      (n) => document.querySelector('.desk-context .ant-select').innerText !== n,
      before,
      { timeout: 4500 },
    );
    times.click = Date.now() - now;
    console.log('picked', await name());
    await p.mouse.move(5, 5);
    now = Date.now();
    await sel.click();
    await p.keyboard.type('370783001250');
    await p.waitForSelector('.ant-select-item-option');
    await p.keyboard.press('Enter');
    await p.waitForFunction(() =>
      document.querySelector('.desk-context .ant-select').innerText.includes('东七村'),
    );
    times.search = Date.now() - now;
    await wait(2200);
    await s('search');
    await click('知识资料');
    await p.locator('.desk-entry').filter({ hasText: 'wf12_0.pdf' }).first().click();
    await p.waitForSelector('.desk-reader canvas');
    await wait(1400);
    await s('page1');
    await click('下一页');
    await wait(1100);
    await s('page2');
    await p.locator('.desk-reader nav button').filter({ hasText: '定位' }).first().click();
    await wait(1400);
    await theme();
    await wait(1500);
    await p.locator('.ev-open').first().click();
    await wait(800);
    await s('auditNight');
    await p.keyboard.press('Escape');
    await p.goto(base + '&run=' + process.env.VILLAGE_LISA_ID + '&data&lisa');
    await p.waitForSelector('.rs-gl[data-rendered=true]', { timeout: 45000 });
    await wait(1500);
    await s('lisa18');
    console.log('legend', await p.locator('.pr-legend').innerText());
    await click('3D');
    await wait(2000);
    await s('lisa3d');
    console.log(times);
    fs.writeFileSync('.tmp/times.json', JSON.stringify(times));
  } catch (e) {
    console.log(e.message.slice(0, 700));
    await s('err' + 'vtest');
    console.log((await p.locator('body').innerText()).slice(-560));
    process.exitCode = 1;
  } finally {
    await b.close();
  }
})();
