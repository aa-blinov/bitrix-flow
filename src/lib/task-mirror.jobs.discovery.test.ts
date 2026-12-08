import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  bx24OAuth: vi.fn(),
  mirrorUpdateOne: vi.fn(),
  mirrorFindOne: vi.fn(),
  mirrorCountDocuments: vi.fn(),
  jobFindOneAndUpdate: vi.fn(),
  jobUpdateOne: vi.fn(),
  jobInsertOne: vi.fn(),
  maybeTransitionDiscovery: vi.fn(),
  invalidateTaskMirrorVersion: vi.fn(),
  tagNewTask: vi.fn(),
}));

vi.mock('./oauth-client', () => ({ bx24OAuth: mocks.bx24OAuth }));
vi.mock('./mongo', () => ({
  getDb: async () => ({
    collection: (name: string) => {
      if (name === 'task_sync_jobs')
        return {
          findOneAndUpdate: mocks.jobFindOneAndUpdate,
          updateOne: mocks.jobUpdateOne,
          insertOne: mocks.jobInsertOne,
        };
      return {
        updateOne: mocks.mirrorUpdateOne,
        findOne: mocks.mirrorFindOne,
        countDocuments: mocks.mirrorCountDocuments,
      };
    },
  }),
}));
vi.mock('./task-mirror-query', () => ({
  invalidateTaskMirrorVersion: mocks.invalidateTaskMirrorVersion,
}));
vi.mock('./project-class-tags', () => ({ tagNewTask: mocks.tagNewTask }));
vi.mock('./discovery', () => ({ maybeTransitionDiscovery: mocks.maybeTransitionDiscovery }));

const { processTaskMirrorJobs, transitionDiscoveryBackfill } = await import('./task-mirror');

beforeEach(() => {
  vi.clearAllMocks();
  mocks.mirrorCountDocuments.mockResolvedValue(1);
  mocks.mirrorUpdateOne.mockResolvedValue({ acknowledged: true });
  mocks.mirrorFindOne.mockResolvedValue({ data: { tags: ['discovery:ready', 'M'] } });
  mocks.jobFindOneAndUpdate
    .mockResolvedValueOnce({
      _id: 'job-1',
      member_id: 'member-1',
      task_id: '1',
      event: 'ONTASKUPDATE',
      attempts: 0,
    })
    .mockResolvedValue(null);
  mocks.jobUpdateOne.mockResolvedValue({ acknowledged: true });
  mocks.jobInsertOne.mockResolvedValue({ acknowledged: true });
  mocks.bx24OAuth.mockImplementation(async (_memberId, method) =>
    method === 'tasks.task.get'
      ? { task: { id: '1', title: 'Задача', status: '2', tags: ['discovery:ready', 'M'] } }
      : {},
  );
  mocks.maybeTransitionDiscovery.mockResolvedValue({ transitioned: true });
});

describe('mirror job Discovery transition', () => {
  it('queues a retry when a backfilled ready task cannot transition', async () => {
    mocks.maybeTransitionDiscovery.mockRejectedValueOnce(new Error('PORTAL_DOWN'));

    await transitionDiscoveryBackfill('member-1', [
      { id: '1', tags: ['discovery:ready', 'M'] },
      { id: '2', tags: ['discovery:initiative'] },
    ]);

    expect(mocks.maybeTransitionDiscovery).toHaveBeenCalledTimes(1);
    expect(mocks.jobInsertOne).toHaveBeenCalledWith(
      expect.objectContaining({ member_id: 'member-1', task_id: '1', event: 'ONTASKUPDATE' }),
    );
  });

  it('evaluates a ready task after reconciliation repairs the mirror', async () => {
    await processTaskMirrorJobs('member-1');

    expect(mocks.maybeTransitionDiscovery).toHaveBeenCalledWith('member-1', '1');
    expect(mocks.jobUpdateOne).toHaveBeenCalledWith(
      { _id: 'job-1', lock: expect.any(String) },
      {
        $set: { status: 'done', completed_at: expect.any(Date) },
        $unset: { lock: '', locked_until: '' },
      },
    );
  });
});
