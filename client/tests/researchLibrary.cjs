// Integration test for the local study library. Fixtures are explicitly labelled and retained for replay.
const { chromium } = require('playwright');
const path = require('node:path'),
  assert = require('node:assert/strict'),
  fs = require('node:fs');
const folder = path.resolve(__dirname, '../../.tmp/fixture');
const docs = path.resolve(__dirname, '../../docs/sessions/11-dataset-library');
const home = process.env.RESEARCH_URL || 'http://127.0.0.1:5173/?studio&example';
async function main() {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  const p = await browser.newPage({ viewport: { width: 1536, height: 960 }, deviceScaleFactor: 1.25 });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.setDefaultTimeout(20000);
  const btn = (name) => p.getByRole('button', { name, exact: true }).first().click();
  const settle = async () => {
    await p.waitForSelector('.lib-row');
    await p.locator('.lib-drop button:enabled').waitFor();
  };
  const bind = async (label, filename) => {
    const select = p.getByLabel(label, { exact: true });
    const opt = select.locator('option').filter({ hasText: filename }).first();
    await select.selectOption(await opt.getAttribute('value'));
  };
  const shot = async (name, dir = docs) => {
    await p.mouse.move(120, 18);
    await p.waitForTimeout(1300);
    await p.screenshot({ path: path.join(dir, name + '.png') });
  };
  const matrix = async () => {
    await p.waitForSelector('.rs-matrix, .rs-wait [role=alert]', { timeout: 90000 });
    if (await p.locator('.rs-wait [role=alert]').count())
      throw Error(await p.locator('.rs-wait').innerText());
  };
  const result = async () => {
    await p.waitForURL(/run=/);
    await matrix();
    return (
      await p.request.get(
        new URL('/api/research/status?id=' + new URL(p.url()).searchParams.get('run'), home).href,
      )
    ).json();
  };
  const upload = async (files) => {
    const requests = [];
    function track(r) {
      if (r.url().endsWith('/research/assets') && r.request().method() === 'POST') requests.push(r);
    }
    p.on('response', track);
    await p.locator('.lib-drop input').setInputFiles(files);

    await p
      .locator('.lib-form footer [role]')
      .filter({ hasText: /新增|失败|错误|仅支持/ })
      .waitFor({ timeout: 60000 });
    await settle();
    p.off('response', track);
    const results = await Promise.all(requests.map((r) => r.json()));
    if (results.length !== files.length || results.some((r) => r.error)) throw Error(JSON.stringify(results));
    return results;
  };
  try {
    await p.goto(home);
    await matrix();
    await p.getByTitle('切换深浅主题').click();
    await p.getByTitle('沉浸浏览').click();
    await p.locator('.rs-time button').filter({ hasText: '2020' }).click();
    assert.match(await p.locator('.rs-readout').innerText(), /2020/);
    await shot('atlas');
    await p.getByTitle('返回分析').click();
    await p.getByTitle('添加数据').click();
    await settle();
    await shot('library');
    const inputs = ['boundary.geojson', 'roads.geojson', '2018.tif', '2020.tif', '2023.tif'].map((file) => ({
      name: '示例-' + file,
      mimeType: 'application/octet-stream',
      buffer: fs.readFileSync(path.join(folder, file)),
    }));
    const assets = await upload(inputs);
    assert.deepEqual(
      assets.map((a) => a.kind),
      ['boundary', 'roads', 'raster', 'raster', 'raster'],
    );
    await bind('边界面', '示例-boundary');
    await bind('车行道路', '示例-roads');
    for (const [i, year] of [2018, 2020, 2023].entries())
      await bind(['基期栅格', '中期栅格', '末期栅格'][i], '示例-' + year);
    await p.getByLabel('研究区名称').fill('示例县 · 模拟数据');
    assert.equal(await p.getByLabel('唯一编码').inputValue(), 'id');
    await btn('预览重算范围');
    await p.locator('.measure-review input[type=checkbox]').check();
    await btn('确认启动重算');
    await p.getByText('打开此版本').click({ timeout: 90000 });
    const a = await result();
    assert.equal(a.rows.length, 2);
    assert.deepEqual(
      a.rows.map((r) => r.code),
      ['A', 'B'],
    );
    assert.deepEqual(a.rows[0].series, [25, 40, 55]);
    assert.equal(a.binding.refs.length, 5);
    assert.equal(a.rows[0].shareChange, 30);
    console.log('Bound raster + vector run', a.runId);
    const roadResponse = p.waitForResponse((r) => r.url().endsWith('/roads'));
    await btn('导入道路');
    assert.equal((await roadResponse).status(), 200);
    await shot('tiny', folder);
    await p.reload();
    await matrix();
    assert.match(await p.locator('.rs-title').innerText(), /示例县/);
    await p.getByTitle('添加数据').click();
    await settle();
    const csv = '区号,base,edge,road,junction,distance,shareChange\nB,25,8,1,2,4,-4\nA,10,7,8,2,3,6\n';
    const file = { name: '示例-城市指标.csv', buffer: Buffer.from(csv), mimeType: 'text/csv' };
    await upload([file]);
    await btn('绑定指标表');
    await p.getByLabel('匹配编码').selectOption('road');
    await p.locator('.lib-match[data-ok=false]').waitFor();
    assert.match(await p.locator('.lib-match').innerText(), /边界未匹配 2/);
    await p.getByLabel('匹配编码').selectOption('区号');
    await p.locator('.lib-match[data-ok=true]').waitFor();
    assert.match(await p.locator('.lib-match').innerText(), /100.0%/);
    await p.getByLabel('研究区名称').fill('模拟指标挂接');
    await shot('join');
    const initial = p.url();
    await btn('核对并挂接指标');
    await p.waitForURL((url) => url.href !== initial);
    const joined = await result();
    assert.deepEqual(
      joined.rows.map((r) => r.shareChange),
      [6, -4],
    );
    assert.equal(joined.binding.mode, 'join');
    assert.match(await p.locator('.rs-state').innerText(), /挂接结果/);
    const duplicate = await p.request.post(new URL('/api/research/assets', home).href, {
      multipart: { file },
    });
    assert.equal((await duplicate.json()).duplicate, true);
    const mismatch = await p.request.post(new URL('/api/research/run', home).href, {
      data: { binding: { ...joined.binding, digests: {} } },
    });
    assert.equal(mismatch.status(), 400);
    const wrongType = await p.request.post(new URL('/api/research/run/preview', home).href, {
      data: { binding: { ...a.binding, boundary: a.binding.roads } },
    });
    assert.equal(wrongType.status(), 400);
    const date = await p.request.post(new URL('/api/research/run/preview', home).href, {
      data: { binding: { ...a.binding, years: [2020, 2018, 2023] } },
    });
    assert.equal(date.status(), 400);
    await p.getByTitle('添加数据').click();
    await settle();
    await btn('运行记录');
    await p.locator('.lib-history a').filter({ hasText: '示例县' }).first().click();
    await p.waitForURL('**/*' + a.runId + '&receipt');
    await p.getByText('打开此版本').click();
    await matrix();
    assert.equal(errors.length, 0, errors.join('\n'));
    console.log(
      'Verified CSV field mapping, reverse-order join, deduplication, refresh and history',
      joined.runId,
    );
  } catch (e) {
    console.error(e);
    console.error((await p.locator('body').innerText()).slice(-550));
    await shot('failure', folder);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
