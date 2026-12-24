import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  bulkWrite: vi.fn(),
  metaDocs: new Map<string, Record<string, unknown>>(),
  rows: [] as Record<string, unknown>[],
  taskMirrorStages: vi.fn(),
  transitionDiscoveryBackfill: vi.fn(),
}));

// getDb используется fillReleaseMirror: проверяем фильтры bulkWrite как MongoDB.
vi.mock('./mongo', () => ({
  getDb: async () => ({
    collection: (name: string) => {
      if (name === 'task_mirror_meta') {
        return {
          findOne: async (filter: { _id: string; release_ready?: boolean }) => {
            const doc = mocks.metaDocs.get(filter._id);
            if (!doc) return null;
            if (filter.release_ready !== undefined && doc.release_ready !== filter.release_ready)
              return null;
            return doc;
          },
          updateOne: async (filter: { _id: string }, update: { $set: Record<string, unknown> }) => {
            const prev = mocks.metaDocs.get(filter._id) || { _id: filter._id };
            mocks.metaDocs.set(filter._id, { ...prev, ...update.$set });
            return { acknowledged: true };
          },
        };
      }
      if (name === 'task_mirror') {
        return { bulkWrite: mocks.bulkWrite };
      }
      throw new Error(`unexpected collection ${name}`);
    },
  }),
}));

vi.mock('./task-mirror-query', () => ({
  invalidateTaskMirrorVersion: vi.fn(),
  taskMirrorStages: mocks.taskMirrorStages,
}));
vi.mock('./task-mirror', () => ({
  saveTaskMirror: vi.fn(),
  transitionDiscoveryBackfill: mocks.transitionDiscoveryBackfill,
}));
vi.mock('./server-cache', () => ({ invalidateByPrefix: vi.fn() }));
vi.mock('./sprint-lock', () => ({
  withTaskTagLock: vi.fn(async (_m, _t, fn) => fn()),
  withSprintLock: vi.fn(async (_m, _s, fn) => fn()),
}));
vi.mock('./release-create-request', () => ({
  claimReleaseCreate: vi.fn(),
  completeReleaseCreate: vi.fn(),
  releaseReleaseCreate: vi.fn(),
  ReleaseCreatePendingError: class extends Error {},
}));
vi.mock('./size-settings', () => ({
  sizeHoursSettings: vi.fn(async () => ({ XS: 1, S: 3, M: 6, L: 18 })),
}));
vi.mock('./sprint-acl', () => ({
  accessibleSprintTaskIds: vi.fn(async (_call, _m, _u, ids) => new Set([...ids].map(String))),
}));
const bx24OAuthMock = vi.hoisted(() => vi.fn());
vi.mock('./oauth-client', () => ({ bx24OAuth: bx24OAuthMock }));
vi.mock('./mock-b24', () => ({ isMockEnabled: () => false }));

import { listReleaseOptions } from './releases';

describe('fillReleaseMirror (боевой бэкфилл зеркала релизов)', () => {
  beforeEach(() => {
    mocks.bulkWrite.mockReset();
    mocks.metaDocs.clear();
    mocks.transitionDiscoveryBackfill.mockReset().mockResolvedValue(undefined);
    mocks.rows = [
      {
        taskId: '501',
        title: 'Релиз 1.0',
        rawStatus: '1',
        isReleaseTask: true,
        groupId: '99',
      },
    ];
    mocks.taskMirrorStages.mockReset().mockReturnValue({
      db: {
        collection: () => ({
          aggregate: () => ({ toArray: async () => mocks.rows }),
        }),
      },
      stages: [],
    });

    // MongoDB отклоняет любой upsert с $expr в предикате кодом 224.
    mocks.bulkWrite.mockImplementation(async (ops: any[]) => {
      for (const op of ops) {
        const f = op.updateOne?.filter || {};
        if (op.updateOne?.upsert && f.$expr) {
          throw Object.assign(
            new Error('$expr is not allowed in the query predicate for an upsert'),
            { code: 224 },
          );
        }
      }
      return { acknowledged: true, upsertedCount: ops.length, modifiedCount: 0 };
    });
  });

  it('заполняет зеркало без $expr в upsert, ставит release_ready и не перекачивает портал повторно', async () => {
    bx24OAuthMock.mockReset();
    bx24OAuthMock.mockImplementation(async (_memberId: string, method: string, params: any) => {
      if (method === 'tasks.task.list') {
        // Ответ bx24OAuth — data.result (массив задач).
        if (Number(params?.start || 0) >= 2) return [];
        return [
          { id: '501', title: 'Релиз 1.0', status: '1', tags: ['bitrixflow:release'] },
          { id: '502', title: 'Обычная', status: '2', tags: [] },
        ];
      }
      return [];
    });

    const call = vi.fn(async (method: string) => {
      if (method === 'sonet_group.get')
        return [{ ID: '99', NAME: 'BitrixFlow: Релизы', KEYWORDS: 'bitrixflow:releases' }];
      return [];
    });

    const first = await listReleaseOptions(
      call as unknown as Parameters<typeof listReleaseOptions>[0],
      'member-1',
    );
    expect(first).toEqual([{ id: '501', name: 'Релиз 1.0', status: 'planned' }]);
    expect(mocks.bulkWrite).toHaveBeenCalledTimes(1);
    expect(mocks.metaDocs.get('member-1')?.release_ready).toBe(true);

    const callsAfterFirst = bx24OAuthMock.mock.calls.filter(
      (c: any[]) => c[1] === 'tasks.task.list',
    ).length;
    expect(callsAfterFirst).toBe(1);

    const second = await listReleaseOptions(
      call as unknown as Parameters<typeof listReleaseOptions>[0],
      'member-1',
    );
    expect(second).toHaveLength(1);
    const callsAfterSecond = bx24OAuthMock.mock.calls.filter(
      (c: any[]) => c[1] === 'tasks.task.list',
    ).length;
    expect(callsAfterSecond).toBe(callsAfterFirst);
  });
});
