import type { Plan, View } from '../pivot';
import type { Doc } from '../flow/Reader';
import { getJson } from '../studyData';
export type Shot = {
  run: string;
  plan: Plan;
  code: string;
  n: number;
  branch: string;
  artifact?: string;
  view: View;
  camera: { center: [number, number]; pitch: number; zoom: number; bearing: number };
  topicKey?: string;
  codes?: string[];
  brush?: string[];
  category?: string;
  peer?: Shot;
  pair?: string[];
  xy?: string[];
};
export type Chapter = {
  title: string;
  text: string;
  kind?: string;
  finding?: string;
  snapshot: Shot;
  peer?: Shot;
  alternative?: Shot;
  y?: string;
  docs?: (Doc & { page: number })[];
};
export type Story = {
  slug: string;
  title: string;
  region: string;
  revision: number;
  builtin: boolean;
  chapters: Chapter[];
};
export type Entry = Omit<Story, 'chapters'> & {
  count: number;
  run: string;
  n: number;
  view: View;
  topic?: string;
};
export type Finding = {
  id: string;
  run: string;
  date: string;
  n: number;
  title: string;
  unit: string;
  plan: Plan;
  docs: Doc[];
};
export const api = '/api/research/scenes';
export const getStory = (slug: string) => getJson<Story>(api + '/' + encodeURIComponent(slug));
export const url = (slug: string, chapter = 0) =>
  '?scene=' + encodeURIComponent(slug) + '&chapter=' + (chapter + 1);
export function review(a: Story, i: number, side = 'snapshot') {
  const ch = a.chapters[i],
    x = side === 'peer' ? ch.peer : side === 'alternative' ? ch.alternative : ch.snapshot;
  return (
    '?studio&data&run=' +
    x?.run +
    '&review=' +
    encodeURIComponent(a.slug) +
    '&chapter=' +
    (i + 1) +
    '&side=' +
    side +
    '&rev=' +
    a.revision +
    (x?.topicKey ? '&lisa' : '') +
    (side === 'snapshot' && ch.peer?.run === x?.run ? '&compare' : '')
  );
}
export async function loadReview(q: URLSearchParams) {
  const app = await getStory(q.get('review')!);
  if (app.revision !== Number(q.get('rev'))) throw Error('场景已更新，请从新版章节打开复核');
  const ch = app.chapters[Number(q.get('chapter')) - 1],
    side = q.get('side');
  const item = side === 'peer' ? ch.peer : side === 'alternative' ? ch.alternative : ch.snapshot;
  if (!item || item.run !== q.get('run')) throw Error('章节与运行不符');
  return {
    ...item,
    pair: side === 'snapshot' && ch.peer?.run === item.run ? [item.branch, ch.peer.branch] : undefined,
    xy: ch.y ? [item.plan.metric, ch.y] : undefined,
  };
}
