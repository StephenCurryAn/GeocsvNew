// Only synthetic_test_only observations. The optional live check sends the example questions, never data.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome' });
  const host = process.env.RESEARCH_HOST || 'http://127.0.0.1:5182';
  const p = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  p.setDefaultTimeout(15000);
  let plans = 0,
    warned = 0;
  const errors = [],
    sent = [];
  p.on('dialog', (d) => {
    if (d.type() === 'beforeunload') warned++;
    void d.accept();
  });
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('request', (r) => {
    if (r.url().endsWith('/guide/plan')) plans++;
    if (r.method() === 'POST') sent.push(r.postData() || '');
  });
  const shot = async (name, target) => {
    if (!process.env.SHOTS) return;
    if (target) await target.evaluate((n) => n.scrollIntoView({ block: 'start' }));
    await p.waitForTimeout(250);
    await p.screenshot({ path: process.env.SHOTS + '/' + name + '.png' });
  };
  async function ask(q) {
    await p.locator('#guide-question').fill(q);
    const [reply] = await Promise.all([
      p.waitForResponse((r) => r.url().endsWith('/guide/plan'), { timeout: 60000 }),
      p.locator('#guide-question').press('Enter'),
    ]);
    assert.ok(reply.ok(), await reply.text());
    const plan = await reply.json();
    await p.locator('.guide-title').waitFor();
    return plan;
  }
  try {
    await p.goto(host + '/?studio&planner');
    await p.getByLabel('规划模型').selectOption(process.env.MODEL_CHECK ? 'model' : 'local');
    await ask('我想知道六安市气温、降雨和空气质量之间有没有什么关系？');
    await p.locator('.gs-pairs input').first().uncheck();
    await p.getByRole('checkbox', { name: /Pearson/ }).uncheck();
    const t = await ask('按天、六安市城区、2022全年、日均PM2.5，数据来源在哪里找？');
    assert.equal(t.source, process.env.MODEL_CHECK ? 'model' : 'rules');
    assert.equal(t.design.intent.region, '六安市城区');
    assert.equal(t.design.intent.period, '2022 年');
    assert.equal(t.design.intent.scale, '按天');
    assert.deepEqual(t.table.methods, ['spearman']);
    assert.deepEqual(t.table.pairs, ['0-2', '1-2']);
    assert.equal(t.table.variables[2], '日均PM2.5');
    assert.deepEqual(t.design.questions, []);
    assert.doesNotMatch(await p.locator('fieldset').innerText(), /时间待确认|还需要确认|分析哪个时间段/);
    await shot('preparation-scope');
    await p.getByLabel('规划模型').selectOption('local');
    await p.getByText('修改条件', { exact: true }).click();
    await p.getByLabel('分析年份').fill('2023');
    await p.getByRole('button', { name: '应用条件' }).click();
    assert.match(await p.locator('.gp-scope').innerText(), /2023/);
    await ask('年份还不确定');
    assert.match(await p.locator('.gp-scope').innerText(), /待核实/);
    await ask('更正为2022年全年');
    await p.locator('.sources summary').click();
    await shot('preparation-sources', p.locator('.sources'));
    const files = ['weather', 'pm'].map((name) =>
      require('node:path').resolve(
        __dirname,
        '../../docs/sessions/21-research-planner/synthetic_test_only_' + name + '.csv',
      ),
    );
    await p.locator('.guide-role input[type=file]').setInputFiles(files);
    const approval = p.locator('.prep-approval input');
    await p.locator('.prep-bind').last().getByLabel('同键多行').selectOption('mean');
    assert.match(await p.locator('.prep-detail').first().innerText(), /范围外 1/);
    assert.match(await p.locator('.prep-detail').last().innerText(), /重复 1 组/);
    assert.ok(await p.getByText('确认并运行', { exact: true }).isDisabled());
    await shot('preparation-mapping', p.locator('.prep-sheet').first());
    await shot('preparation-review', p.getByText(/检查匹配与排除/));
    await p.setViewportSize({ width: 390, height: 844 });
    await shot('preparation-mobile', p.locator('.prep-bind').first());
    const overflow = await p.locator('.gp-scroll').evaluate((n) => n.scrollWidth - n.clientWidth);
    assert.ok(overflow <= 1, 'overflow ' + overflow);
    await p.setViewportSize({ width: 1440, height: 1000 });
    await approval.check();
    await p.locator('.prep-bind').first().getByLabel('单位').fill('°C');
    assert.ok(!(await approval.isChecked()), 'Editing the preview must reset approval');
    await approval.check();
    await p.route(
      '**/chats/*/results',
      (r) => r.fulfill({ status: 503, json: { error: 'synthetic save outage' } }),
      { times: 1 },
    );
    await p.getByText('确认并运行', { exact: true }).click();
    await p.getByRole('button', { name: '重试保存' }).waitFor();
    const [download] = await Promise.all([
      p.waitForEvent('download'),
      p.getByRole('button', { name: '下载本次结果' }).click(),
    ]);
    assert.match(download.suggestedFilename(), /GeoCSV-.*txt/);
    await p.getByRole('button', { name: '重试保存' }).click();
    await p.locator('.records summary').first().waitFor();
    const res = await p.locator('.gs-results').innerText();
    console.log(res);
    assert.match(res, /有效 5 行，排除未配对 1 行[\s\S]*秩相关 1\.000/);
    assert.match(res, /有效 6 行，排除未配对 0 行[\s\S]*秩相关 -1\.000/);
    assert.ok(sent.every((t) => !t.includes('station_raw_private')));
    await p.reload();
    await p.locator('.record-text').first().waitFor();
    assert.ok(warned > 0);
    await p.getByText('查看输入文件、匹配与处理规则').click();
    const text = await p.locator('.records').innerText();
    assert.doesNotMatch(text, /Pearson/);
    assert.match(text, /synthetic_test_only/);
    assert.match(text, /秩相关\s+-1.000/);
    assert.equal(await p.locator('.prep-sheet').count(), 0);
    await shot('preparation-recovery', p.locator('.records'));
    await p.getByText('新建对话', { exact: true }).click();
    await ask('我想知道南京市的征地和建成区的关系');
    await p.getByText('编辑步骤', { exact: true }).click();
    const count = plans,
      check = p.getByRole('checkbox', { name: /事件表按编码挂接/ });
    await check.uncheck();
    await p.locator('.step-change').waitFor();
    assert.match(await p.locator('.step-change').innerText(), /Pearson/);
    assert.equal(await p.locator('.guide-role').count(), 2);
    assert.doesNotMatch(await p.locator('.gp-goal').innerText(), /征地/);
    await shot('preparation-reversible', p.locator('.gs-editor'));
    await p.getByText('撤销更改', { exact: true }).click();
    const correlation = p.getByRole('checkbox', { name: /Pearson/ });
    assert.ok(await correlation.isChecked());
    await check.uncheck();
    await check.check();
    assert.ok(await correlation.isChecked());
    assert.equal(await p.locator('.guide-role').count(), 3);
    await correlation.uncheck();
    await check.uncheck();
    await check.check();
    assert.equal(await correlation.isChecked(), false);
    assert.equal(plans, count);
    await correlation.check();
    await check.uncheck();
    await p.waitForTimeout(650);
    await p.reload();
    await p.getByText('编辑步骤', { exact: true }).click();
    await check.check();
    assert.ok(await correlation.isChecked());
    assert.equal(plans, count);
    assert.deepEqual(errors, []);
    console.log('PASS: scope, correction, multi-file review, confirmation, privacy, recovery, undo, mobile');
  } catch (e) {
    console.log(
      errors,
      (
        await p
          .locator('.gp-scroll')
          .innerText()
          .catch(() => '')
      ).slice(-680),
    );
    await shot('preparation-error');
    throw e;
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
