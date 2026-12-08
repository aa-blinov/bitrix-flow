import { beforeEach, describe, expect, it, vi } from 'vitest';

const { insertOne, findOne, updateOne, deleteOne } = vi.hoisted(() => ({
  insertOne: vi.fn(),
  findOne: vi.fn(),
  updateOne: vi.fn(),
  deleteOne: vi.fn(),
}));

vi.mock('./mongo', () => ({
  getDb: async () => ({
    collection: () => ({ insertOne, findOne, updateOne, deleteOne }),
  }),
}));

import {
  claimSprintCreate,
  completeSprintCreate,
  releaseSprintCreate,
  SprintCreatePendingError,
  type SprintCreateResult,
} from './sprint-create-request';

const result: SprintCreateResult = {
  sprintId: '100',
  name: 'Неделя',
  goal: '',
  status: 'planned',
  dateStart: '2026-12-07T00:00:00+03:00',
  dateEnd: '2026-12-13T23:59:59+03:00',
};

beforeEach(() => {
  vi.clearAllMocks();
  insertOne.mockResolvedValue({ acknowledged: true });
  findOne.mockResolvedValue(null);
  updateOne.mockResolvedValue({ acknowledged: true });
  deleteOne.mockResolvedValue({ acknowledged: true });
});

describe('sprint create request idempotency', () => {
  it('claims a new request without creating a sprint', async () => {
    await expect(claimSprintCreate('member', 'request-1')).resolves.toBeNull();
    expect(insertOne).toHaveBeenCalledWith(
      expect.objectContaining({ member_id: 'member', request_id: 'request-1', status: 'pending' }),
    );
  });

  it('returns the saved result for a repeated request', async () => {
    insertOne.mockRejectedValueOnce({ code: 11000 });
    findOne.mockResolvedValueOnce({
      member_id: 'member',
      request_id: 'request-1',
      status: 'done',
      result,
    });

    await expect(claimSprintCreate('member', 'request-1')).resolves.toEqual(result);
  });

  it('does not repeat a pending request', async () => {
    insertOne.mockRejectedValueOnce({ code: 11000 });
    findOne.mockResolvedValueOnce({
      member_id: 'member',
      request_id: 'request-1',
      status: 'pending',
    });

    await expect(claimSprintCreate('member', 'request-1')).rejects.toBeInstanceOf(
      SprintCreatePendingError,
    );
  });

  it('marks a request done and releases only pending requests', async () => {
    await completeSprintCreate('member', 'request-1', result);
    expect(updateOne).toHaveBeenCalledWith(
      { member_id: 'member', request_id: 'request-1', status: 'pending' },
      { $set: { status: 'done', result, completed_at: expect.any(Date) } },
    );

    await releaseSprintCreate('member', 'request-1');
    expect(deleteOne).toHaveBeenCalledWith({
      member_id: 'member',
      request_id: 'request-1',
      status: 'pending',
    });
  });
});
