const { chromium } = require('playwright'),
  assert = require('node:assert/strict'),
  fs = require('node:fs');
// Creates a private run and a finding in a fresh local guest session. No changes to the public study.
const host = process.env.RESEARCH_HOST || 'http://127.0.0.1:5182',
  root = host + '/?studio';
const dir = process.env.ARCHIVE_SCREENSHOTS;
if (dir) fs.mkdirSync(dir, { recursive: true });
(async () => {
  const b = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 1440, height: 960 }, acceptDownloads: true });
  p.setDefaultTimeout(12500);
  const failures = [];
  p.on('pageerror', (e) => failures.push(e.message));
  const btn = (name) => p.getByRole('button', { name, exact: typeof name === 'string' }).first();
  const shot = async (name) => {
    if (!dir) return;
    await p.waitForTimeout(['pivot', 'dual', 'reset', 'branches', 'evidence'].includes(name) ? 4600 : 550);
    await p.screenshot({ path: dir + '/wf-' + name + '.png' });
  };
  const click = async (name) => btn(name).click();
  const status = () => p.locator('.study-scope').first().innerText();
  const download = async (button) => {
    const [d] = await Promise.all([p.waitForEvent('download'), click(button)]);
    return fs.readFileSync(await d.path(), 'utf8');
  };
  const get = async (path) => (await p.request.get(host + '/api/research/' + path)).json();
  const publicFlow = 'flows/4370aa82-54de-463c-921b-d1b3bf1f88eb';
  try {
    await p.goto(root);
    await p
      .getByText(/潍坊.*建成空间演变/)
      .first()
      .click();
    await p.locator('.rs-canvas').waitFor();
    await p.waitForTimeout(900);
    const before = await get(publicFlow);
    assert.equal(before.graph.nodes.length, 5);
    await click('分析流程');
    await click(/^打开流程画布/);
    await p.getByText('公共快照 · 只读').waitFor();
    await shot('preview');
    await p.keyboard.press('Escape');
    await click('知识资料');
    await p.getByText('如何读这张透视表').waitFor();
    const lookup = p.getByLabel('查找公共资料');
    await lookup.fill('建成占比净变化');
    await p.locator('.archive-library summary').first().click();
    await p.locator('.archive-library details p').filter({ hasText: '百分点' }).waitFor();
    await shot('knowledge');
    await lookup.fill('');
    const pdf = p.locator('.archive-library a[href*="/file/"]').first();
    if (await pdf.count()) {
      console.log('Opening the published PDF');
      const [response, popup] = await Promise.all([
        p.context().waitForEvent('response', (r) => r.url().includes('/file/')),
        p.waitForEvent('popup'),
        pdf.click(),
      ]);
      assert.ok(response.ok());
      assert.equal(response.headers()['content-type'], 'application/pdf');
      await popup.close();
    }
    await p.keyboard.press('Escape');
    await click(/保存发现/);
    await p.getByText('直接导出当前明细 CSV').waitFor();
    await p.keyboard.press('Escape');
    await click('交叉透视');
    await click('2D');
    await p.locator('table button').filter({ hasText: 'n=25' }).first().click();
    await shot('pivot');
    await click('街镇明细');
    const rows = p.locator('.rs-bottom tbody tr');
    assert.equal(await rows.count(), 25);
    await rows.filter({ hasText: '石埠子镇' }).click();
    await click(/双屏/);
    assert.match(await status(), /左 3 分位 25.*右 4 分位 11.*明细跟随 3 分位 25/);
    console.log('active', await status());
    await shot('dual');
    const text = await download(/CSV/);
    assert.equal(text.trim().split('\n').length, 26);
    assert.match(text, /OSM 2025 晚于变化窗口/);
    await p.getByLabel('过滤明细').fill('xxx');
    await click('恢复全域');
    assert.equal(await rows.count(), 122);
    await click(/双屏/);
    await click(/双屏/);
    await click('3D');
    await shot('reset');
    assert.equal((await p.locator('.rs-canvas').innerText()).match(/全域 122 个街镇/g)?.length, 2);
    console.log('cleared', await status());
    assert.equal(await rows.count(), 122);
    await click('交叉透视');
    assert.equal(await p.locator('.rg-matrix button[aria-pressed="true"]').count(), 0);
    await click(/^数据集库/);
    await p.locator('.lib-year input').first().waitFor();
    for (const width of [1440, 390, 820]) {
      await p.setViewportSize({ width, height: 930 });
      await p.getByLabel('中期年份').scrollIntoViewIfNeeded();
      await shot('years' + width);
      const sizes = await p
        .locator('.lib-year input')
        .evaluateAll((es) =>
          es.map((e) => [e.value, e.clientWidth, e.scrollWidth, e.getBoundingClientRect().right]),
        );
      console.log(width, sizes);
      assert.ok(sizes.every((r, i) => r[0] === ['2018', '2020', '2023'][i] && r[1] >= r[2] && r[3] <= width));
    }
    await p.setViewportSize({ width: 1440, height: 960 });
    await p.getByLabel('中期年份').fill('2021');
    await p.locator('.lib-year [role=alert]').first().waitFor();
    await shot('invalid');
    assert.ok(await btn('预览重算范围').isDisabled());
    await p.getByLabel('中期栅格').selectOption('lc2023');
    assert.equal(await p.getByLabel('中期年份').inputValue(), '2023');
    assert.match(await p.locator('.lib-year').last().innerText(), /同一份/);
    await p.getByLabel('中期栅格').selectOption('lc2020');
    assert.ok(await btn('预览重算范围').isEnabled());
    await p.getByTitle('关闭数据集库').click();
    await click('分析流程');
    await click(/^打开流程画布/);
    await click('创建个人副本并打开画布');
    await p.locator('.wf-node').first().waitFor();
    await shot('canvas');
    assert.equal(await p.locator('.wf-node').count(), 5);
    const id = new URL(p.url()).searchParams.get('run');
    assert.ok(id);
    assert.notEqual('flows/' + id, publicFlow);
    const execute = async (button) => {
      const [res] = await Promise.all([
        p.waitForResponse((r) => r.url().endsWith('/execute')),
        click(button),
      ]);
      const data = await res.json();
      console.log('exec', res.status(), data.executed, data.error);
      assert.equal(res.status(), 200);
      await p.locator('[data-revision="' + data.revision + '"]').waitFor();
      return data;
    };
    const first = await execute('运行流程');
    assert.equal(first.executed.length, 5);
    await p.locator('.react-flow__node[data-id="pivot1"] b').click();
    await p.getByLabel('统计方式').selectOption('median');
    const step = await execute('仅运行此步');
    assert.deepEqual(step.executed, ['pivot1']);
    assert.equal(step.outputs.pivot0.id, first.outputs.pivot0.id);
    assert.ok(!step.outputs.check1);
    await shot('step');
    const remaining = await execute('运行流程');
    assert.deepEqual(remaining.executed, ['check1']);
    await click('双屏对比');
    await p.locator('.wf-side').first().waitFor();
    await shot('branches');
    const exportData = JSON.parse(await download('导出对比'));
    console.log(
      'export',
      exportData.period,
      exportData.branches.map((x) => [x.plan.stat, x.sampleCount, x.groupCount]),
    );
    const [saved] = await Promise.all([
      p.waitForResponse((r) => r.url().endsWith('/findings') && r.request().method() === 'POST'),
      click('保存发现'),
    ]);
    assert.ok(saved.ok());
    assert.equal((await get('evidence/' + id + '/findings'))[0].context.period.roadYear, 2025);
    await click('地图');
    await click('知识资料');
    await p.getByText('公共学科知识').waitFor();
    await shot('evidence');
    assert.match(exportData.period.label, /OSM 2025.*不能推断因果/);
    assert.deepEqual(
      exportData.branches.map((x) => [x.plan.stat, x.sampleCount, x.groupCount]),
      [
        ['mean', 122, 25],
        ['median', 122, 11],
      ],
    );
    await click('运行记录');
    await p.locator('.wf-history section button').first().click();
    await btn('下载节点结果').waitFor();
    const artifact = JSON.parse(await download('下载节点结果'));
    assert.match(artifact.period.label, /OSM 2025/);
    assert.equal(artifact.output.count, 122);
    await click('场景应用');
    await click(/新建场景/);
    const finding = p.locator('.sc-editor aside label').first();
    await finding.waitFor();
    assert.match(
      await finding.innerText(),
      /左样本 122.*组内 25.*右样本 122.*组内 11.*OSM 2025.*不能推断因果/s,
    );
    await shot('finding');
    assert.deepEqual(await get(publicFlow), before);
    await p.setViewportSize({ width: 390, height: 844 });
    await p.goto(root + '&example');
    const layers = p.getByTitle('图层与样式');
    await layers.waitFor();
    const rect = await layers.boundingBox();
    assert.ok(rect.x + rect.width <= 390);
    await layers.click();
    await click(/^数据集库/);
    await p.getByLabel('末期年份').scrollIntoViewIfNeeded();
    await shot('mobileYear');
    assert.deepEqual(failures, []);
    console.log('OK');
  } catch (e) {
    console.log('failure', e.stack?.slice(0, 800), failures);
    console.log((await p.locator('body').innerText()).slice(-465));
    await shot('err');
    process.exitCode = 1;
  } finally {
    await b.close();
  }
})();
