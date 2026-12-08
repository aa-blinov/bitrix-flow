import { beforeEach, describe, expect, it, vi } from 'vitest';

const { updateOne } = vi.hoisted(() => ({ updateOne: vi.fn() }));

vi.mock('./mongo', () => ({
  getDb: async () => ({ collection: () => ({ updateOne }) }),
}));

import { saveSprintResult } from './sprint-results';

beforeEach(() => {
  vi.clearAllMocks();
  updateOne.mockResolvedValue({ acknowledged: true });
});

describe('sprint result', () => {
  it('clears the previous summary when a reopened sprint is completed without one', async () => {
    await saveSprintResult('member', '100', '   ');

    expect(updateOne).toHaveBeenCalledWith(
      { member_id: 'member', sprint_id: '100' },
      { $unset: { result: '' }, $set: { updated_at: expect.any(Date) } },
      { upsert: true },
    );
  });
});
