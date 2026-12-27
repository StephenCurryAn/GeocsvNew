const { test } = require('node:test');
const assert = require('node:assert/strict');
const llm = require('../src/integrations/llm/client');
const { planGuide } = require('../src/modules/research/guide');
const { planIntent } = require('../src/modules/research/copilotIntent');
const { agentInfo, agentMode } = require('../src/modules/research/researchAgent');

test('the shared gateway limits output, validates before execution and isolates local mode', async (t) => {
  const vars = {
    LLM_BASE_URL: 'https://api.deepseek.com',
    LLM_PLANNER_MODEL: 'test-model',
    ALIYUN_API_KEY: 'not-a-credential',
  };
  for (const [k, v] of Object.entries(vars)) {
    const before = process.env[k];
    process.env[k] = v;
    t.after(() => {
      if (before === undefined) delete process.env[k];
      else process.env[k] = before;
    });
  }
  const requests = [];
  let result = {
    steps: ['eventMatch', 'correlation'],
    answer: '按街道比较征地活动。',
    hypothesis: '是否有关？',
    data: [
      { role: 'areas', tip: '先统一边界版本。' },
      { role: 'points', tip: '无关建议' },
    ],
  };
  t.mock.method(llm, 'getLLMClient', () => ({
    chat: {
      completions: {
        create: async (body, config) => {
          requests.push({ body, config });
          if (result instanceof Error) throw result;
          return { choices: [{ message: { content: JSON.stringify(result) } }] };
        },
      },
    },
  }));
  assert.equal(agentInfo().provider, 'DeepSeek');
  assert.throws(() => agentMode('other'));
  const q = '南京市的征地与建成区有什么关系';
  assert.equal((await planGuide(q, undefined, 'local')).source, 'rules');
  assert.equal(requests.length, 0);
  const p = await planGuide(q);
  assert.equal(p.agent.provider, 'DeepSeek');
  assert.deepEqual(p.design.guidance.tips, { areas: '先统一边界版本。' });
  assert.deepEqual(
    p.roles.map((r) => r.id),
    ['areas', 'eventTable', 'firstGrid'],
  );
  assert.equal(requests[0].config.maxRetries, 0);
  assert.equal(requests[0].body.thinking.type, 'disabled');
  assert.equal(requests[0].body.response_format.type, 'json_object');
  result = { steps: ['run_sql'], answer: '结果显示存在相关' };
  const safe = await planGuide(q);
  assert.equal(safe.source, 'rules');
  assert.match(safe.agent.fallback, /可验证/);
  assert.doesNotMatch(safe.design.answer, /结果显示/);
  result = new Error('simulated timeout with private information');
  await assert.rejects(planGuide(q, undefined, 'model'), /云端模型暂不可用/);
  const offline = await planGuide(q);
  assert.equal(offline.source, 'rules');
  assert.doesNotMatch(JSON.stringify(offline), /private information/);
  result = { action: 'branch', patch: { stat: 'median' } };
  const current = { row: 'base', col: 'edge', metric: 'road', k: 3, stat: 'mean', rows: ['hidden-values'] };
  await planIntent('换成中位数', current, 'model', [
    { key: 'extra_0123456789abcdef', type: 'number', label: '学校', origin: { path: 'private-data.csv' } },
  ]);
  const projection = requests.at(-1).body.messages[1].content;
  assert.match(projection, /学校/);
  assert.doesNotMatch(projection, /private-data|hidden-values/);
  delete process.env.ALIYUN_API_KEY;
  assert.equal(agentInfo().configured, false);
  assert.equal((await planGuide(q)).source, 'rules');
  await assert.rejects(planGuide(q, undefined, 'model'), /未配置/);
});
