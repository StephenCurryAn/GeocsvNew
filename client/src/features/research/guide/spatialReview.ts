import Papa from 'papaparse';
import { calendar, yearBounds, type Row } from './prepare';
import type { Mapping } from './guideRun';
import type { Plan, Role } from './guideData';
export type SpatialData = Partial<Record<Role, Record<string, unknown>[]>>;
const value = (row: Record<string, unknown>, k: string) => String(row[k] ?? '').trim();

export function spatialReview(plan: Plan, raw: SpatialData, m: Mapping, date: string) {
  const details: string[] = [];
  let issue = '';
  let events: Row[] | undefined;
  const has = (id: Role) => plan.roles.some((r) => r.id === id);
  const boundary = (id: 'areas' | 'parentAreas', key: string) => {
    const codes = (raw[id] ?? []).map((r) => value(r, key)).filter(Boolean);
    const unique = new Set(codes);
    if (raw[id]) {
      const empty = raw[id]!.length - codes.length,
        repeats = codes.length - unique.size;
      details.push(
        (id === 'areas' ? '统计单元' : '上级单元') +
          ' · ' +
          key +
          ' · ' +
          unique.size +
          ' 个不同编码，空值 ' +
          empty +
          '，重复 ' +
          repeats,
      );
      if (!key || empty || repeats) issue = '边界需要逐行唯一、非空的区域编码';
    }
    return unique;
  };
  const areas = boundary('areas', m.code);
  if (has('eventTable') && raw.eventTable) {
    events = raw.eventTable as Row[];
    if (!m.eventId || !m.eventCode || m.eventId === m.eventCode) issue = '请分别选择事件编号和区域编码';
    if (date) {
      const bounds = yearBounds(plan.design?.intent.period || '');
      let start = '',
        end = '',
        bad = 0,
        outside = 0;
      events = events.filter((r) => {
        const d = calendar(value(r, date));
        if (!d) {
          bad++;
          return false;
        }
        if (bounds && (d.slice(0, 4) < bounds[0] || d.slice(0, 4) > bounds[1])) {
          outside++;
          return false;
        }
        if (!start || start > d) start = d;
        if (end < d) end = d;
        return true;
      });
      details.push(
        date +
          ' · ' +
          (bounds ? '按方案年份筛选' : '未指定具体年份') +
          ' · 保留 ' +
          events.length +
          ' 行' +
          (start ? '（' + start + ' 至 ' + end + '）' : '') +
          '，排除无效日期 ' +
          bad +
          ' 行、范围外 ' +
          outside +
          ' 行',
      );
      if (!events.length) issue = '日期筛选后无有效台账，请核对日期格式和研究年份';
    } else details.push('未选择日期列，不筛选台账。请确认已按研究期整理。');
    function matches(codes: Set<string>, column: string, rows: Row[]) {
      if (!codes.size || !column || !m.eventId) return;
      const seen = new Set<string>(),
        examples = new Set<string>();
      let blank = 0,
        hit = 0,
        miss = 0;
      for (const row of rows) {
        const key = value(row, m.eventId),
          code = value(row, column);
        if (!code || !key) blank++;
        else if (!codes.has(code)) {
          miss++;
          if (examples.size < 4) examples.add(code);
        } else {
          hit++;
          seen.add(JSON.stringify([key, code]));
        }
      }
      details.push(
        column +
          ' · 命中 ' +
          hit +
          '/' +
          rows.length +
          ' 行 · 缺键 ' +
          blank +
          ' · 漏配 ' +
          miss +
          (examples.size ? '（如 ' + [...examples].join('、') + '）' : '') +
          ' · 同事件同单元重复 ' +
          (hit - seen.size) +
          ' 行 · 去重后 ' +
          seen.size +
          ' 组',
      );
      if (!hit) issue = '没有匹配到台账，请检查编码、空值和前导零';
    }
    matches(areas, m.eventCode, events);
    if (has('parentAreas')) {
      if (!m.parentCode) issue = '请选择上级编码';
      matches(boundary('parentAreas', m.parentUnitCode), m.parentCode, events);
    }
    details.push(
      '编码去除首尾空格后精确匹配。缺键和漏配不计入命中。' +
        (plan.design?.intent.measure === 'records'
          ? '按记录保留重复行。'
          : '同一区域内按事件编号去重，跨区域分别计入。'),
    );
  }
  if (has('firstGrid')) {
    const id = m.targetClass.trim(),
      skip = m.ignore
        .trim()
        .split(/[，,\s]+/)
        .filter(Boolean);
    if (
      !id ||
      !Number.isInteger(Number(id)) ||
      skip.some((k) => !Number.isInteger(Number(k)) || Number(k) === Number(id))
    )
      issue = '请按图例核对目标类别和排除类别';
    details.push(
      '目标类别 ' +
        (id || '未填写') +
        ' · 排除 ' +
        (m.ignore || '无额外类别') +
        '。请手工核对年份、范围、投影、图例及像元对齐，栅格兼容性尚未验证。',
    );
  }
  return { details, issue, events };
}
export function filteredLedger(source: File, events: Row[]) {
  return new File([Papa.unparse(events)], source.name, { type: 'text/csv' });
}
