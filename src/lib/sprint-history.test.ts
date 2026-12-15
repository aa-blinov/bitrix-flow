import { beforeEach, describe, expect, it, vi } from 'vitest';

const { updateOne, find, findOne } = vi.hoisted(() => ({
  updateOne: vi.fn(),
  find: vi.fn(),
  findOne: vi.fn(),
}));

vi.mock('./mongo', () => ({
  getDb: async () => ({
    collection: () => ({
      updateOne,
      findOne,
      find: () => ({ toArray: async () => find() }),
    }),
  }),
}));

import {
  freezeSprintHours,
  frozenSprintHistory,
  markSprintTasksCarried,
  sprintHistoryTask,
} from './sprint-history';

const hours = { XXS: 1, XS: 3, S: 6, M: 18, L: 30 };

beforeEach(() => {
  vi.clearAllMocks();
  updateOne.mockResolvedValue({ acknowledged: true });
  find.mockResolvedValue([]);
  findOne.mockResolvedValue(null);
});

describe('sprint history', () => {
  it('пометка о переносе попадает в снимок старой недели', async () => {
    findOne.mockResolvedValueOnce({
      tasks: [
        { id: '1', done: false, size: 'S', sizeHours: 6 },
        { id: '2', done: false, size: 'M', sizeHours: 18 },
      ],
    });

    await markSprintTasksCarried('member', '100', ['1'], '200');

    expect(updateOne).toHaveBeenCalledWith(
      { member_id: 'member', sprint_id: '100' },
      {
        $set: {
          tasks: [
            { id: '1', done: false, size: 'S', sizeHours: 6, carriedTo: '200' },
            { id: '2', done: false, size: 'M', sizeHours: 18 },
          ],
        },
      },
    );
  });

  it('freezes the first completion without overwriting it', async () => {
    await freezeSprintHours('member', '100', hours, [
      { id: '1', done: false, size: 'S', sizeHours: 6 },
    ]);

    expect(updateOne).toHaveBeenCalledWith(
      { member_id: 'member', sprint_id: '100' },
      {
        $setOnInsert: {
          member_id: 'member',
          sprint_id: '100',
          sizeHours: hours,
          tasks: [{ id: '1', done: false, size: 'S', sizeHours: 6 }],
          frozen_at: expect.any(Date),
        },
      },
      { upsert: true },
    );
  });

  it('replaces the archive on a new completion after reopen', async () => {
    await freezeSprintHours('member', '100', hours, [], true);

    expect(updateOne).toHaveBeenCalledWith(
      { member_id: 'member', sprint_id: '100' },
      {
        $set: {
          member_id: 'member',
          sprint_id: '100',
          sizeHours: hours,
          tasks: [],
          frozen_at: expect.any(Date),
        },
      },
      { upsert: true },
    );
  });

  it('reads frozen hours and archived task outcomes', async () => {
    find.mockResolvedValueOnce([
      {
        sprint_id: '100',
        sizeHours: hours,
        tasks: [{ id: '1', done: true, size: 'M', sizeHours: 18 }],
      },
    ]);

    await expect(frozenSprintHistory('member', ['100'])).resolves.toEqual(
      new Map([
        [
          '100',
          {
            sizeHours: hours,
            tasks: [{ id: '1', done: true, size: 'M', sizeHours: 18 }],
          },
        ],
      ]),
    );
  });

  it('builds a history task from portal status and tags', () => {
    expect(sprintHistoryTask({ id: '1', status: '5' }, ['sprint:100', 'M'], hours)).toEqual({
      id: '1',
      done: true,
      size: 'M',
      sizeHours: 18,
    });
  });
});
