import { beforeEach, describe, expect, it, vi } from 'vitest';

const { insertOne, findOne, updateOne, deleteOne } = vi.hoisted(() => ({
  insertOne: vi.fn(),
  findOne: vi.fn(),
  updateOne: vi.fn(),
  deleteOne: vi.fn(),
}));

vi.mock('./mongo', () => ({
  getDb: async () => ({ collection: () => ({ insertOne, findOne, updateOne, deleteOne }) }),
}));

import {
  claimReleaseCreate,
  completeReleaseCreate,
  releaseReleaseCreate,
  ReleaseCreatePendingError,
  type ReleaseCreateResult,
} from './release-create-request';

const result: ReleaseCreateResult = {
  releaseId: '100',
  name: 'Релиз',
  goal: '',
  status: 'planned',
  dateStart: null,
  dateEnd: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  insertOne.mockResolvedValue({ acknowledged: true });
  findOne.mockResolvedValue(null);
  updateOne.mockResolvedValue({ acknowledged: true });
  deleteOne.mockResolvedValue({ acknowledged: true });
});

describe('release create request idempotency', () => {
  it('claims a new request and returns a saved repeated result', async () => {
    await expect(claimReleaseCreate('member', 'request-1')).resolves.toBeNull();
    insertOne.mockRejectedValueOnce({ code: 11000 });
    findOne.mockResolvedValueOnce({ status: 'done', result });
    await expect(claimReleaseCreate('member', 'request-1')).resolves.toEqual(result);
  });

  it('does not repeat a pending request', async () => {
    insertOne.mockRejectedValueOnce({ code: 11000 });
    findOne.mockResolvedValueOnce({ status: 'pending' });
    await expect(claimReleaseCreate('member', 'request-1')).rejects.toBeInstanceOf(
      ReleaseCreatePendingError,
    );
  });

  it('marks done and releases only pending requests', async () => {
    await completeReleaseCreate('member', 'request-1', result);
    expect(updateOne).toHaveBeenCalledWith(
      { member_id: 'member', request_id: 'request-1', status: 'pending' },
      { $set: { status: 'done', result, completed_at: expect.any(Date) } },
    );
    await releaseReleaseCreate('member', 'request-1');
    expect(deleteOne).toHaveBeenCalledWith({
      member_id: 'member',
      request_id: 'request-1',
      status: 'pending',
    });
  });
});
