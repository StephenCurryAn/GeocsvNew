// Run against the two local development servers, serially, on the same machine.
const { chromium } = require('playwright');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const start = 'ccc45881-2b4d-4e1c-8cd8-8456eb76abbd',
  bh = '03d824e8-bfca-4598-8db3-5a51b0ce7afd',
  raw = '81687f03-d0fb-4793-921b-59f2caf3a120';
async function run() {
  const b = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  const results = {};
  try {
    for (const ver of [18, 19]) {
      const host = process.env['HOST' + ver] || 'http://127.0.0.1:' + (5160 + ver);
      const p = await b.newPage({ viewport: { width: 1600, height: 1000 } });
      const table = (results[ver] = {});
      for (const [name, id] of [
        ['first', start],
        ['otherVersion', bh],
        ['return', start],
      ]) {
        const t = Date.now();
        await p.goto(host + '/?studio&run=' + id + '&data');
        await p.waitForSelector('.rs-gl[data-rendered=true]', { timeout: 50000 });
        const ms = Date.now() - t;
        assert.equal(await p.locator('.rs-gl').getAttribute('data-feature-count'), '9343');
        const requests = await p.evaluate(() =>
          performance
            .getEntriesByType('resource')
            .filter((r) => r.name.includes('/geometry/') || r.name.includes('/status?'))
            .map((r) => ({
              resource: r.name.split('/research/')[1].split('?')[0].split('/')[0],
              transferBytes: r.transferSize,
              decodedBytes: r.decodedBodySize,
              ms: Math.round(r.duration),
              end: Math.round(r.responseEnd),
            })),
        );
        table[name] = { ms, requests };
        console.log(ver, name, ms, requests);
        if (ver === 19 && name === 'first') await p.screenshot({ path: '.tmp/work19.png' });
        if (ver === 19 && name === 'otherVersion')
          assert.equal(requests.filter((x) => x.resource === 'geometry' && x.transferBytes > 0).length, 0);
        await p.waitForTimeout(900);
      }
      if (ver === 19) {
        await p.goto(host + '/?scene=weifang&chapter=3');
        await p.waitForSelector('.rs-gl[data-settled="' + start + '"]', { timeout: 36000 });
        await p.waitForTimeout(4200);
        const t = Date.now();
        await p.locator('footer nav button').nth(3).click();
        await p.waitForSelector('.sc-stage[data-chapter="4"]');
        table.chapterTextMs = Date.now() - t;
        const ready = '.sc-stage .rs-gl[data-settled="' + raw + '"]';
        await p.waitForSelector(ready, { timeout: 20000 });
        await p.waitForSelector('.sc-stage .rs-gl[data-settled="' + bh + '"]', { timeout: 20000 });
        await p.waitForTimeout(150);
        await p.waitForFunction(() =>
          Array.from(document.querySelectorAll('.rs-gl')).every(
            (el) => el.dataset.settled && el.dataset.featureCount === '9343',
          ),
        );
        table.chapterRenderMs = Date.now() - t;
        console.log('chapter', table.chapterTextMs, table.chapterRenderMs);
      }
      await p.close();
    }
  } finally {
    fs.mkdirSync('.tmp', { recursive: true });
    fs.writeFileSync('.tmp/performance.json', JSON.stringify(results, null, 2));
    await b.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
