// Chrome regression with synthetic observations. Set MODEL_CHECK=1 for a live model request.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome' });
  const host = process.env.RESEARCH_HOST || 'http://127.0.0.1:5182';
  const p = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  p.on('dialog', (d) => d.accept());
  const errors = [];
  let plans = 0;
  p.setDefaultTimeout(36000);
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('request', (r) => {
    if (r.url().endsWith('/guide/plan')) plans++;
  });
  const shot = async (name) => {
    if (process.env.SHOTS) {
      await p.evaluate(() => document.fonts.ready);
      await p.waitForTimeout(250);
      await p.screenshot({ path: process.env.SHOTS + '/' + name + '.png' });
    }
  };
  async function ask(question) {
    const input = p.locator('#guide-question');
    await input.fill(question);
    const [r] = await Promise.all([
      p.waitForResponse((r) => r.url().endsWith('/guide/plan')),
      input.press('Enter'),
    ]);
    assert.ok(r.ok(), await r.text());
    const result = await r.json();
    await p.locator('.guide-title').waitFor();
    return result;
  }
  try {
    await p.goto(host + '/?studio&planner');
    await p.getByLabel('规划模型').selectOption(process.env.MODEL_CHECK ? 'model' : 'local');
    const result = await ask('你好，我想知道六安市的气温、降雨和空气质量之间有没有什么关系');
    if (process.env.MODEL_CHECK) assert.equal(result.source, 'model');
    assert.deepEqual(result.table.variables, ['气温', '降雨', '空气质量']);
    console.log(result.source, result.design.answer);
    assert.equal(await p.locator('.gs-pairs input').count(), 3);
    assert.equal(await p.locator('.guide-role').count(), 1);
    assert.doesNotMatch(await p.locator('fieldset').innerText(), /征地|栅格|路网|按街道|台账|单元边界|线网/);
    await p.getByLabel('解释Pearson 线性相关').click();
    await shot('steps-table');
    const pair = p.getByRole('checkbox', { name: '气温 与 降雨' });
    await pair.uncheck();
    const pearson = p.getByRole('checkbox', { name: /Pearson/ });
    await pearson.uncheck();
    await p.locator('.guide-role input[type=file]').setInputFiles({
      name: 'example.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(
        '日期,气温,降雨,空气质量\n2025-01-01,10,2,70\n2025-01-02,12,1,80\n2025-01-03,15,0,90\n2025-01-04,16,1,\n',
      ),
    });
    await p.getByText(/已绑定 · example/).waitFor();
    await p.locator('.prep-approval input').check();
    await p.getByText('确认并运行', { exact: true }).click();
    await p.locator('.gs-results').waitFor();
    const text = await p.locator('.gs-results').innerText();
    assert.match(text, /-1.000/);
    assert.match(text, /有效 3 行/);
    assert.doesNotMatch(text, /Pearson/);
    assert.equal(await p.locator('.gs-results>div').count(), 2);
    assert.equal(plans, 1);
    await shot('steps-results');
    await p.getByLabel('规划模型').selectOption('local');
    await ask('按天，2025年');
    assert.ok(!(await pair.isChecked()) && !(await pearson.isChecked()));
    await p.waitForTimeout(550);
    await p.reload();
    await pair.waitFor();
    assert.ok(!(await pair.isChecked()) && !(await pearson.isChecked()));
    await p.setViewportSize({ width: 390, height: 850 });
    await p.getByLabel('解释Spearman 秩相关').click();
    await shot('steps-mobile');
    assert.ok(await p.locator('.gs-editor').evaluate((n) => n.scrollWidth <= n.clientWidth + 1));
    await p.setViewportSize({ width: 1440, height: 1000 });
    await p.getByText('新建对话', { exact: true }).click();
    await ask('我想知道南京市的征地和建成区的关系');
    await p.getByText('编辑步骤', { exact: true }).click();
    const section = p.locator('.gs-editor');
    assert.doesNotMatch(await section.innerText(), /线网|路网|点位|人口标准化/);
    await section.getByLabel('解释事件表按编码挂接').click();
    await section.evaluate((n) => n.scrollIntoView({ block: 'start' }));
    await shot('steps-spatial');
    await section.getByRole('checkbox', { name: /两期分类/ }).check();
    assert.equal(await p.locator('.guide-role').count(), 4);
    assert.equal(plans, 3);
    await p.getByTitle('切换深浅主题').click();
    await section.evaluate((n) => n.scrollIntoView({ block: 'start' }));
    await shot('steps-dark');
    await p.getByText('新建对话', { exact: true }).click();
    await ask('我想了解学校点位的分布');
    await p.getByText('编辑步骤', { exact: true }).click();
    assert.match(await section.innerText(), /人口标准化/);
    assert.doesNotMatch(await section.innerText(), /台账|分类占比|征地|线网/);
    await p.getByText('新建对话', { exact: true }).click();
    await ask('你好');
    assert.equal(await p.locator('.gs-editor,.guide-save,.guide-role,.guide-actions').count(), 0);
    assert.deepEqual(errors, []);
    console.log('Steps, pair selection, local correlation, context, reload and mobile OK');
  } catch (e) {
    await shot('steps-error');
    throw e;
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
