import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  bx24OAuth: vi.fn(),
  updateOne: vi.fn(),
  invalidateTaskMirrorVersion: vi.fn(),
  tagNewTask: vi.fn(),
}));

vi.mock('./oauth-client', () => ({ bx24OAuth: mocks.bx24OAuth }));
vi.mock('./mongo', () => ({
  getDb: async () => ({ collection: () => ({ updateOne: mocks.updateOne }) }),
}));
vi.mock('./task-mirror-query', () => ({
  invalidateTaskMirrorVersion: mocks.invalidateTaskMirrorVersion,
}));
vi.mock('./project-class-tags', () => ({ tagNewTask: mocks.tagNewTask }));

const { syncTaskMirror } = await import('./task-mirror');

beforeEach(() => {
  vi.clearAllMocks();
  mocks.updateOne.mockResolvedValue({ acknowledged: true });
});

describe('task mirror tags', () => {
  it('does not replace the mirror when the authoritative tag read fails', async () => {
    mocks.bx24OAuth
      .mockResolvedValueOnce({ task: { id: '1', title: 'Задача', status: '2' } })
      .mockRejectedValueOnce(new Error('TAG_READ_FAILED'));

    await expect(syncTaskMirror('member-1', '1', 'ONTASKUPDATE')).rejects.toThrow(
      'TAG_READ_FAILED',
    );
    expect(mocks.updateOne).not.toHaveBeenCalled();
  });
});
