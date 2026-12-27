import Papa from 'papaparse';
import { request, runLink, type Plan, type Role, type Step } from './guideData';

type Field = {
  key: string;
  label: string;
  type: 'number' | 'category';
  unit?: string;
  origin?: { prop?: string };
};
type Run = { runId: string; binding: { fields: Field[] } };
type Project = { runId: string; fields: Field[] };
export type Bound = Partial<Record<Role, File>>;
export type Columns = Partial<Record<Role, string[]>>;
export type Mapping = {
  code: string;
  name: string;
  pointId: string;
  category: string;
  x: string;
  y: string;
  popCode: string;
  population: string;
  targetClass: string;
  ignore: string;
  eventId: string;
  eventCode: string;
  parentCode: string;
  parentUnitCode: string;
  parentUnitName: string;
  scaleMetric: string;
  parentMetric: string;
};
export type Outcome = { label: string; url: string; runId: string; stats?: string };
export async function columns(
  file: File,
  role: Role,
  preview?: (rows: Record<string, unknown>[]) => void,
): Promise<string[]> {
  if (['firstGrid', 'lastGrid', 'lines'].includes(role)) return [];
  const content = await file.text();
  let rows: Record<string, unknown>[];
  if (/\.csv$/i.test(file.name)) {
    if (role === 'areas' || role === 'parentAreas') throw Error('统计单元需要面 GeoJSON');
    const parsed = Papa.parse<Record<string, string>>(content, { header: true, skipEmptyLines: 'greedy' });
    if (parsed.errors.length || !parsed.data.length) throw Error('CSV 格式无效，请检查表头与编码');
    rows = parsed.data;
  } else {
    const data = JSON.parse(content);
    const features = data.type === 'FeatureCollection' ? data.features : [data];
    if (
      !Array.isArray(features) ||
      !features.length ||
      features.some(
        (f) =>
          !(role === 'areas' || role === 'parentAreas' ? ['Polygon', 'MultiPolygon'] : ['Point']).includes(
            f.geometry?.type,
          ),
      )
    )
      throw Error(role === 'areas' ? '请选择面 GeoJSON' : '请选择点 GeoJSON 或 CSV');
    rows = features.map((f) => f.properties || {});
  }
  preview?.(rows);
  return [...new Set(rows.slice(0, 200).flatMap(Object.keys))];
}
const find = (cols: string[] | undefined, re: RegExp) => cols?.find((k) => re.test(k)) || '';
export function mappings(cols: Columns): Mapping {
  return {
    scaleMetric: find(cols.areas, /^(road|road_density|路网密度|线网密度)$/i),
    parentMetric: find(cols.parentAreas, /^(road|road_density|路网密度|线网密度)$/i),
    eventId: find(cols.eventTable, /^(event_id|project_key|id|批次|批次号|批次编号|事件编号)$/i),
    eventCode: find(cols.eventTable, /^(code|unit_id|区域编码|街道编码|村编码|编码)$/i),
    parentCode: find(cols.eventTable, /^(parent_code|town_code|上级编码|街镇编码)$/i),
    parentUnitCode:
      find(cols.parentAreas, /^(code|id|adcode|编码|街道编码)$/i) || cols.parentAreas?.[0] || '',
    parentUnitName: find(cols.parentAreas, /^(name|名称|街道名称)$/i),
    code: find(cols.areas, /^(code|id|adcode|编码|街道编码|community_id)$/i) || cols.areas?.[0] || '',
    name: find(cols.areas, /^(name|名称|街道名称|community)$/i),
    pointId: '',
    category: find(cols.points, /^(category|type|类别|类型)$/i),
    x: find(cols.points, /^(x|lon|lng|longitude|经度)$/i),
    y: find(cols.points, /^(y|lat|latitude|纬度)$/i),
    popCode:
      find(cols.population, /^(code|id|adcode|编码|街道编码|community_id)$/i) || cols.population?.[0] || '',
    population: find(cols.population, /^(population|pop|人口|常住人口|人数)$/i),
    targetClass: '',
    ignore: '',
  };
}
async function lisa(runId: string, field: string) {
  const res = await fetch('/api/research/moran-study/' + runId, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ field, contiguity: 'queen', permutations: 9999, seed: 42 }),
  });
  const study = await res.json();
  if (!res.ok) throw Error(study.error || '空间统计失败');
  return request<Project>('/projects/' + runId, {
    kind: 'lisa',
    study: study.id,
    alpha: 0.05,
    correction: 'bh',
  });
}
function pickField(fields: Field[], label: RegExp) {
  const f = fields.find((f) => f.type === 'number' && label.test(f.label));
  if (!f) throw Error('找不到用于检验的指标');
  return f.key;
}
async function corr(runId: string, fields: Field[], requested: [string, string]): Promise<string> {
  const [a, b] = requested.map((key) => fields.find((f) => f.key === key && f.type === 'number'));
  if (!a || !b || a.key === b.key) throw Error('缺少方案指定的两个数值指标，请检查变量配对');
  const pairFields = [a, b];
  const response = await fetch('/api/research/status?excludeGeometry=1&id=' + encodeURIComponent(runId));
  const run = await response.json();
  if (!response.ok) throw Error(run.error || '读取研究失败');
  const { correlations } = await import('../scatter');
  const pairs = (run.rows || []).flatMap((r: Record<string, unknown>) =>
    typeof r[pairFields[0].key] === 'number' && typeof r[pairFields[1].key] === 'number'
      ? [
          {
            id: String(r.code),
            name: String(r.name),
            x: r[pairFields[0].key] as number,
            y: r[pairFields[1].key] as number,
          },
        ]
      : [],
  );
  const c = correlations(pairs);
  const fmt = (n: number | null) => (n === null ? '未定义' : n.toFixed(3));
  return (
    pairFields[0].label +
    ' × ' +
    pairFields[1].label +
    ' · n=' +
    pairs.length +
    ' · r=' +
    fmt(c.pearson) +
    ' · ρ=' +
    fmt(c.spearman)
  );
}
export async function executeBuiltin(plan: Plan, progress: (s: string) => void): Promise<Outcome[]> {
  const results: Outcome[] = [];
  if (plan.domain === 'weifang') {
    for (const scale of plan.selection) {
      progress('计算 ' + scale);
      const { runId, report } = await request<{
        runId: string;
        report: {
          compare: { scale: string; pearson: number | null; spearman: number | null; links: number }[];
        };
      }>('/weifang', { year: plan.year || 2020, scale });
      const row = report.compare.find((r) => r.scale === scale);
      const fmt = (n: number | null) => (n == null ? '未定义' : n.toFixed(3));
      results.push({
        label: plan.alternatives.find((a) => a.id === scale)?.label || scale,
        url: runLink(runId),
        runId,
        stats: row ? '关联 ' + row.links.toLocaleString() + ' 次 · ρ=' + fmt(row.spearman) : undefined,
      });
    }
    return results;
  }
  if (plan.domain !== 'chicago') throw Error('请选择内置研究');
  progress('载入芝加哥原始数据');
  const root = await request<{ runId: string }>('/chicago', {});
  const cats: Record<string, string[]> = {
    street: ['Pothole in Street Complaint'],
    alley: ['Alley Pothole Complaint'],
    both: ['Pothole in Street Complaint', 'Alley Pothole Complaint'],
  };
  // Keep every selected definition and its LISA on a single versioned project.
  const categories = [...new Set(plan.selection.flatMap((choice) => cats[choice]))];
  let result = await request<Project>('/projects/' + root.runId, {
    kind: 'categories',
    categories,
    labels: { 'Pothole in Street Complaint': '街道坑洞投诉', 'Alley Pothole Complaint': '巷道坑洞投诉' },
  });
  const street = plan.selection.some((x) => x === 'street' || x === 'both')
    ? pickField(result.fields, /^街道坑洞投诉$/)
    : '';
  const alley = plan.selection.some((x) => x === 'alley' || x === 'both')
    ? pickField(result.fields, /^巷道坑洞投诉$/)
    : '';
  let both = '';
  if (plan.selection.includes('both')) {
    result = await request<Project>('/projects/' + result.runId, {
      kind: 'formula',
      label: '全部坑洞投诉',
      unit: '条',
      expression: '[' + street + '] + [' + alley + ']',
    });
    both = pickField(result.fields, /^全部坑洞投诉$/);
  }
  for (const choice of plan.selection) {
    progress('计算 ' + choice);
    const field = choice === 'street' ? street : choice === 'alley' ? alley : both;
    if (plan.steps.some((s) => s.id === 'lisa' && s.enabled)) {
      progress('计算 LISA · ' + choice);
      result = await lisa(result.runId, field);
    }
    const cluster = result.fields.find(
      (f) =>
        f.origin?.prop === 'cluster' &&
        (f.origin as { options?: { field: string } }).options?.field === field,
    )?.origin as { globalI?: number; globalP?: number } | undefined;
    const stats = plan.steps.some((s) => s.id === 'correlation' && s.enabled)
      ? await corr(result.runId, result.fields, [street, alley])
      : cluster
        ? 'I = ' + cluster.globalI?.toFixed(4) + ' · p = ' + cluster.globalP?.toFixed(4)
        : undefined;
    results.push({
      label: plan.alternatives.find((a) => a.id === choice)?.label || choice,
      url: runLink(
        result.runId,
        plan.steps.some((s) => s.id === 'lisa' && s.enabled),
      ),
      runId: result.runId,
      stats,
    });
  }
  return results;
}
export async function executeCustom(
  plan: Plan,
  files: Bound,
  m: Mapping,
  progress: (s: string) => void,
): Promise<Outcome[]> {
  const enabled = (id: Step) => plan.steps.some((s) => s.id === id && s.enabled);
  if (!files.areas || !m.code) throw Error('请绑定统计单元与编码列');
  if (enabled('eventMatch') && enabled('count')) throw Error('事件表与点位计数请分开执行');
  if (plan.design?.blockers.length) throw Error(plan.design.blockers.join(' '));
  const raster = enabled('first') || enabled('change');
  const ignored = m.ignore.trim()
    ? m.ignore
        .trim()
        .split(/[，,\s]+/)
        .map(Number)
    : [];
  if (
    raster &&
    (!m.targetClass.trim() ||
      !Number.isInteger(Number(m.targetClass)) ||
      !ignored.every(Number.isInteger) ||
      ignored.includes(Number(m.targetClass)))
  )
    throw Error('请按栅格图例填写目标类别整数，排除类别不能包含目标类别');
  if (enabled('eventMatch') && (!m.eventId || !m.eventCode || m.eventCode === m.eventId))
    throw Error('请分别指定事件主键和单元编码列');
  if (
    enabled('change') &&
    files.firstGrid &&
    files.lastGrid &&
    (files.firstGrid === files.lastGrid ||
      (files.firstGrid.name === files.lastGrid.name &&
        files.firstGrid.size === files.lastGrid.size &&
        files.firstGrid.lastModified === files.lastGrid.lastModified))
  )
    throw Error('两期栅格不能使用同一文件');
  let result: Project | undefined;
  let auditText = '';
  async function base(area: File, code: string, name: string, title: string) {
    const form = new FormData();
    form.append('areas', area);
    form.append('config', JSON.stringify({ code, name, title }));
    const run = await request<Run>('/guide/base', form);
    return { runId: run.runId, fields: run.binding.fields } as Project;
  }
  async function events(project: Project, code: string, source = files.eventTable) {
    if (!source || !m.eventId || !code) throw Error('请绑定事件表、事件主键与对应编码列');
    const form = new FormData();
    form.append('csv', source);
    form.append(
      'config',
      JSON.stringify({ kind: 'events', name: source.name, mapping: { event: m.eventId, code } }),
    );
    return request<Project>('/projects/' + project.runId, form);
  }
  async function scaleCorr(project: Project, metric: string) {
    const x = project.fields.find((f) => f.label === metric && f.type === 'number');
    const y = project.fields.find((f) => f.label === '事件关联密度' && f.type === 'number');
    if (!x || !y || x.key === y.key) throw Error('请选择子级与上级边界中的数值对照指标');
    return corr(project.runId, project.fields, [x.key, y.key]);
  }
  if (enabled('scaleCompare') && (!m.scaleMetric || !m.parentMetric))
    throw Error('请绑定子级和上级数值对照指标');
  const outcomes: Outcome[] = [];
  if (enabled('eventMatch')) {
    progress('创建统计单元');
    result = await base(files.areas, m.code, m.name, plan.title);
    progress('匹配事件并审计');
    result = await events(result, m.eventCode);
    const links = result.fields.find((f) => f.origin?.prop === 'links');
    if (!links || !files.eventTable) throw Error('无法读取事件审计');
    const audit = await request<{ total: number; matched: number; issues: { row: number }[] }>(
      '/projects/' + result.runId + '/audit/' + links.key,
    );
    auditText = '命中 ' + audit.matched + '/' + audit.total + ' 条 · 漏配 ' + audit.issues.length + ' 条';
    if (enabled('rollup')) {
      if (!files.parentAreas || !m.parentUnitCode || !m.parentCode)
        throw Error('请绑定上级边界与事件表上级编码');
      progress('按事件主键上卷去重');
      const parentBase = await base(
        files.parentAreas,
        m.parentUnitCode,
        m.parentUnitName,
        plan.title + ' · 上级',
      );
      const parent = await events(parentBase, m.parentCode);
      const stats = enabled('scaleCompare') ? await scaleCorr(parent, m.parentMetric) : undefined;
      outcomes.push({ label: '上级全量', url: runLink(parent.runId), runId: parent.runId, stats });
      const parsed = Papa.parse<Record<string, string>>(
        (await files.eventTable.text()).replace(/^\uFEFF/, ''),
        {
          header: true,
          skipEmptyLines: 'greedy',
          transformHeader: (x) => x.trim(),
        },
      );
      if (parsed.errors.length) throw Error('事件表解析失败');
      const missed = new Set(audit.issues.map((x) => x.row));
      const matched = parsed.data.filter((_, i) => !missed.has(i + 1));
      if (!matched.length) throw Error('子级没有可上卷的事件');
      const subset = new File(
        [Papa.unparse({ fields: parsed.meta.fields || [], data: matched })],
        'matched-' + files.eventTable.name,
        { type: 'text/csv' },
      );
      const same = await events(parentBase, m.parentCode, subset);
      const sameStats = enabled('scaleCompare') ? await scaleCorr(same, m.parentMetric) : undefined;
      outcomes.push({
        label: '上级 · 子级命中同源',
        url: runLink(same.runId),
        runId: same.runId,
        stats: sameStats,
      });
    }
  }
  if (enabled('count')) {
    if (!files.points) throw Error('请绑定事件或设施点位');
    const form = new FormData();
    form.append('boundaries', files.areas);
    form.append('points', files.points);
    if (enabled('rate')) {
      if (!files.population || !m.popCode || !m.population) throw Error('请绑定人口表及其字段');
      form.append('population', files.population);
    }
    form.append(
      'config',
      JSON.stringify({
        title: plan.title,
        boundary: { code: m.code, name: m.name },
        point: { id: m.pointId, category: m.category, x: m.x, y: m.y },
        population: enabled('rate') ? { code: m.popCode, value: m.population } : undefined,
        per: 10000,
        includeBoundary: false,
      }),
    );
    progress('点位归属与统计');
    const counted = await request<Run>('', form);
    if (result) {
      const keys = counted.binding.fields
        .filter((f) => f.type === 'number' && !/面积|人口/.test(f.label))
        .map((f) => f.key);
      result = await request<Project>('/projects/' + result.runId, {
        kind: 'join',
        from: counted.runId,
        keys,
      });
    } else result = { runId: counted.runId, fields: counted.binding.fields };
  }
  if (enabled('density') || raster) {
    const form = new FormData();
    form.append('areas', files.areas);
    if (enabled('density')) {
      if (!files.lines) throw Error('请绑定线网');
      form.append('lines', files.lines);
    }
    if (raster) {
      if (!files.firstGrid) throw Error('请绑定分类栅格');
      form.append('firstGrid', files.firstGrid);
      if (enabled('change')) {
        if (!files.lastGrid) throw Error('请绑定末期栅格');
        form.append('lastGrid', files.lastGrid);
      }
    }
    form.append(
      'config',
      JSON.stringify({
        title: plan.title + ' · 空间测度',
        code: m.code,
        name: m.name,
        steps: [
          ...(enabled('density') ? ['density'] : []),
          ...(enabled('change') ? ['change'] : enabled('first') ? ['first'] : []),
        ],
        category: Number(m.targetClass),
        ignore: raster ? ignored : [],
      }),
    );
    progress('计算线网与栅格指标');
    const measured = await request<Run>('/measure', form);
    if (result) {
      progress('合并空间指标');
      const keys = measured.binding.fields
        .filter((f) => f.type === 'number' && f.label !== '区域面积')
        .map((f) => f.key);
      result = await request<Project>('/projects/' + result.runId, {
        kind: 'join',
        from: measured.runId,
        keys,
      });
    } else result = { runId: measured.runId, fields: measured.binding.fields };
  }
  if (!result) throw Error('请选择可执行的计算步骤');
  const project = result;
  function metric(index: number) {
    const label = enabled('scaleCompare') ? m.scaleMetric : plan.design?.metrics[index]?.field;
    // Appended fields can have a suffix when the boundary already had a column with that label.
    const selected = [...project.fields]
      .reverse()
      .find((f) => f.type === 'number' && (f.label === label || f.label.replace(/ · \d+$/, '') === label));
    if (!selected) throw Error('没有生成指定指标 · ' + label);
    return selected.key;
  }
  const correlation = enabled('scaleCompare')
    ? await scaleCorr(result, m.scaleMetric)
    : enabled('correlation')
      ? await corr(result.runId, result.fields, [metric(0), metric(1)])
      : '';
  const stats = [correlation, auditText].filter(Boolean).join(' · ');
  if (enabled('lisa')) {
    progress('计算 LISA');
    result = await lisa(result.runId, metric(0));
  }
  return [
    { label: plan.title, url: runLink(result.runId, enabled('lisa')), runId: result.runId, stats },
    ...outcomes,
  ];
}
