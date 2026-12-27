import { readIntent, tablePlan, type Plan, type Intent, type TableStudy } from './shared/guide';

// Resolve explicit conditions before deciding whether a follow-up is just an explanation.
// The model's paraphrase is never a source of confirmed dates or measurements.
const time = /(?:按|逐|每)(?:天|日|月|年|周|小时|地区|站点)|日均|月均|年均|逐小时/g;
const year = /(?:19|20)\d{2}/g;
const qualifier = /(?:主城区|中心城区|城区|全市|市区|郊区|市域|全域)/;
const pollutant = /(?:日均|月均|年均)?\s*(?:PM\s*2[.．]5|PM10|AQI|NO2|O3|SO2)\b/gi;
const unsure = /未定|待定|不确定|不太确定|没定|再定|暂定|暂时不清楚|还没想好/;
export function editsScope(q: string) {
  return q.match(time) || q.match(year) || qualifier.test(q) || q.match(pollutant) || unsure.test(q);
}
function latest(q: string) {
  const segments = q.split(/(?:纠正为|更正为?|改为|改成|换成|改用|而是|应该是|写错了|不是.+?是)/);
  return segments[segments.length - 1];
}
export function tableScope(q: string, i: Intent, prior?: Intent) {
  const result = readIntent({
    region: i.region,
    scale: prior?.scale,
    period: prior?.period,
    uncertain: prior?.uncertain,
  });
  const unclear = new Set(result.uncertain);
  const set = (key: 'region' | 'period' | 'scale', value: string) => {
    result[key] = value;
    unclear.delete(key);
  };
  // Handle independent facets in any order and keep the last correction, including "2022 改为 2023".
  const years = q.match(year) ?? [];
  const periodParts = q.split(/[，,。；;、]/).filter((p) => p.match(year));
  const revised =
    periodParts.length === 1
      ? latest(periodParts[0]).match(year)
      : /(?:改成|改为|纠正|更正|换成)/.test(periodParts[periodParts.length - 1] || '')
        ? periodParts[periodParts.length - 1].match(year)
        : null;
  const use = revised?.length ? revised : years;
  if (use.length) set('period', [...new Set(use)].join('–') + ' 年');
  else if (/去年|今年|近.{1,4}年/.test(q)) set('period', i.period);
  const scales = q.match(time) ?? [];
  const named = scales.filter((x) => !x.endsWith('均'));
  const scale = named[named.length - 1] || scales[scales.length - 1];
  if (scale) set('scale', /日|天/.test(scale) ? '按天' : '按' + scale.replace(/^(按|逐|每)|均$/g, ''));
  else if (i.scale && q.includes(i.scale)) set('scale', i.scale);
  const match = q
    .replace(/^.*?(?:知道|了解|分析|研究|换到|改为|改成|范围为|范围是|查看|改成)/, '')
    .match(
      /(?:^|[，、,：:\s]|改为|改成|换到|换成|研究|知道|范围是|范围为|在|查看)([\u4e00-\u9fff]{2,8}?(?:市|省|自治区|县))(?=的|主城区|城区|中心城区|市区|[，、,。\s]|$)/,
    );
  const area = latest(q).match(qualifier)?.[0] || q.match(qualifier)?.[0];
  if (match || area || (i.region && q.includes(i.region))) {
    const region = (match?.[1] || i.region).replace(/(?:主城区|中心城区|城区|全市|市区|郊区|市域|全域)$/, '');
    set('region', region + (/全市|市域|全域/.test(area || '') ? '' : area || ''));
  } else if (prior?.region) result.region = prior.region;
  for (const part of q.split(/[，,。；;、]/)) {
    const ambiguous = unsure.test(part) || /还是|或者/.test(part);
    if (!ambiguous && !/不限|不限定|不指定/.test(part)) continue;
    const mark = (k: 'period' | 'scale' | 'region') => {
      result[k] = '';
      if (ambiguous) unclear.add(k);
      else unclear.delete(k);
    };
    if (/日期|时间|时段|年份|年度|(?:19|20)\d\d/.test(part)) mark('period');
    if (/尺度|频率|粒度|按月|按天|逐日|按日/.test(part)) mark('scale');
    if (/地区|地域|地点|范围|区域|城区/.test(part)) mark('region');
  }
  result.uncertain = [...unclear];
  return result;
}
export function refineVariables(t: TableStudy, q: string) {
  const variables = [...t.variables];
  const changes = latest(q).match(pollutant);
  const index = variables.findIndex((v) =>
    /空气质量|大气质量|空气污染|PM2[.．]5|PM10|AQI|NO2|O3|SO2/i.test(v),
  );
  if (changes?.length === 1 && index >= 0 && !/增加|加上|再加|加入|不要|不用|不确定|还是/.test(q)) {
    const v = changes[0].replace(/\s/g, '').replace('．', '.');
    if (!variables.includes(v)) variables[index] = v;
  }
  return { ...t, variables };
}

// On read only. Pre-scope planner drafts sometimes stored a free-text acknowledgement
// while leaving the corresponding table metadata empty. Preserve hand-picked methods and pairs.
export function restoreTableScope(turns: { question: string; plan: Plan }[]) {
  const last = turns[turns.length - 1];
  if (!last?.plan?.table || !last.plan.design?.intent || last.plan.design.intent.uncertain !== undefined)
    return;
  const { plan } = last;
  let scope = plan.design!.intent;
  let t = plan.table!;
  if (
    !Array.isArray(t.variables) ||
    !t.variables.every((v) => typeof v === 'string') ||
    !Array.isArray(t.pairs) ||
    !Array.isArray(t.methods)
  )
    return;
  for (let i = turns.length - 1; i >= 1; i--) {
    if (!turns[i - 1].plan.table) break;
    const q = turns[i].question;
    if (!editsScope(q)) continue;
    const parsed = tableScope(q, scope, scope);
    scope = readIntent({
      ...scope,
      region: parsed.region,
      period: scope.period || parsed.period,
      scale: scope.scale || parsed.scale,
    });
    t = refineVariables(t, q);
    break;
  }
  const next = tablePlan(t, scope, 'rules');
  if (
    next.title !== plan.title &&
    plan.title !== tablePlan(plan.table!, plan.design!.intent, plan.source).title
  )
    next.title = plan.title;
  next.design!.answer =
    '已按旧对话整理研究条件，请在「修改条件」中核对。此前仅在浏览器里的文件和结果无法恢复。';
  last.plan = next;
}
