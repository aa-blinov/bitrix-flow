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
        throw new SprintError('SPRINT_BUSY', 'Другая операция со спринтом уже выполняется', 409);
      }
      acquired = true;
    }

    return await run();
  } finally {
    if (acquired) await locks.deleteOne({ key, token });
  }
}
