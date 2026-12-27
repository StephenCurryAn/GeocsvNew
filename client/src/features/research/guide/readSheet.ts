import Papa from 'papaparse';
import { sheet } from './prepare';
export async function readSheet(file: File) {
  if (!/\.csv$/i.test(file.name) || file.size > 20 * 1024 * 1024) throw Error('请选择 20 MB 以内的 CSV 文件');
  const text = await file.text();
  const parsed = Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: 'greedy' });
  const fields = parsed.meta.fields || [];
  if (
    !parsed.data.length ||
    !fields.length ||
    parsed.errors.length ||
    fields.some(
      (f) => !f.trim() || f.includes('\uFFFD') || ['__proto__', 'constructor', 'prototype'].includes(f),
    ) ||
    Object.keys(parsed.meta.renamedHeaders ?? {}).length
  )
    throw Error(file.name + ' 的表头或行列有误。请导出 UTF-8 CSV，第一行使用唯一列名，删除表头前的说明行。');
  if (parsed.data.length > 150000) throw Error('每表最多 15 万行，请先筛选研究范围。');
  return sheet(file.name, fields, parsed.data, crypto.randomUUID());
}
