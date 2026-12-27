import { formInputs, roadVintage } from '../../../../server/src/modules/research/shared/formArchive.ts';
import type { Binding } from './Library';

export const stages = ['基期', '中期', '末期'];

export function yearIssues(years: number[], rasters?: Array<{ id: string; year?: number } | undefined>) {
  return stages.map((label, i) => {
    const year = years[i],
      file = rasters?.[i];
    if (file && rasters?.slice(0, i).some((a) => a?.id === file.id))
      return label + '与前期使用了同一份栅格，请换成对应年份的数据。';
    if (!Number.isInteger(year) || year < 1800 || year > 2200)
      return label + '需要填写 1800 至 2200 的四位年份。';
    if (file?.year && year !== file.year)
      return `${label}填写了 ${year}，所选栅格为 ${file.year} 年。请修正年份或更换栅格。`;
    if (i && years[i - 1] >= year)
      return `${label}须晚于${stages[i - 1]}（${years[i - 1]}）。请核对数据顺序。`;
    return '';
  });
}

// Only the built-in morphology archive has an implicit time window and OSM vintage.
export function studyPeriod(binding?: Binding) {
  const years = !binding
    ? formInputs.years
    : binding.mode === 'compute' || (binding.mode === 'join' && !binding.generic)
      ? binding.years
      : undefined;
  const window = years?.length
    ? years[0] + '–' + years[years.length - 1]
    : binding?.year
      ? String(binding.year)
      : '';
  const roads = !binding ? 'osm' : binding.mode === 'compute' ? binding.roads : undefined;
  const roadYear = roads
    ? (binding?.refs?.find((ref) => ref.id === roads)?.year ?? (roads === 'osm' ? roadVintage : undefined))
    : undefined;
  const limitation = '仅描述空间对应，不能推断因果';
  const road =
    roads &&
    (roads === 'osm' ? 'OSM ' : '路网 ') +
      (roadYear
        ? roadYear + (years?.length && roadYear > years[years.length - 1] ? ' 晚于变化窗口' : '')
        : '年份待核实');
  const label = [window, road, limitation].filter(Boolean).join(' · ');
  return { years, window, roadYear, limitation, label };
}

export function selectionLabel(
  k: number,
  custom: boolean,
  active: boolean,
  brush: number,
  total: number,
  group: number,
  pair?: [number, number],
) {
  const bins = custom ? '自选分组' : k + ' 分位';
  const scope = brush ? '框选 ' + brush : active ? bins + ' 同组 ' + group : '全域 ' + total;
  const sides = pair && active && !brush ? `左 3 分位 ${pair[0]} / 右 4 分位 ${pair[1]}` : '';
  return { scope, sides, label: [scope, sides].filter(Boolean).join(' · ') };
}
