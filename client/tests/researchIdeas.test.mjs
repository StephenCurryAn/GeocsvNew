import assert from 'node:assert/strict';
import test from 'node:test';
import { ideas, conditions } from '../src/features/research/flow/researchIdeas.ts';
import { preset } from '../src/features/research/flow/model.ts';
import { initial } from '../src/features/research/pivot.ts';
const rows = [0, 1, 2, 3].map((road, i) => ({
  code: String(i),
  name: '单元' + i,
  shareChange: i === 3 ? 25 : i,
  road,
}));
const out = { count: 4, cells: [{ codes: ['0'] }, { codes: ['1', '2', '3'] }] };
test('recommendations use the active sample, threshold and current statistic', () => {
  const prompts = ideas(rows, rows[0], initial, out, 3, false);
  assert.match(prompts[0].why, /低于阈值 3/);
  assert.match(prompts[0].question, /四分位/);
  assert.match(prompts[1].why, /1 个单元低于 1/);
  assert.match(prompts[2].why, /7.33/);
  const other = ideas(rows, rows[2], { ...initial, k: 4, stat: 'median' }, out, 5, false);
  assert.match(other[0].question, /三分位/);
  assert.match(other[2].question, /均值/);
});
test('an empty selection offers recovery and never fabricates measurements', () => {
  const graph = preset(initial, 'roads');
  const pivot = graph.nodes.find((n) => n.id === 'pivot1');
  assert.deepEqual(conditions(graph, pivot), ['路网密度 > 0 km/km²']);
  const prompts = ideas(rows, rows[0], initial, { cells: [], count: 0 }, 3, true);
  assert.equal(prompts.length, 1);
  assert.match(prompts[0].question, /恢复全部/);
});
