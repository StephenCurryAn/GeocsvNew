/** Display precision follows the statistic and the field's unit. Values remain unchanged. */
export function formatNumber(
  value: number | null | undefined,
  options: { unit?: string; stat?: string; positiveSign?: boolean } = {},
): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  const countUnit =
    /^(个|条|次|人|户|件|座|所|家|笔|批|人次|人次\/年|count|people|persons|records|events)$/i.test(
      options.unit?.trim() ?? '',
    );
  const count =
    options.stat === 'count' ||
    options.stat === 'distinctEvents' ||
    ((options.stat === undefined || options.stat === 'sum' || options.stat === 'raw') && countUnit);
  const decimals = count && Number.isInteger(value) ? 0 : 2;
  const output = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(Object.is(value, -0) ? 0 : value);
  return (options.positiveSign && value > 0 ? '+' : '') + output;
}
