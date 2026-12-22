// Local integration test. Use a dedicated, completed 122-town Weifang run.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const run = process.env.RESEARCH_RUN_ID;
const host = process.env.RESEARCH_HOST || 'http://127.0.0.1:5173';
const folder = path.resolve(__dirname, '../../.tmp/workflow');
async function main() {
  assert.match(run || '', /^[a-f0-9-]{36}$/);
  const url = host + '/api/research/flows/' + run;
  const current = await (await fetch(url)).json();
  if (current.graph)
    assert.equal(
      process.env.ALLOW_TEST_RESET,
      '1',
      'Choose an unused run, or explicitly allow resetting the test flow',
    );
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  const p = await browser.newPage({ viewport: { width: 1536, height: 960 }, deviceScaleFactor: 1.25 });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  const btn = (name) => p.getByRole('button', { name, exact: true }).first().click();
  const snap = async (name, delay = 600) => {
    await p.waitForTimeout(delay);
    await p.screenshot({ path: path.join(folder, name + '.png') });
  };
  const node = (id) => p.locator('.wf-node[data-id="' + id + '"] header');
  const act = async (name) => {
    const next = p.waitForResponse((r) => r.url().endsWith('/execute'));
    await btn(name);
    const response = await next,
      result = await response.json();
    assert.ok(response.ok(), JSON.stringify(result.error));
    await p.waitForSelector('.wf[data-revision="' + result.revision + '"]');
    console.log(name, result.executed, result.revision);
    return result;
  };
  try {
    p.setDefaultTimeout(14000);
    await p.goto(host + '/?studio&run=' + run + '&flow');
    await p.waitForSelector('.wf-actions .wf-primary:enabled');
    await btn('模板');
    await p.locator('.wf-preset').first().click();
    const initial = await act('运行流程');
    assert.equal(Object.keys(initial.outputs).length, 5);
    assert.equal(initial.outputs.source.count, 122);
    const toggle = () => p.getByTitle('切换深浅主题').click();
    if (await p.locator('.wf.dark').count()) await toggle();
    await snap('canvas');
    await toggle();
    await snap('dark');
    await btn('分支对比');
    const unit = p.getByLabel('跟踪单元');
    const code = await unit.locator('option').filter({ hasText: '柳山镇' }).first().getAttribute('value');
    await unit.selectOption(code);
    const stats = await p.locator('.wf-number').allTextContents();
    console.log(stats);
    assert.match(stats[0], /7\.60.*n = 1/);
    assert.match(stats[1], /3\.33.*n = 5/);
    const delta = await p.locator('.wf-compare footer').textContent();
    assert.match(delta, /-4\.27/);
    assert.match(delta, /仅右组 · 4/);
    await btn('交换两侧');
    assert.match(await p.locator('.wf-compare footer').textContent(), /\+4\.27/);
    await btn('交换两侧');
    await btn('切到 3D');
    await p.locator('.wf-map canvas').first().waitFor();
    await snap('compare', 2100);
    await btn('只突出同组');
    await snap('group');
    await btn('流程画布');
    await node('pivot1').click();
    await btn('中位数');
    const step = await act('仅运行此步');
    assert.deepEqual(step.executed, ['pivot1']);
    for (const key of ['source', 'pivot0', 'check0'])
      assert.equal(step.outputs[key].id, initial.outputs[key].id);
    assert.equal(step.outputs.check1, undefined);
    const next = await act('运行流程');
    assert.deepEqual(next.executed, ['check1']);
    assert.equal(next.outputs.check1.upstream, step.outputs.pivot1.id);
    await btn('筛选');
    await p.getByLabel('筛选阈值').fill('1');
    const sub = await act('运行此步及下游');
    assert.equal(sub.executed.length, 3);
    const count = sub.outputs.pivot1.count;
    assert.ok(count > 0 && count < 122, 'subset count ' + count);
    assert.equal(sub.outputs.pivot0.id, initial.outputs.pivot0.id);
    await node('pivot1').click();
    await btn('复制分支');
    assert.equal(await p.locator('.wf-node').count(), 8);
    await p.getByTitle('撤销', { exact: true }).click();
    await p.locator('.wf-node').first().waitFor();
    assert.equal(await p.locator('.wf-node').count(), 6);
    await btn('运行记录');
    await p.locator('.wf-history section button').first().click();
    await p.getByRole('button', { name: /追溯上游/ }).click();
    await p.locator('.wf-history .wf-stat').first().waitFor();
    await snap('history');
    await btn('恢复该步参数');
    await btn('模板');
    const name = '路网密度筛选与中位数对照';
    let saved = p.locator('.wf-saved').filter({ hasText: name }).first();
    if (!(await saved.count())) {
      await p.getByLabel('模板名称').fill(name);
      await btn('另存为模板');
    }
    await saved.waitFor();
    await snap('template');
    const dl = p.waitForEvent('download');
    await saved.getByTitle('导出模板').click();
    const template = JSON.parse(await fs.readFile(await (await dl).path(), 'utf8'));
    assert.equal(template.graph.nodes.length, 6);
    assert.ok(!JSON.stringify(template).includes(run));
    await saved.getByText('套用').click();
    await p.waitForSelector('.wf-node.dirty');
    await p.getByTitle('撤销', { exact: true }).click();
    const drag = async (from, to) => {
      const box = await from.boundingBox();
      const x = box.x + box.width / 2,
        y = box.y + box.height / 2;
      const t = to && (await to.boundingBox());
      await p.mouse.move(x, y);
      await p.mouse.down();
      await p.mouse.move(x + 6, y + 6);
      await p.mouse.move(t ? t.x + t.width / 2 : x + 40, t ? t.y + t.height / 2 : y + 40, { steps: 9 });
      await p.mouse.up();
    };
    await drag(node('pivot0'));
    await p.getByText('有未保存改动').waitFor();
    assert.equal(await p.locator('.wf-node.done').count(), 6);
    await p.getByTitle('撤销', { exact: true }).click();
    await p.waitForTimeout(400);
    await drag(
      p.locator('.wf-node[data-id="source"] .source'),
      p.locator('.wf-node[data-id="pivot1"] .target'),
    );
    await p.waitForSelector('.wf-node[data-id="pivot1"].dirty');
    await p.getByTitle('撤销', { exact: true }).click();
    await node('pivot1').click();
    await btn('在工作台查看此分支');
    assert.match(await p.locator('.wf-scope-clear').innerText(), new RegExp(count + ' / 122'));
    await p.locator('.wf-scope-clear').click();
    await p.waitForSelector('.wf-scope-clear', { state: 'detached' });
    const put = async (revision, graph) => (await p.request.put(url, { data: { revision, graph } })).status();
    assert.equal(await put(sub.revision - 1, sub.graph), 409);
    const loop = structuredClone(sub.graph);
    const filter = loop.nodes.find((n) => n.kind === 'filter');
    filter.parent = filter.id;
    assert.equal(await put(sub.revision, loop), 400);
    assert.equal((await (await p.request.get(url)).json()).revision, sub.revision);
    const other = process.env.RESEARCH_SECOND_RUN;
    if (other) {
      assert.match(other, /^[a-f0-9-]{36}$/);
      assert.notEqual(other, run);
      const target = host + '/api/research/flows/' + other;
      const existing = await (await p.request.get(target)).json();
      assert.equal(existing.revision, 0, 'Use a new second test dataset');
      await btn('工作流');
      await p.waitForSelector('.wf-actions .wf-primary:enabled');
      await btn('模板');
      await saved.getByText('换数据').click();
      await p.locator('dialog.lib').getByText('运行记录').click();
      await p.locator('dialog.lib a[href*="' + other + '"]').click();
      await p.waitForURL((u) => u.searchParams.get('run') === other);
      await p.waitForSelector('.wf-actions .wf-primary:enabled');
      assert.equal(await p.locator('.wf-node').count(), 6);
      const rebound = await act('运行流程');
      assert.deepEqual(rebound.graph, template.graph);
      assert.equal(rebound.executed.length, 6);
      assert.equal((await (await p.request.get(url)).json()).revision, sub.revision);
      console.log('Rebound sample size', rebound.outputs.n1.count);
      await snap('rebind');
    }
    assert.deepEqual(errors, []);
    console.log('Passed, filtered towns', count);
  } catch (e) {
    console.error(errors, await p.locator('.wf-status').allTextContents());
    await snap('error', 50);
    throw e;
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
