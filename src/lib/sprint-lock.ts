import { randomUUID } from 'node:crypto';
import { getDb } from './mongo';
import { SprintError } from './sprints';

// ponytail: fixed lease keeps the lock simple; add renewal if completions exceed five minutes.
const LEASE_MS = 5 * 60 * 1000;

type SprintLock = {
  key: string;
  token: string;
  expiresAt: Date;
};

function isDuplicateKey(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
}

export async function withSprintLock<T>(
  memberId: string,
  scopeProjectId: string,
  run: () => Promise<T>,
  busy: { code: string; message: string } = {
    code: 'SPRINT_BUSY',
    message: 'Другая операция со спринтом уже выполняется',
  },
): Promise<T> {
  const database = await getDb();
  const locks = database.collection<SprintLock>('sprint_locks');
  const key = `${memberId}:${scopeProjectId}`;
  const token = randomUUID();
  let acquired = false;

  try {
    try {
      await locks.insertOne({
        key,
        token,
        expiresAt: new Date(Date.now() + LEASE_MS),
      });
      acquired = true;
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;

      const now = new Date();
      const claimed = await locks.findOneAndUpdate(
        { key, expiresAt: { $lte: now } },
        { $set: { token, expiresAt: new Date(now.getTime() + LEASE_MS) } },
        { returnDocument: 'after' },
      );
      if (!claimed) {
        throw new SprintError(busy.code, busy.message, 409);
      }
      acquired = true;
    }

    return await run();
  } finally {
    if (acquired) await locks.deleteOne({ key, token });
  }
}

// Полная запись TAGS заменяет список целиком. Общий редактор, Discovery и перенос
// в спринт должны сериализоваться на одной задаче, иначе последняя запись потеряет
// чужой тег. Ключ живёт в той же lease-коллекции, но не конфликтует со спринтами.
export function withTaskTagLock<T>(memberId: string, taskId: string, run: () => Promise<T>) {
  return withTaskTagLocks(memberId, [taskId], run);
}

// Батчевая разметка класса проекта пишет несколько задач за один вызов. Берём
// lease на каждую задачу пакета в сортированном порядке: Discovery и спринты
// ждут свою задачу, а разные пакеты не заводят друг друга в тупик.
export async function withTaskTagLocks<T>(
  memberId: string,
  taskIds: string[],
  run: () => Promise<T>,
): Promise<T> {
  const keys = [...new Set(taskIds)].sort().map((taskId) => `${memberId}:task:${taskId}`);
  const database = await getDb();
  const locks = database.collection<SprintLock>('sprint_locks');
  const held = new Map<string, string>();
  try {
    for (const key of keys) {
      const token = randomUUID();
      try {
        await locks.insertOne({ key, token, expiresAt: new Date(Date.now() + LEASE_MS) });
        held.set(key, token);
      } catch (error) {
        if (!isDuplicateKey(error)) throw error;
        const claimed = await locks.findOneAndUpdate(
          { key, expiresAt: { $lte: new Date() } },
          { $set: { token, expiresAt: new Date(Date.now() + LEASE_MS) } },
          { returnDocument: 'after' },
        );
        if (!claimed)
          throw new SprintError('TASK_BUSY', 'Задача уже меняется, повторите через секунду', 409);
        held.set(key, token);
      }
    }
    return await run();
  } finally {
    for (const [key, token] of held) await locks.deleteOne({ key, token });
  }
}
