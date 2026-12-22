import assert from 'node:assert/strict';
import test from 'node:test';
import {
  preset,
  validOutputs,
  add,
  remove,
  allowed,
  compare,
  sameGraph,
  fork,
} from '../src/features/research/flow/model.ts';

test('Moving a node has no effect on its artifact. A changed aggregation invalidates just its descendants and itself.', () => {
  const graph = preset();
  const outputs = Object.fromEntries(graph.nodes.map((n) => [n.id, { id: n.id }]));
  const next = structuredClone(graph);
  const branch = next.nodes.find((n) => n.id === 'pivot0');
  branch.params = Object.fromEntries(Object.entries(branch.params).reverse());
  assert.ok(sameGraph(graph, next));
  branch.x += 12;
  assert.ok(!sameGraph(graph, next));
  assert.deepEqual(validOutputs(next, { graph, outputs }), outputs);
  branch.params.stat = 'median';
  assert.deepEqual(Object.keys(validOutputs(next, { graph, outputs })), ['source', 'pivot1', 'check1']);
});
test('Filter insertion, type-safe connections, removal and fork preserve independent branches', () => {
  const graph = preset();
  const [next, key] = add(graph, graph.nodes[1], 'filter');
  const filter = next.nodes.find((s) => s.id === key);
  assert.equal(next.nodes[1].parent, key);
  assert.equal(next.nodes[3].parent, 'source');
  assert.ok(!allowed(next, filter, next.nodes[1]));
  assert.ok(!allowed(next, filter, filter));
  const [two, f] = add(next, filter, 'filter');
  assert.ok(
    !allowed(
      two,
      two.nodes.find((n) => n.id === f),
      filter,
    ),
  );
  assert.ok(sameGraph(remove(next, filter), graph));
  const [extra, id] = fork(next, next.nodes[1]);
  assert.equal(extra.nodes.length, 8);
  assert.equal(extra.nodes.find((n) => n.id === id).parent, key);
  assert.equal(extra.nodes.find((n) => n.parent === id).kind, 'diagnosis');
});
test('Group membership by stable code also works when the unit was filtered out', () => {
  const left = { codes: ['a', 'b'] },
    right = { codes: ['b', 'c'] };
  assert.deepEqual(compare(left, right), { same: ['b'], left: ['a'], right: ['c'] });
  assert.deepEqual(compare(undefined, right), { same: [], left: [], right: ['b', 'c'] });
});
