import { groupValue, type DataField, type Unit } from '../pivot.ts';
import type { Branch, Outputs } from './model.ts';

type CategoryAxis = { key: string; cluster: boolean };

/** A category is comparable across fields only for LISA clusters. Other categories
 * must refer to the same field. Numeric bins have branch-specific cuts. */
function categoryAxes(branch: Branch, schema: DataField[]): CategoryAxis[] {
  return [branch.params.row, branch.params.col].flatMap((key) => {
    const f = schema.find((x) => x.key === key);
    return f?.type === 'category' ? [{ key, cluster: f.origin?.prop === 'cluster' }] : [];
  });
}

export function categoryComparison(
  branches: [Branch, Branch],
  schema: DataField[],
  outputs: Outputs,
  rows: Unit[],
) {
  const leftAxes = categoryAxes(branches[0], schema);
  const rightAxes = categoryAxes(branches[1], schema);
  const candidates = leftAxes.flatMap((a) =>
    rightAxes.filter((b) => a.key === b.key || (a.cluster && b.cluster)).map((b) => [a, b] as const),
  );
  const axes = candidates.find(([a, b]) => a.cluster && b.cluster) ?? candidates[0];
  if (!axes) return undefined;
  const lookup = new Map(rows.map((u) => [u.code, u]));
  const sides = branches.map((branch, i) => {
    const axis = axes[i]!;
    const groups = new Map<string, Set<string>>();
    for (const cell of outputs[branch.id]?.cells ?? []) {
      for (const code of cell.codes) {
        const value = lookup.get(code)?.[axis.key as keyof Unit];
        if (typeof value !== 'string' || !value) continue;
        const group = groups.get(value) ?? new Set<string>();
        group.add(code);
        groups.set(value, group);
      }
    }
    const input = new Set(outputs[branch.parent || '']?.codes ?? []);
    const all = rows.filter((u) => input.has(u.code));
    return { groups, all };
  });
  const keys = [...new Set(sides.flatMap((s) => [...s.groups.keys()]))];
  const priority = ['HH', 'LL', 'HL', 'LH', '不显著', '无邻居', '缺测'];
  keys.sort((a, b) => {
    const ai = priority.indexOf(a),
      bi = priority.indexOf(b);
    return (ai < 0 ? 999 : ai) - (bi < 0 ? 999 : bi) || a.localeCompare(b);
  });
  function select(key: string) {
    const groups = sides.map((s) => s.groups.get(key) ?? new Set<string>());
    const cells = groups.map((codes, i) => ({
      id: key,
      codes: [...codes],
      value: groupValue(
        rows.filter((u) => codes.has(u.code)),
        sides[i].all,
        branches[i].params.metric,
        branches[i].params.stat,
      ),
    }));
    const [left, right] = groups;
    return {
      cells,
      delta: {
        same: [...left].filter((id) => right.has(id)),
        left: [...left].filter((id) => !right.has(id)),
        right: [...right].filter((id) => !left.has(id)),
      },
    };
  }
  return { keys, cluster: axes[0].cluster && axes[1].cluster, select };
}
