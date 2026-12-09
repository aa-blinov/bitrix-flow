// Server-side in-memory кэш для Bitrix24 API (без dedup - может зависать)
const cache = new Map<string, { data: any; expires: number }>();
const pendingRequests = new Map<string, Promise<unknown>>();

const DEFAULT_TTL = 30 * 1000;

/**
 * staleTtl: сколько ещё после ttl отдавать прежнее значение, пока свежее грузится в фоне.
 * Справочники портала (проекты, люди) меняются редко, а их перечитывание стоит секунду:
 * с ним каждый пятый по счёту заход ждал портал целиком.
 */
export async function serverCache<T>(
  key: string,
  fetcher: () => Promise<T>,
  ttl: number = DEFAULT_TTL,
  staleTtl = 0,
): Promise<T> {
  const cached = cache.get(key);
  if (cached && cached.expires > Date.now()) {
    return cached.data as T;
  }
  if (cached && cached.expires + staleTtl > Date.now()) {
    if (!pendingRequests.has(key)) void load(key, fetcher, ttl).catch(() => {});
    return cached.data as T;
  }

  const pending = pendingRequests.get(key);
  if (pending) return pending as Promise<T>;
  return load(key, fetcher, ttl);
}

function load<T>(key: string, fetcher: () => Promise<T>, ttl: number): Promise<T> {
  const request = fetcher()
    .then((data) => {
      // Инвалидация могла произойти, пока запрос шёл в портал. Старый ответ
      // не должен занять место свежего и снова вернуть удалённые данные.
      if (pendingRequests.get(key) === request) {
        // Ключи с версией данных (часы) копились бы вечно: выбрасываем протухшие.
        if (cache.size > 200)
          for (const [old, entry] of cache) if (entry.expires < Date.now()) cache.delete(old);
        cache.set(key, { data, expires: Date.now() + ttl });
      }
      return data;
    })
    .finally(() => {
      if (pendingRequests.get(key) === request) pendingRequests.delete(key);
    });

  pendingRequests.set(key, request);
  return request;
}

export function refreshServerCache<T>(
  key: string,
  fetcher: () => Promise<T>,
  ttl: number = DEFAULT_TTL,
): Promise<T> {
  // Force-обновление не присоединяется к старому запросу и не берёт значение из кэша.
  invalidateServerCache(key);
  return load(key, fetcher, ttl);
}

export function invalidateServerCache(key: string) {
  cache.delete(key);
  pendingRequests.delete(key);
}

export function invalidateByPrefix(prefix: string) {
  for (const key of cache.keys()) {
    if (key.startsWith(prefix)) cache.delete(key);
  }
  for (const key of pendingRequests.keys()) {
    if (key.startsWith(prefix)) pendingRequests.delete(key);
  }
}

export function getCacheStats() {
  return {
    size: cache.size,
    keys: Array.from(cache.keys()).slice(0, 50),
  };
}
