import type { Intent, TableStudy } from './guideData.ts';
import { selectedPairs, selectedVariables, type ColumnSelection } from './observations.ts';

export type Row = Record<string, string>;
export type Sheet = {
  id: string;
  name: string;
  fields: string[];
  rows: Row[];
  key: string;
  object: string;
  sentinel: string;
};
export type Binding = { source: string; field: string; unit: string; duplicates: 'omit' | 'mean' | 'sum' };
export type Inputs = { sheets: Sheet[]; bindings: Binding[] };
export const emptyInputs = (): Inputs => ({ sheets: [], bindings: [] });
const normalize = (s: string) =>
  s
    .toLowerCase()
    .replace(/[\s_]/g, '')
    .replace(/^日均|^月均/, '');
export const unitOf = (s: string) => s.match(/[（([]([^()（）[\]]{1,16})[）)\]]$/)?.[1] ?? '';
export function assign(table: TableStudy, inputs: Inputs, sheets: Sheet[]) {
  const bindings = table.variables.map((name, i): Binding => {
    const old = inputs.bindings[i];
    if (old && sheets.some((s) => s.id === old.source) && old.field) return old;
    for (const s of sheets) {
      const field = s.fields.find((f) => normalize(f.replace(/[（([].*$/, '')) === normalize(name));
      if (field) return { source: s.id, field, unit: unitOf(field), duplicates: 'omit' };
    }
    return { source: sheets.length === 1 ? sheets[0].id : '', field: '', unit: '', duplicates: 'omit' };
  });
  return { sheets, bindings };
}
export function sheet(name: string, fields: string[], rows: Row[], id: string): Sheet {
  const date = fields.find((f) => /^(日期|时间|年月|年份|date|year|time|day|datetime)$/i.test(f.trim()));
  const obj = fields.find((f) =>
    /^(站号|站点|站点编号|区域编码|区县|地区|城市|station|station_id|city|code)$/i.test(f.trim()),
  );
  return {
    name,
    fields,
    rows,
    id,
    key: date || obj || fields.find((f) => /^(编号|id)$/i.test(f.trim())) || '',
    object: date ? obj || '' : '',
    sentinel: '',
  };
}
// Local calendar strings only. Never shift dates through UTC or match month rows against daily data.
export function calendar(raw: string) {
  const text = raw
    .trim()
    .replace(/年(?=\d)/g, '-')
    .replace(/月(?=\d)/g, '-')
    .replace(/[日月年]$/, '')
    .replace(/^(\d{4})(\d{2})(\d{2})?$/, (_, a, b, c) => a + '-' + b + (c ? '-' + c : ''));
  const m = text.match(
    /^((?:19|20)\d\d)(?:[-/.](\d{1,2})(?:[-/.](\d{1,2})(?:[ T](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?)?)?)?$/,
  );
  if (!m) return '';
  const y = Number(m[1]),
    mo = Number(m[2] || 1),
    d = Number(m[3] || 1);
  if (!mo || mo > 12 || !d || d > new Date(Date.UTC(y, mo, 0)).getUTCDate()) return '';
  return [m[1], m[2]?.padStart(2, '0'), m[3]?.padStart(2, '0')].filter(Boolean).join('-');
}
export function yearBounds(period: string) {
  const years = period.match(/(?:19|20)\d\d/g);
  return years ? [years[0], years[years.length - 1]] : undefined;
}
export const policies = { omit: '排除重复键整组', mean: '有效值求平均', sum: '有效值相加' };
export function prepare(table: TableStudy, scope: Intent, inputs: Inputs) {
  const used = selectedVariables(table),
    { sheets, bindings } = inputs;
  const sources = used.map((v) => {
    const b = bindings[table.variables.indexOf(v)];
    const s = sheets.find((f) => f.id === b?.source);
    if (!s || !b?.field || !s.fields.includes(b.field)) throw Error('请选择「' + v + '」的文件和数值列');
    if (!s.key) throw Error('请选择「' + s.name + '」的日期或编号列');
    if (s.key === s.object || [s.key, s.object].includes(b.field)) throw Error('日期、对象和数值列不能相同');
    return { s, b, v };
  });
  if (!sources.length) throw Error('请勾选要比较的指标');
  if (new Set(sources.map(({ s, b }) => s.id + ':' + b.field)).size !== used.length)
    throw Error('各指标不能重复使用同一列');
  if (sources.some(({ s }) => !!s.object) !== sources.every(({ s }) => !!s.object))
    throw Error('请为各表都指定观测对象，或全部留空并核对是否属于同一对象');
  const bounds = yearBounds(scope.period);
  const byDay = /按天|逐日|每日|按日/.test(scope.scale),
    byMonth = /按月|逐月|每月/.test(scope.scale);
  const byYear = /按年|逐年|每年/.test(scope.scale);
  const temporal = byDay || byMonth || byYear;
  if (bounds && bounds[0] > bounds[1]) throw Error('起始年份不能晚于结束年份，请修改分析时段');
  if (temporal && scope.period && !bounds) throw Error('请将相对时间改为具体年份，再核对数据');
  const key = '@key',
    cols: ColumnSelection = { key, values: table.variables.map((_, i) => '@' + i) };
  const union = new Map<string, Row>();
  const details = sources.map(({ s, b, v }) => {
    const col = cols.values[table.variables.indexOf(v)];
    const groups = new Map<string, { n: number; valid: number; sum: number }>();
    const missing = new Set(
      s.sentinel
        .split(/[,，]/)
        .map((x) => x.trim())
        .filter(Boolean),
    );
    let invalid = 0,
      outside = 0,
      blank = 0,
      nonNumeric = 0,
      duplicates = 0,
      omitted = 0,
      usable = 0;
    let start = '',
      end = '';
    const dates = new Set<string>();
    for (const row of s.rows) {
      const k = row[s.key]?.trim(),
        object = s.object ? row[s.object]?.trim() : '';
      if (!k || (s.object && !object)) {
        invalid++;
        continue;
      }
      let main = k;
      if (temporal) {
        const d = calendar(k);
        if (!d || (byDay && d.length !== 10) || (byMonth && d.length < 7)) {
          invalid++;
          continue;
        }
        if (bounds && (d.slice(0, 4) < bounds[0] || d.slice(0, 4) > bounds[1])) {
          outside++;
          continue;
        }
        main = d.slice(0, byYear ? 4 : byMonth ? 7 : 10);
        dates.add(main);
      }
      if (!start || main < start) start = main;
      if (!end || main > end) end = main;
      const id = JSON.stringify([main, object]);
      let group = groups.get(id);
      if (!group) {
        group = { n: 0, valid: 0, sum: 0 };
        groups.set(id, group);
        if (!union.has(id)) union.set(id, { [key]: id });
      }
      group.n++;
      const cell = row[b.field]?.trim();
      if (!cell || missing.has(cell)) {
        blank++;
        continue;
      }
      if (!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(cell) || !Number.isFinite(Number(cell))) {
        nonNumeric++;
        continue;
      }
      group.valid++;
      group.sum += Number(cell);
    }
    for (const [id, g] of groups) {
      if (g.n > 1) {
        duplicates++;
        if (b.duplicates === 'omit') {
          omitted += g.n;
          continue;
        }
      }
      if (!g.valid) continue;
      const value = b.duplicates === 'mean' ? g.sum / g.valid : g.sum;
      if (!Number.isFinite(value)) throw Error('汇总数值超出范围，请核对单位');
      union.get(id)![col] = String(value);
      usable++;
    }
    let gaps: number | undefined;
    if (temporal && bounds) {
      const a = Number(bounds[0]),
        z = Number(bounds[1]) + 1;
      const expected = byDay
        ? (Date.UTC(z, 0, 1) - Date.UTC(a, 0, 1)) / 86400000
        : (z - a) * (byMonth ? 12 : 1);
      gaps = expected - dates.size;
    }
    return {
      id: s.id,
      name: v,
      source: s.name,
      field: b.field,
      unit: b.unit || '单位未标注',
      policy: policies[b.duplicates],
      n: s.rows.length,
      invalid,
      outside,
      blank,
      nonNumeric,
      duplicates,
      omitted,
      usable,
      start,
      end,
      gaps,
    };
  });
  const rows = [...union.values()];
  const pairs = selectedPairs(table).map((p) => {
    const [l, r] = p.id.split('-').map(Number);
    const matched = rows.filter(
      (row) => row[cols.values[l]] !== undefined && row[cols.values[r]] !== undefined,
    ).length;
    return { ...p, matched, excluded: rows.length - matched };
  });
  const rules =
    (temporal
      ? (bounds ? '按' + scope.period + '筛选，' : '未限定数值年份，') + scope.scale + '对齐'
      : '按原始编号精确匹配，不自动筛选时间') +
    (sources[0].s.object ? '，同时匹配观测对象' : '，视为同一对象') +
    '。首尾空格移除，空值和非数值不补零。重复键按所选方式处理，不进行单位或时区换算。';
  return { rows, cols, details, pairs, rules, temporal };
}
export type Preview = ReturnType<typeof prepare>;
export function preview(table: TableStudy, scope: Intent, inputs: Inputs): { data?: Preview; issue: string } {
  try {
    const data = prepare(table, scope, inputs);
    return {
      data,
      issue: !data.rows.length
        ? '没有范围内的有效标识，请检查日期格式、年份与对象'
        : data.pairs.every((p) => !p.matched)
          ? '没有可配对的数值，请核对日期、对象或重复规则'
          : '',
    };
  } catch (e) {
    return { issue: (e as Error).message };
  }
}
