import { describe, expect, it } from 'vitest';
import {
  invalidateByPrefix,
  invalidateServerCache,
  refreshServerCache,
  serverCache,
} from './server-cache';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

describe('serverCache invalidation', () => {
  it('does not let an invalidated in-flight response repopulate the cache', async () => {
    const old = deferred<string>();
    const first = serverCache('member:1:projects:all', () => old.promise, 60_000);
    invalidateServerCache('member:1:projects:all');

    await expect(serverCache('member:1:projects:all', async () => 'fresh', 60_000)).resolves.toBe(
      'fresh',
    );
    old.resolve('stale');
    await expect(first).resolves.toBe('stale');
    await expect(serverCache('member:1:projects:all', async () => 'wrong', 60_000)).resolves.toBe(
      'fresh',
    );
  });

  it('refreshes past an older pending request without letting it overwrite the fresh value', async () => {
    const old = deferred<string>();
    const first = serverCache('member:2:projects:all', () => old.promise, 60_000);
    await expect(
      refreshServerCache('member:2:projects:all', async () => 'fresh', 60_000),
    ).resolves.toBe('fresh');
    old.resolve('stale');
    await first;
    await expect(serverCache('member:2:projects:all', async () => 'wrong', 60_000)).resolves.toBe(
      'fresh',
    );
  });

  it('drops pending requests matching an invalidated prefix', async () => {
    const old = deferred<string>();
    const first = serverCache('member:3:projects:all', () => old.promise, 60_000);
    invalidateByPrefix('member:3:');

    await expect(serverCache('member:3:projects:all', async () => 'fresh', 60_000)).resolves.toBe(
      'fresh',
    );
    old.resolve('stale');
    await first;
    await expect(serverCache('member:3:projects:all', async () => 'wrong', 60_000)).resolves.toBe(
      'fresh',
    );
  });
});
