import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadEntries, loadTasks } from './pm-reports-data';

type Doc = Record<string, unknown>;
const { collections } = vi.hoisted(() => ({ collections: {} as Record<string, Doc[]> }));

// Курсор сортирует, только если его попросили: так тест видит порядок, а не устройство запроса.
const cursor = (docs: Doc[]) => ({
  sort(spec: Record<string, 1 | -1>) {
    const sorted = [...docs].sort((a, b) => {
      for (const [key, direction] of Object.entries(spec)) {
        // Как Mongo: строки сравниваются посимвольно, «10» раньше «2».
        const left = String(a[key] ?? '');
        const right = String(b[key] ?? '');
        const result = left < right ? -1 : left > right ? 1 : 0;
        if (result) return result * direction;
      }
      return 0;
    });
    return cursor(sorted);
  },
  toArray: async () => docs,
});

vi.mock('./mongo', () => ({
  getDb: async () => ({
    collection: (name: string) => ({
      find: () => cursor(collections[name] || []),
      findOne: async () => null,
    }),
  }),
}));
vi.mock('@/lib/server-cache', () => ({
  serverCache: (_key: string, load: () => unknown) => load(),
}));

beforeEach(() => {
  for (const key of Object.keys(collections)) delete collections[key];
});

describe('report data order', () => {
  it('returns tasks in the same order whatever order the mirror stores them in', async () => {
    const docs = ['2', '10', '1'].map((id) => ({ id, data: { title: `Задача ${id}` } }));
    const order = async (list: Doc[]) => {
      collections.task_mirror = list;
      return (await loadTasks('member')).map((task) => task.id);
    };

    expect(await order(docs)).toEqual(['1', '10', '2']);
    expect(await order([...docs].reverse())).toEqual(['1', '10', '2']);
  });

  it('returns time entries in week order even after a week was collected again', async () => {
    const week = (start: string, taskId: string) => ({
      start,
      entries: [{ userId: '7', day: start, seconds: 3600, taskId }],
    });
    const weeks = [week('2026-12-07', '1'), week('2026-11-30', '2')];
    const tasks = ['1', '2'].map((id) => ({ id, projectId: '10' })) as Parameters<
      typeof loadEntries
    >[2];
    const order = async (list: Doc[]) => {
      collections.workload_time_task = list;
      const { entries } = await loadEntries('member', ['2026-11-30', '2026-12-07'], tasks);
      return entries.map((entry) => entry.taskId);
    };

    expect(await order(weeks)).toEqual(['2', '1']);
    expect(await order([...weeks].reverse())).toEqual(['2', '1']);
  });
});
