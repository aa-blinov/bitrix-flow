import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SprintError } from './sprints';
import { withSprintLock, withTaskTagLock, withTaskTagLocks } from './sprint-lock';

const mocks = vi.hoisted(() => {
  const insertOne = vi.fn();
  const findOneAndUpdate = vi.fn();
  const deleteOne = vi.fn();
  const collection = { insertOne, findOneAndUpdate, deleteOne };
  const database = { collection: vi.fn(() => collection) };
  const getDb = vi.fn(async () => database);
  return { insertOne, findOneAndUpdate, deleteOne, collection, database, getDb };
});

vi.mock('./mongo', () => ({ getDb: mocks.getDb }));

const NOW = new Date('2026-12-08T10:00:00.000Z');
const KEY = 'member:project';
const EXPIRES_AT = new Date(NOW.getTime() + 5 * 60 * 1000);
const duplicateKey = () => Object.assign(new Error('E11000 duplicate key error'), { code: 11000 });

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  mocks.database.collection.mockReturnValue(mocks.collection);
  mocks.getDb.mockResolvedValue(mocks.database);
  mocks.insertOne.mockResolvedValue({ acknowledged: true, insertedId: 'lock' });
  mocks.findOneAndUpdate.mockResolvedValue(null);
  mocks.deleteOne.mockResolvedValue({ acknowledged: true, deletedCount: 1 });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('withSprintLock', () => {
  it('захватывает и освобождает свой lock', async () => {
    const run = vi.fn(async () => 'ready');

    await expect(withSprintLock('member', 'project', run)).resolves.toBe('ready');

    expect(mocks.database.collection).toHaveBeenCalledWith('sprint_locks');
    const inserted = mocks.insertOne.mock.calls[0][0];
    expect(inserted).toEqual({ key: KEY, token: expect.any(String), expiresAt: EXPIRES_AT });
    expect(inserted.token).not.toBe('');
    expect(mocks.findOneAndUpdate).not.toHaveBeenCalled();
    expect(run).toHaveBeenCalledTimes(1);
    expect(mocks.deleteOne).toHaveBeenCalledWith({ key: KEY, token: inserted.token });
  });

  it('отклоняет операцию при живом lease', async () => {
    mocks.insertOne.mockRejectedValueOnce(duplicateKey());
    const run = vi.fn(async () => 'never');

    const pending = withSprintLock('member', 'project', run);

    await expect(pending).rejects.toBeInstanceOf(SprintError);
    await expect(pending).rejects.toMatchObject({
      portalCode: 'SPRINT_BUSY',
      message: 'Другая операция со спринтом уже выполняется',
      status: 409,
    });
    expect(mocks.findOneAndUpdate).toHaveBeenCalledWith(
      { key: KEY, expiresAt: { $lte: NOW } },
      { $set: { token: expect.any(String), expiresAt: EXPIRES_AT } },
      { returnDocument: 'after' },
    );
    expect(run).not.toHaveBeenCalled();
    expect(mocks.deleteOne).not.toHaveBeenCalled();
  });

  it('перехватывает просроченный lease', async () => {
    mocks.insertOne.mockRejectedValueOnce(duplicateKey());
    mocks.findOneAndUpdate.mockResolvedValueOnce({
      _id: 'lock',
      key: KEY,
      token: 'claimed',
      expiresAt: EXPIRES_AT,
    });
    const run = vi.fn(async () => 42);

    await expect(withSprintLock('member', 'project', run)).resolves.toBe(42);

    const insertedToken = mocks.insertOne.mock.calls[0][0].token;
    const claimedToken = mocks.findOneAndUpdate.mock.calls[0][1].$set.token;
    expect(claimedToken).toBe(insertedToken);
    expect(run).toHaveBeenCalledTimes(1);
    expect(mocks.deleteOne).toHaveBeenCalledWith({ key: KEY, token: claimedToken });
  });

  it('не удаляет чужой token при release', async () => {
    type Lock = { key: string; token: string; expiresAt: Date };
    let current: Lock | null = null;
    mocks.insertOne.mockImplementationOnce(async (lock: Lock) => {
      current = lock;
      return { acknowledged: true, insertedId: 'lock' };
    });
    mocks.deleteOne.mockImplementationOnce(async (filter: { key: string; token: string }) => {
      const deletedCount = current?.key === filter.key && current.token === filter.token ? 1 : 0;
      if (deletedCount) current = null;
      return { acknowledged: true, deletedCount };
    });

    await withSprintLock('member', 'project', async () => {
      if (current) current = { ...current, token: 'other-token' };
    });

    expect(current).toMatchObject({ key: KEY, token: 'other-token' });
  });

  it('освобождает lock после ошибки run', async () => {
    const error = new Error('run failed');
    const run = vi.fn(async () => {
      throw error;
    });

    await expect(withSprintLock('member', 'project', run)).rejects.toBe(error);

    const inserted = mocks.insertOne.mock.calls[0][0];
    expect(mocks.deleteOne).toHaveBeenCalledWith({ key: KEY, token: inserted.token });
  });

  it('сериализует теги задачи отдельным ключом и понятным кодом занятости', async () => {
    mocks.insertOne.mockRejectedValueOnce(duplicateKey());
    const run = vi.fn(async () => 'never');

    await expect(withTaskTagLock('member', '42', run)).rejects.toMatchObject({
      portalCode: 'TASK_BUSY',
      status: 409,
    });
    expect(mocks.insertOne.mock.calls[0][0].key).toBe('member:task:42');
    expect(run).not.toHaveBeenCalled();
  });

  it('берёт несколько task-locks в сортированном порядке и освобождает уже взятые', async () => {
    mocks.insertOne
      .mockResolvedValueOnce({ acknowledged: true })
      .mockRejectedValueOnce(duplicateKey());
    const run = vi.fn(async () => 'never');

    await expect(withTaskTagLocks('member', ['2', '1'], run)).rejects.toMatchObject({
      portalCode: 'TASK_BUSY',
    });
    expect(mocks.insertOne.mock.calls.map(([lock]) => lock.key)).toEqual([
      'member:task:1',
      'member:task:2',
    ]);
    expect(mocks.deleteOne).toHaveBeenCalledTimes(1);
    expect(mocks.deleteOne.mock.calls[0][0].key).toBe('member:task:1');
    expect(run).not.toHaveBeenCalled();
  });
});
