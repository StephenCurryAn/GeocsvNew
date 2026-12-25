const { chromium } = require('playwright'),
  fs = require('fs'),
  assert = require('node:assert/strict');
process.env.RESEARCH_HOST ||= 'http://127.0.0.1:5181';
fs.mkdirSync('.tmp', { recursive: true });
(async () => {
  const b = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 1600, height: 1000 } });
  p.on('pageerror', (e) => (console.error(e.message), (process.exitCode = 1)));
  p.on('response', (r) => {
    if (r.status() >= 400 && r.url().includes('127.0')) console.log('problem', r.url(), r.status());
  });
  const wait = (ms) => p.waitForTimeout(ms),
    s = async (n) => {
      await wait(500);
      await p.screenshot({ path: '.tmp/' + n + '.png' });
    },
    base = process.env.RESEARCH_HOST + '/?studio',
    click = (t) => p.getByText(t, { exact: true }).first().click({ timeout: 8000 }),
    theme = () => p.getByTitle('切换深浅主题').click();
  try {
    const ready = async () => {
      await p.waitForFunction(
        () =>
          [...document.querySelectorAll('.sc-cover, .atlas-pair .plate')].every(
            (cover) => cover.querySelector('img')?.naturalWidth > 100,
          ),
        null,
        { timeout: 40000 },
      );
      await p.evaluate(() => document.fonts.ready);
    };
    const checkMap = async () => {
      assert.equal(await p.locator('.atlas-frame,.atlas-bordered,[title="图廓与经纬刻度"]').count(), 0);
      const maps = await p.locator('.rs-map').evaluateAll((nodes) =>
        nodes.map((map) => {
          const canvas = map.querySelector('.rs-gl').getBoundingClientRect();
          const parent = map.parentElement.getBoundingClientRect();
          const furniture = map.querySelector('.map-furniture');
          return {
            fills: Math.abs(canvas.width - parent.width) < 1 && Math.abs(canvas.height - parent.height) < 1,
            corner:
              !!furniture &&
              getComputedStyle(furniture).pointerEvents === 'none' &&
              furniture
                .getContext('2d')
                .getImageData(0, 0, furniture.width, furniture.height)
                .data.some((x) => x > 0),
          };
        }),
      );
      assert.ok(maps.length && maps.every((m) => m.fills && m.corner), JSON.stringify(maps));
      if (await p.locator('.sc-stage').count()) {
        const css = await p
          .locator('.sc-stage')
          .evaluate((el) => [getComputedStyle(el).padding, getComputedStyle(el).gap]);
        assert.deepEqual(css, ['0px', '1px']);
      }
    };
    const loaded = Promise.all(
      ['/api/research/regions', '/api/research/regions/tools'].map((path) =>
        p.waitForResponse((r) => new URL(r.url()).pathname === path && r.ok()).then((r) => r.finished()),
      ),
    );
    await p.goto(base);
    await loaded;
    await p.waitForSelector('.atlas-pair img');
    await ready();
    const icons = await p
      .locator('.atlas-tasks svg')
      .evaluateAll((nodes) => nodes.map((node) => node.clientWidth));
    assert.equal(icons.length, 4);
    assert.ok(icons.every((width) => width >= 20 && width <= 24));
    await s('start');
    await theme();
    await ready();
    await s('startDark');
    await theme();
    await p.goto(base + '&scenes');
    await p.waitForSelector('.sc-cover');
    await ready();
    await s('gallery');
    await theme();
    await ready();
    await s('galleryDark');
    await theme();
    await p.goto(base + '&run=ccc45881-2b4d-4e1c-8cd8-8456eb76abbd&data');
    await p.waitForSelector('.rs-gl[data-rendered=true]');
    await ready();
    await s('work');
    await checkMap();
    const pivot = await p.locator('.rg-matrix table').evaluate((t) => ({
      collapsed: getComputedStyle(t).borderCollapse,
      clear: [...t.querySelectorAll('th')].every(
        (th) => getComputedStyle(th).backgroundColor === 'rgba(0, 0, 0, 0)',
      ),
      selected: t.querySelectorAll('button[aria-pressed="true"]').length,
      fits: t.getBoundingClientRect().bottom <= t.closest('.rs-bottom').getBoundingClientRect().bottom,
    }));
    assert.deepEqual(pivot, { collapsed: 'collapse', clear: true, selected: 1, fits: true });
    assert.equal(await p.locator('.pr-panel summary[aria-current="true"]').count(), 1);
    assert.equal(await p.locator('.rs-gl').first().getAttribute('data-feature-count'), '9343');
    await theme();
    await wait(950);
    await p.mouse.move(2, 2);
    await s('workDark');
    await checkMap();
    await p.locator('.rs-mapbar .rs-seg').first().getByText('2D').click();
    await wait(1100);
    await checkMap();
    await p.mouse.move(2, 2);
    await s('workPlanDark');
    await p.locator('.rs-mapbar .rs-seg').first().getByText('3D').click();
    await theme();
    const exportMap = async (n) => {
      const dl = p.waitForEvent('download', { timeout: 30000 });
      await click('高清图版 ↓');
      const path = '.tmp/' + n + '.png';
      await (await dl).saveAs(path);
      const bytes = fs.readFileSync(path);
      assert.ok(bytes.readUInt32BE(16) >= 2500);
      console.log(n, bytes.readUInt32BE(16), bytes.readUInt32BE(20));
    };
    const open = async (city, i) => {
      if (i === 1) await p.goto(process.env.RESEARCH_HOST + '/?scene=' + city);
      else
        await p
          .locator('footer nav button')
          .nth(i - 1)
          .click();
      await p.waitForSelector('.sc-stage[data-chapter="' + i + '"] .rs-gl[data-rendered=true]', {
        timeout: 26000,
      });
      await wait(2250);
      if (i === 5) await p.waitForSelector('.desk-reader canvas[data-ready=true]');
      const expected = {
        chicago: ['89,661', '0.2672', '0.3189', '0.649'],
        weifang: ['+7.60', '68.4%', '58.07%', '0.2143', '1.6439'],
      };
      assert.ok((await p.locator('.sc-facts').innerText()).includes(expected[city][i - 1]));
      if (city === 'chicago' && i === 3)
        assert.match(await p.locator('.sc-detail').first().innerText(), /共有 1.*LINCOLN PARK/i);
      if (city === 'weifang' && i === 2) {
        const key = await p.locator('.sc-pick strong').innerText();
        console.log('town focus', key);
      }
      if (city === 'weifang' && i === 3)
        assert.equal(await p.locator('.sc-stage .rs-gl').first().getAttribute('data-feature-count'), '9343');
      console.log(city, i, (await p.locator('.sc-facts b').allTextContents()).join(' / '));
      await p.mouse.move(2, 2);
      await ready();
      await checkMap();
      const clashes = await p.evaluate(() => {
        const out = [];
        for (const map of document.querySelectorAll('.sc-pane')) {
          const used = [];
          for (const span of map.querySelectorAll('.geo-label span')) {
            if (getComputedStyle(span).visibility !== 'visible' || span.offsetWidth === 0) continue;
            const b = span.getBoundingClientRect();
            for (const old of used)
              if (
                old.b.left < b.right &&
                old.b.right > b.left &&
                old.b.top < b.bottom &&
                old.b.bottom > b.top
              )
                out.push([old.text, span.textContent]);
            used.push({ b, text: span.textContent });
          }
        }
        return out;
      });
      assert.deepEqual(clashes, []);
      await s(city + i);
      await theme();
      await p.mouse.move(2, 2);
      await wait(1400);
      await s(city + i + 'Dark');
      if ((city === 'weifang' && i === 1) || (city === 'chicago' && i === 3))
        await exportMap(city + 'PlateDark');
      await theme();
      await wait(550);
      if (city === 'weifang' && i === 1) await exportMap('weifangPlate');
      if (city === 'weifang' && i === 5) {
        await p.locator('.sc-evidence').last().click();
        await p.waitForSelector('.desk-reader canvas[data-ready=true]');
        await s('approval');
      }
      if (city === 'chicago' && i === 3) {
        for (const [text, ext] of [
          ['研究简报 ↓', 'md'],
          ['高清图版 ↓', 'png'],
        ]) {
          const dl = p.waitForEvent('download', { timeout: 24000 });
          await click(text);
          await (await dl).saveAs('.tmp/chicago.' + ext);
        }
      }
    };
    for (const city of ['chicago', 'weifang']) {
      for (const i of [1, 2, 3, 4, ...(city === 'weifang' ? [5] : [])]) await open(city, i);
    }
  } catch (e) {
    console.log(e.message.slice(0, 700));
    await s('err' + 'galleryQA');
    console.log((await p.locator('body').innerText()).slice(-560));
    process.exitCode = 1;
  } finally {
    await b.close();
  }
})();
