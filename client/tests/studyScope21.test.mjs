import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectionLabel, studyPeriod, yearIssues } from '../src/features/research/studyScope.ts';

test('period and road chronology follow the source, not another study', () => {
  const example = studyPeriod();
  assert.match(example.label, /2018–2023.*OSM 2025 晚于变化窗口.*不能推断因果/);
  const custom = {
    mode: 'compute',
    years: [2012, 2015, 2021],
    roads: 'local',
    refs: [{ id: 'local', year: 2017 }],
  };
  assert.match(studyPeriod(custom).label, /2012–2021.*路网 2017/);
  assert.doesNotMatch(studyPeriod(custom).label, /晚于|OSM/);
  assert.match(studyPeriod({ ...custom, refs: [] }).label, /路网 年份待核实/);
  assert.doesNotMatch(studyPeriod({ ...custom, mode: 'join', generic: true }).label, /2012|OSM|路网/);
  assert.doesNotMatch(studyPeriod({ mode: 'region', year: 2019 }).label, /2018|2025|OSM/);
});
test('check each period against pinned metadata, duplicate files and chronology', () => {
  const assets = [{ id: 'a', year: 1990 }, { id: 'b', year: 2000 }, { id: 'c' }];
  assert.deepEqual(yearIssues([1990, 2000, 2010], assets), ['', '', '']);
  assert.match(yearIssues([1990, 2001, 2010], assets)[1], /中期.*2001.*2000/);
  assert.match(yearIssues([1990, 2000, 2010], [...assets.slice(0, 2), assets[1]])[2], /同一份/);
  assert.match(yearIssues([1990, 2000, 1999])[2], /须晚于中期/);
  assert.match(yearIssues([1990, 200, 2010])[1], /四位/);
});
test('comparison never revives a cleared selection', () => {
  assert.equal(selectionLabel(3, false, false, 0, 46, 7, [7, 5]).label, '全域 46');
  assert.equal(
    selectionLabel(4, false, true, 0, 46, 5, [7, 5]).label,
    '4 分位 同组 5 · 左 3 分位 7 / 右 4 分位 5',
  );
  assert.equal(selectionLabel(4, false, false, 9, 46, 5, [9, 9]).label, '框选 9');
});
