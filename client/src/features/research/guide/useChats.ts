import { useCallback, useEffect, useRef, useState } from 'react';
import { useMember } from '../identity';
import { describe, readIntent, type Chat, type Report, type Turn } from './guideData';

export type Summary = {
  id: string;
  title: string;
  expires: string | null;
  revision: number;
  updated: string;
};
export type Settings = { keep: boolean; title: string };
const legacyKey = 'geocsv.guide.v1';
const signal = 'geocsv.chat.changed';
export function useChats() {
  const member = useMember();
  const [legacy, setLegacy] = useState(() => !!sessionStorage.getItem(legacyKey));
  const [importing, setImporting] = useState(false);
  const [chats, list] = useState<Summary[]>([]);
  const [notice, note] = useState('');
  const [saving, setSaving] = useState(false);
  const revision = useRef(new Map<string, number>());
  const tail = useRef(Promise.resolve(true));
  const generation = useRef(0);
  const api = useCallback(
    async <T>(path: string, method = 'GET', body?: unknown): Promise<T> => {
      const response = await fetch('/api/research/chats' + path, {
        method,
        headers: { 'Content-Type': 'application/json', 'X-Research-Owner': member.id },
        body: body ? JSON.stringify(body) : undefined,
        keepalive: method === 'PUT' || method === 'DELETE',
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || '操作失败');
      return data;
    },
    [member.id],
  );
  const refresh = useCallback(async () => {
    const stamp = ++generation.current;
    try {
      const items = await api<Summary[]>('');
      if (stamp === generation.current) list(items);
    } catch {
      note('未能读取历史对话，请刷新重试');
    }
  }, [api]);
  useEffect(() => {
    void Promise.resolve().then(refresh);
    const sync = (e: StorageEvent) => {
      if (e.key === signal) void refresh();
    };
    window.addEventListener('storage', sync);
    window.addEventListener('focus', refresh);
    return () => {
      window.removeEventListener('storage', sync);
      window.removeEventListener('focus', refresh);
    };
  }, [refresh]);
  function write(id: string, change: { turn: Turn; append: boolean } | Settings | null, expected: number) {
    setSaving(true);
    const operation = tail.current
      .then(async () => {
        const n = revision.current.get(id) ?? expected;
        const item = change
          ? await api<Summary>('/' + id, 'PUT', { ...change, revision: n })
          : await api<null>('/' + id + '?revision=' + n, 'DELETE');
        generation.current++;
        if (change && item) revision.current.set(id, item.revision);
        list((all) => {
          const rest = all.filter((c) => c.id !== id);
          return change && item ? [item, ...rest] : rest;
        });
        localStorage.setItem(signal, crypto.randomUUID());
        note('');
        return true;
      })
      .catch((e) => {
        note('未保存 · ' + (e instanceof Error ? e.message : '请检查连接'));
        void refresh();
        return false;
      })
      .finally(() => {
        if (tail.current === operation) setSaving(false);
      });
    tail.current = operation;
    return operation;
  }
  async function read(id: string) {
    await tail.current;
    const data = await api<Chat & Summary>('/' + id);
    revision.current.set(id, data.revision);
    note('');
    return { id, turns: data.turns, results: data.results };
  }
  function store(chat: Chat, append: boolean) {
    const turn = chat.turns.at(-1);
    if (turn) void write(chat.id, { turn, append }, 0);
  }
  async function importLegacy() {
    setImporting(true);
    try {
      const previous = JSON.parse(sessionStorage.getItem(legacyKey) || '[]') as Chat[];
      for (const c of [...previous].reverse()) {
        const turns = c.turns.map(({ question, plan }) => ({
          question,
          plan: { ...plan, design: describe(plan, readIntent(plan.design?.intent), plan.design?.answer) },
        }));
        await api('/' + encodeURIComponent(c.id) + '/import', 'POST', { turns });
      }
      sessionStorage.removeItem(legacyKey);
      setLegacy(false);
      localStorage.setItem(signal, crypto.randomUUID());
      note('');
    } catch {
      note('旧对话未完全导入，已保留原记录，请稍后重试。');
    } finally {
      setImporting(false);
      void refresh();
    }
  }
  return {
    legacy,
    importLegacy,
    importing,
    chats,
    notice,
    saving,
    read,
    store,
    async saveResult(id: string, record: Report) {
      if (!(await tail.current)) throw Error('对话更改尚未保存');
      const n = revision.current.get(id);
      if (!n) throw Error('未找到对话版本');
      return api<Report>('/' + id + '/results', 'POST', { ...record, revision: n });
    },
    async context(id: string) {
      await tail.current;
      const n = revision.current.get(id);
      return n ? { id, revision: n } : undefined;
    },
    manage: (item: Summary, settings: Settings | null) => write(item.id, settings, item.revision),
  };
}
