// Use an unedited Weifang run. All experiments are additive.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const host = process.env.RESEARCH_HOST || 'http://127.0.0.1:5173';
const id = process.env.RESEARCH_RUN_ID;
const folder = path.resolve(__dirname, '../../.tmp/session13');
const url = host + '/api/research/flows/' + id;
async function main() {
  assert.match(id || '', /^[a-f0-9-]{36}$/);
  const initial = await (await fetch(url)).json();
  if (initial.revision)
    assert.equal(process.env.CONTINUE_EXPERIMENT, '1', 'Use a new run or explicitly continue this test');
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1536, height: 960 }, deviceScaleFactor: 1.25 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const btn = (name) => page.getByRole('button', { name, exact: true }).first().click();
  const snap = async (name, ms = 600) => {
    await page.waitForTimeout(ms);
    await page.screenshot({ path: path.join(folder, name + '.png') });
  };
  const select = () => page.getByLabel('追问基准分支');
  async function ask(q, reject = false) {
    const next = page.waitForResponse(
      (r) => r.url().endsWith('/dialogue') && r.request().method() === 'POST',
    );
    if (typeof q === 'number') await page.locator('.cp-ideas>button').nth(q).click();
    else {
      await page.getByLabel('研究问题').fill(q);
      await btn('发送并执行');
    }
    const response = await next;
    const data = await response.json();
    if (reject) {
      assert.equal(response.status(), 400);
      await page.locator('.cp-error').waitFor();
      return;
    }
    assert.ok(response.ok(), JSON.stringify(data));
    const t = data.turn;
    console.log(t.source, t.question, t.a.tag, t.b.tag, t.b.count, t.executed.length, t.diff);
    await page.waitForFunction(
      (node) =>
        document.querySelector('[aria-label="追问基准分支"]')?.value === node &&
        !document.querySelector('[aria-label="研究问题"]').disabled,
      t.b.node,
    );
    await page.locator('.cp-question').first().waitFor();
    assert.equal(await page.locator('.cp-turn p').innerText(), t.answer);
    return data;
  }
  try {
    page.setDefaultTimeout(18000);
    await page.goto(host + '/?studio&run=' + id + '&flow&copilot');
    await page.waitForSelector('.wf-actions button.wf-primary:enabled');
    if (!initial.revision) await btn('运行并同步');
    await page.waitForSelector('.cp-ideas>button');
    await select().selectOption('pivot0');
    await page.getByLabel('研究单元').selectOption('370724113');
    const ready = await (await fetch(url)).json();
    const inputs = ready.outputs;
    assert.equal(inputs.source.count, 122);
    await snap('light', 2600);
    await page.getByTitle('切换深浅主题').click();
    await snap('dark', 850);
    const cmp = await ask(0);
    assert.equal(cmp.turn.diff.toFixed(2), '-4.27');
    assert.equal(cmp.turn.added.length, 4);
    assert.equal(cmp.turn.b.n, 5);
    assert.equal(cmp.revision, ready.revision);
    await snap('sensitivity');
    const robust = await ask('极端值影响太大，换个稳健的统计量');
    assert.equal(robust.turn.source, 'semantic');
    assert.equal(robust.turn.b.params.stat, 'median');
    if (!Object.values(ready.graph.nodes).some((n) => n.params.stat === 'median'))
      assert.equal(robust.executed.length, 2);
    for (const [node, o] of Object.entries(inputs)) assert.equal(robust.outputs[node].id, o.id);
    await snap('semantic');
    const filtered = await ask('排除路网密度低于 1 的街镇，再用中位数算一次');
    assert.equal(filtered.turn.b.count, 95);
    assert.match(filtered.turn.answer, /等权/);
    assert.match(filtered.turn.answer, /未满足/);
    if (!ready.graph.nodes.some((n) => n.kind === 'filter')) assert.equal(filtered.executed.length, 3);
    await snap('filtered');
    await btn('用于工作台');
    await page.locator('.wf-scope-clear').waitFor();
    assert.match(await page.locator('.wf-scope-clear').innerText(), /95 \/ 122/);
    await page.locator('.rs-chat input').fill('那改成 2 呢？');
    await page.locator('.rs-chat input').press('Enter');
    await page.waitForSelector('.cp-ideas>button');
    assert.equal(await select().inputValue(), filtered.turn.b.node);
    assert.equal(await page.getByLabel('研究问题').inputValue(), '那改成 2 呢？');
    const changed = await ask('那改成 2 呢？');
    assert.equal(changed.turn.b.filters.length, 1);
    assert.equal(changed.turn.b.params.stat, 'median');
    assert.equal(changed.turn.b.params.k, 4);
    assert.ok(changed.turn.b.count < 95);
    const explain = await ask('解释前后差异');
    assert.equal(explain.turn.a.artifact, filtered.turn.b.artifact);
    assert.equal(explain.turn.b.artifact, changed.turn.b.artifact);
    assert.equal(explain.revision, changed.revision);
    await btn('双屏对比');
    assert.equal(await page.getByLabel('左侧分支').inputValue(), filtered.turn.b.node);
    assert.equal(await page.getByLabel('右侧分支').inputValue(), changed.turn.b.node);
    await btn('流程画布');
    assert.equal(await page.locator('.wf-node.done').count(), changed.graph.nodes.length);
    await snap('flow');
    await btn('AI 研究');
    await ask('预测人口增长，改为均值', true);
    const stale = await page.request.post(url + '/dialogue', {
      data: { question: '使用均值', revision: 0, focus: explain.turn.focus, base: 'pivot0', mode: 'local' },
    });
    assert.equal(stale.status(), 409);
    assert.equal((await (await fetch(url)).json()).revision, changed.revision);
    await page.reload();
    await page.waitForSelector('.cp-turn');
    assert.equal(await select().inputValue(), changed.turn.b.node);
    await page.locator('.cp-trail button').first().click();
    await page.locator('.wf-history .wf-stat').first().waitFor();
    assert.ok(
      (await page.locator('.wf-history aside').last().innerText()).includes(
        filtered.turn.b.artifact.slice(0, 8),
      ),
    );
    await btn('AI 研究');
    const finish = await ask('对比 A 和 B，跟踪柳山镇');
    assert.equal(finish.turn.focus, '370724113');
    assert.equal(finish.turn.diff.toFixed(2), '-4.27');
    await page.setViewportSize({ width: 1280, height: 768 });
    await snap('compact', 2200);
    await page.getByTitle('本次数据的追问记录').click();
    assert.ok((await page.locator('.cp-turn').count()) >= 6);
    await snap('history');
    assert.deepEqual(errors, []);
  } catch (e) {
    console.error(errors);
    await snap('error', 150);
    throw e;
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
