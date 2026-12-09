import { describe, expect, it, vi } from 'vitest';
import { loadHours, mirrorProjectId, weekStarts } from './hours';

const { collections } = vi.hoisted(() => ({
  collections: {} as Record<string, Record<string, unknown>[]>,
}));
vi.mock('./mongo', () => ({
  cacheGet: vi.fn(),
  cacheSet: vi.fn(),
  getDb: async () => ({
    collection: (name: string) => ({
      find: () => ({ toArray: async () => collections[name] || [] }),
      findOne: async () => null,
    }),
  }),
}));
vi.mock('@/lib/task-mirror-query', () => ({ currentVersion: async () => 'v' }));
vi.mock('@/lib/server-cache', () => ({
  serverCache: (_key: string, load: () => unknown) => load(),
}));

describe('hours helpers', () => {
  it('reads the project like the mirror query does', () => {
    expect(mirrorProjectId({ group: { id: '10' }, groupId: '99' })).toBe('10');
    expect(mirrorProjectId({ groupId: 12 })).toBe('12');
    expect(mirrorProjectId({ GROUP_ID: '13' })).toBe('13');
    expect(mirrorProjectId({ groupId: '' })).toBe('0');
    expect(mirrorProjectId({})).toBe('0');
  });

  it('lists Mondays from the week of the start date', () => {
    expect(weekStarts('2026-03-04', '2026-03-16')).toEqual([
      '2026-03-02',
      '2026-03-09',
      '2026-03-16',
    ]);
  });
});

describe('loadHours', () => {
  it('returns rows in the same order whatever order the weeks are stored in', async () => {
    const week = (start: string, taskId: string) => ({
      start,
      updated_at: new Date('2026-12-08T10:00:00Z'),
      entries: [{ userId: '7', day: start, seconds: 3600, taskId }],
    });
    collections.task_mirror = ['1', '2'].map((id) => ({
      id,
      data: { title: `Задача ${id}`, groupId: '10' },
    }));
    const weeks = [week('2026-11-30', '2'), week('2026-12-07', '1')];
    const order = async (docs: Record<string, unknown>[]) => {
      collections.workload_time_task = docs;
      const report = await loadHours('member', '2026-11-30', '2026-12-13');
      return report.rows.map((row) => row.taskId);
    };

    expect(await order(weeks)).toEqual(['2', '1']);
    expect(await order([...weeks].reverse())).toEqual(['2', '1']);
  });
});
