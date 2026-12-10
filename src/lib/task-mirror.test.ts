import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  deleteMany: vi.fn(),
}));

vi.mock('./mongo', () => ({
  getDb: async () => ({ collection: () => ({ deleteMany: mocks.deleteMany }) }),
}));

const { removeTask } = await import('./task-mirror');

beforeEach(() => {
  vi.clearAllMocks();
  mocks.deleteMany.mockResolvedValue({ deletedCount: 1 });
});

describe('removeTask', () => {
  it('удаляет задачу только в своём портале', async () => {
    await removeTask('member-1', '42');

    expect(mocks.deleteMany).toHaveBeenNthCalledWith(1, { member_id: 'member-1', id: '42' });
    expect(mocks.deleteMany).toHaveBeenNthCalledWith(2, { member_id: 'member-1', id: '42' });
    expect(mocks.deleteMany).toHaveBeenCalledTimes(2);
  });
});
