import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const connect = vi.fn(async () => {});
  const close = vi.fn(async () => {});
  const createIndex = vi.fn(async () => 'index');
  const database = { collection: vi.fn(() => ({ createIndex })) };
  const clientDb = vi.fn(() => database);
  const MongoClient = vi.fn(function () {
    return { connect, close, db: clientDb };
  });
  return { connect, close, createIndex, database, clientDb, MongoClient };
});

vi.mock('mongodb', () => ({ MongoClient: mocks.MongoClient }));
vi.mock('./workload-time-scheduler', () => ({ startWorkloadTimeScheduler: vi.fn() }));
vi.mock('./task-mirror', () => ({ processTaskMirrorJobs: vi.fn() }));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  process.env.MONGO_URL = 'mongodb://test.invalid';
  process.env.MONGO_DB = 'test';
});

describe('getDb', () => {
  it('создаёт один клиент и один набор индексов на параллельные запросы', async () => {
    const { getDb } = await import('./mongo');

    const [first, second, third] = await Promise.all([getDb(), getDb(), getDb()]);

    expect(first).toBe(second);
    expect(second).toBe(third);
    expect(mocks.MongoClient).toHaveBeenCalledTimes(1);
    expect(mocks.connect).toHaveBeenCalledTimes(1);
    expect(mocks.createIndex).toHaveBeenCalledWith({ key: 1 }, {});
    expect(mocks.createIndex).toHaveBeenCalledWith({ username: 1 }, { unique: true });
  });

  it('повторяет подключение после ошибки', async () => {
    mocks.connect.mockRejectedValueOnce(new Error('connect failed'));
    const { getDb } = await import('./mongo');

    await expect(getDb()).rejects.toThrow('connect failed');
    await expect(getDb()).resolves.toBe(mocks.database);

    expect(mocks.MongoClient).toHaveBeenCalledTimes(2);
    expect(mocks.close).toHaveBeenCalledTimes(1);
  });
});
