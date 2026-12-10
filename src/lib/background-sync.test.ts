import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  bx24OAuth: vi.fn(),
  tokensToArray: vi.fn(),
  bulkWrite: vi.fn(),
  tasksDeleteMany: vi.fn(),
  mirrorFindOne: vi.fn(),
  mirrorToArray: vi.fn(),
  mirrorDeleteMany: vi.fn(),
  summaryUpdateOne: vi.fn(),
  eventsInsertOne: vi.fn(),
  jobsDistinct: vi.fn(),
}));

vi.mock('./oauth-client', () => ({ bx24OAuth: mocks.bx24OAuth }));
vi.mock('./mongo', () => ({
  getDb: async () => ({
    collection: (name: string) => {
      if (name === 'user_tokens') return { find: () => ({ toArray: mocks.tokensToArray }) };
      if (name === 'tasks')
        return { bulkWrite: mocks.bulkWrite, deleteMany: mocks.tasksDeleteMany };
      if (name === 'task_mirror')
        return {
          findOne: mocks.mirrorFindOne,
          find: () => ({ toArray: mocks.mirrorToArray }),
          deleteMany: mocks.mirrorDeleteMany,
        };
      if (name === 'project_summary_snapshots') return { updateOne: mocks.summaryUpdateOne };
      if (name === 'events_stream') return { insertOne: mocks.eventsInsertOne };
      if (name === 'task_sync_jobs') return { distinct: mocks.jobsDistinct };
      throw new Error(`Unexpected collection: ${name}`);
    },
  }),
}));
vi.mock('./server-cache', () => ({ invalidateByPrefix: vi.fn() }));
vi.mock('./task-mirror', () => ({ enqueueTaskMirrorSync: vi.fn() }));
vi.mock('./discovery', () => ({ maybeTransitionDiscovery: vi.fn() }));

const { getSyncHealth, isChangedSince, startBackgroundSync } = await import('./background-sync');

function resetSyncState() {
  globalThis.__taskSync = {
    intervalId: null,
    lastSyncAt: new Date('2026-10-23T12:00:00.000Z'),
    lastReconcileAt: Date.now(),
    lastOkAt: 0,
    lastError: '',
    inFlight: false,
    subscribers: new Set(),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-23T12:00:00.000Z'));
  vi.clearAllMocks();
  resetSyncState();
  mocks.tokensToArray.mockResolvedValue([{ member_id: 'member-1' }]);
  mocks.bulkWrite.mockResolvedValue({});
  mocks.tasksDeleteMany.mockResolvedValue({ deletedCount: 1 });
  mocks.mirrorFindOne.mockResolvedValue(null);
  mocks.mirrorDeleteMany.mockResolvedValue({ deletedCount: 1 });
  mocks.summaryUpdateOne.mockResolvedValue({});
  mocks.eventsInsertOne.mockResolvedValue({});
  mocks.jobsDistinct.mockResolvedValue([]);
  mocks.bx24OAuth.mockResolvedValue({ result: { tasks: [] } });
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  resetSyncState();
});

describe('отбор изменённых задач в фоновом синке', () => {
  const since = Date.parse('2026-10-23T12:00:00.000Z');

  it('оставляет задачу, изменённую после границы', () => {
    expect(isChangedSince({ changedDate: '2026-10-23T17:30:00+05:00' }, since)).toBe(true);
    expect(isChangedSince({ CHANGED_DATE: '2026-10-23T12:00:01.000Z' }, since)).toBe(true);
  });

  it('отбрасывает задачу, изменённую раньше границы', () => {
    expect(isChangedSince({ changedDate: '2026-10-23T09:00:00+05:00' }, since)).toBe(false);
    expect(isChangedSince({ CHANGED_DATE: '2025-07-29T14:24:02+05:00' }, since)).toBe(false);
  });

  it('задачу без разбираемой даты считает изменённой', () => {
    expect(isChangedSince({ changedDate: '' }, since)).toBe(true);
    expect(isChangedSince({}, since)).toBe(true);
    expect(isChangedSince({ changedDate: 'не дата' }, since)).toBe(true);
  });
});

describe('фоновый синк задач', () => {
  it('пишет и обновляет задачи с ограничением по порталу', async () => {
    mocks.bx24OAuth.mockResolvedValueOnce({
      result: { tasks: [{ id: '7', groupId: '9', changedDate: '2026-10-23T12:00:01.000Z' }] },
    });

    startBackgroundSync();
    await vi.advanceTimersByTimeAsync(15_000);

    const operation = mocks.bulkWrite.mock.calls[0][0][0].updateOne;
    expect(operation.filter).toEqual({ member_id: 'member-1', id: '7' });
    expect(operation.update.$set.member_id).toBe('member-1');
  });

  it('не удаляет зеркало, если список портала не прочитан до конца', async () => {
    const changedAt = '2026-10-23T12:00:00.000Z';
    const alive = Array.from({ length: 10_000 }, (_, index) => `task-${index}`);
    mocks.bx24OAuth.mockImplementation(async (_memberId, method, params) => {
      if (params['filter[>=CHANGED_DATE]']) return { result: { tasks: [] } };
      const start = Number(params.start);
      return {
        result: {
          tasks: alive.slice(start, start + 50).map((id) => ({ id, changedDate: changedAt })),
        },
      };
    });
    mocks.mirrorToArray.mockResolvedValue(
      [...alive, 'deleted-task'].map((id) => ({ id, data: { changedDate: changedAt } })),
    );
    globalThis.__taskSync!.lastReconcileAt = 0;

    startBackgroundSync();
    await vi.advanceTimersByTimeAsync(15_000);

    expect(mocks.bx24OAuth).toHaveBeenCalledTimes(201);
    expect(mocks.mirrorToArray).not.toHaveBeenCalled();
    expect(mocks.mirrorDeleteMany).not.toHaveBeenCalled();
    expect(mocks.tasksDeleteMany).not.toHaveBeenCalled();
  });

  it('не помечает проход успешным, если портал не ответил', async () => {
    mocks.bx24OAuth.mockRejectedValue(new Error('PORTAL_UNAVAILABLE'));

    startBackgroundSync();
    await vi.advanceTimersByTimeAsync(15_000);

    expect(getSyncHealth().lastOkAt).toBe(0);
    expect(getSyncHealth().lastError).toContain('PORTAL_UNAVAILABLE');
  });
});
