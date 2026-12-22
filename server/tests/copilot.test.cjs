const test = require('node:test');
const assert = require('node:assert/strict');
const { validateGraph, executeGraph } = require('../src/modules/research/flowEngine');
const { compile, contextualize, evidence } = require('../src/modules/research/copilot');
const { ruleIntent } = require('../src/modules/research/copilotIntent');
const source = { id: 's', kind: 'source', x: 0, y: 0, params: {} };
const a = {
  id: 'a',
  kind: 'pivot',
  x: 308,
  y: 0,
  parent: 's',
  params: { row: 'base', col: 'edge', k: 3, stat: 'mean', metric: 'shareChange' },
};
const check = { id: 'check', kind: 'diagnosis', x: 616, y: 0, parent: 'a', params: { min: 3 } };
const graph = validateGraph({ nodes: [source, a, check] });
const rows = [0, 1, 2, 3].map((i) => ({
  code: String(i),
  name: '镇' + i,
  base: 1,
  edge: 2,
  road: i,
  shareChange: [0, 1, 2, 9][i],
}));
const init = executeGraph(graph, {}, rows, 'all', 'all');
const first = ruleIntent('排除路网密度低于 1 的街镇，再用中位数算一次');
const exp = compile(graph, 'a', undefined, first);
const run = executeGraph(exp.graph, init.outputs, rows, 'all', 'all');
test('copy-on-write keeps old artifacts, reuses identical experiments and diagnoses the new sample', () => {
  assert.equal(run.executed.length, 3);
  assert.deepEqual(run.outputs.a, init.outputs.a);
  const info = evidence(exp, run.outputs, rows, '1', first);
  assert.equal(info.b.count, 3);
  assert.equal(info.b.value, 2);
  assert.equal(info.diff, -1);
  assert.equal(info.a.value, 3);
  assert.deepEqual(info.removed, ['0']);
  assert.match(info.answer, /若新组仍用均值/);
  const repeat = compile(exp.graph, 'a', undefined, first);
  assert.equal(repeat.right.id, exp.right.id);
  assert.equal(repeat.graph.nodes.length, 6);
  assert.equal(graph.nodes.length, 3);
});
test('follow-ups inherit the operator and metric and replace a bound without mutating the previous graph', () => {
  const q = contextualize('那改成 2 呢？', exp.graph, exp.right);
  const next = compile(exp.graph, exp.right.id, 'a', ruleIntent(q));
  assert.equal(next.right.params.stat, 'median');
  assert.equal(next.graph.nodes.find((n) => n.id === next.right.parent).params.value, 2);
  assert.equal(exp.graph.nodes.find((n) => n.id === exp.right.parent).params.value, 1);
  const restored = compile(exp.graph, exp.right.id, 'a', ruleIntent('恢复全部样本'));
  assert.equal(restored.right.parent, 's');
  assert.throws(() => contextualize('改成 2', graph, a));
  const previous = compile(exp.graph, exp.right.id, 'a', ruleIntent('解释前后差异'));
  assert.equal(previous.left.id, 'a');
  assert.equal(previous.right.id, exp.right.id);
});
test('never subtracts different metrics or imputes excluded units', () => {
  const info = evidence(exp, run.outputs, rows, '0', first);
  assert.equal(info.diff, null);
  assert.equal(info.b.value, null);
  const intent = ruleIntent('统计值改为路网密度');
  const next = compile(graph, 'a', undefined, intent);
  const calc = executeGraph(next.graph, init.outputs, rows, 'all', 'all');
  assert.equal(evidence(next, calc.outputs, rows, '0', intent).diff, null);
  assert.throws(() => compile(graph, 'a', undefined, ruleIntent('对比 A 和 Z')));
  assert.throws(() => compile(graph, 'a', undefined, ruleIntent('列维度改为建成占比')));
});
test('a named town changes the tracked code and ambiguous or absent references are rejected', () => {
  const named = rows.map((r, i) => ({
    ...r,
    name: ['甲甲镇', '乙乙镇', '乙乙镇', '丙丙镇'][i],
    county: '区' + i,
  }));
  assert.equal(evidence(exp, run.outputs, named, '1', first, '对比 A 和 B，跟踪丙丙镇').focus, '3');
  assert.equal(evidence(exp, run.outputs, named, '1', first, '跟踪区2乙乙镇').focus, '2');
  assert.throws(() => evidence(exp, run.outputs, named, '1', first, '定位乙乙镇'));
  assert.throws(() => evidence(exp, run.outputs, named, '1', first, '跟踪不存在镇'));
});
test('empty populations can be inspected and never fabricate a top group', () => {
  const intent = ruleIntent('仅保留路网密度大于 10 的街镇');
  const p = compile(graph, 'a', undefined, intent);
  const calc = executeGraph(p.graph, init.outputs, rows, 'all', 'all');
  const info = evidence(p, calc.outputs, rows, '1', intent);
  assert.equal(info.b.count, 0);
  assert.equal(info.diff, null);
  assert.throws(() => evidence(p, calc.outputs, rows, '1', { action: 'top' }));
});
