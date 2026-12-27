export const resourceLabels = {
  user: '用户',
  study: '研究案例',
  scene: '场景',
  asset: '数据文件',
  tool: '复合工具',
  formula: '指标公式',
  flow: '流程模板',
  guide: '规划模板',
} as const;
export type ResourceKind = keyof typeof resourceLabels;
export interface Item {
  id: string;
  kind: ResourceKind;
  title: string;
  date: string;
  stamp: string;
  owner?: string | null;
  public?: boolean;
  builtin?: boolean;
  admin?: boolean;
  disabled?: boolean;
  status?: string;
  root?: string;
  region?: string;
  runs?: string[];
  documents?: boolean;
  group?: string;
  mode?: string;
  count?: number;
}
export type Entry = { id: string; at: string; actor: string; target: string; action: string; title: string };
export type Inventory = { items: Item[]; log: Entry[] };
export type Change = Pick<Item, 'id' | 'kind' | 'stamp' | 'owner' | 'public' | 'admin' | 'disabled'> & {
  revoke?: boolean;
  batch?: Pick<Item, 'id' | 'kind' | 'stamp'>[];
};

export function dependencies(item: Item, items: Item[]) {
  return items.filter(
    (i) =>
      !i.builtin &&
      (item.kind === 'scene'
        ? i.kind === 'study' && item.runs?.includes(i.id)
        : item.kind === 'study' && i.kind === 'scene' && i.runs?.includes(item.id)),
  );
}

export function transferScope(selection: Item[], items: Item[]) {
  const groups = new Set(selection.map((i) => i.group).filter(Boolean));
  return items.filter((i) => groups.has(i.group) || selection.includes(i));
}
