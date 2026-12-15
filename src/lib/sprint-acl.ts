import { createHash } from 'node:crypto';
import { SprintError } from './sprints';
import type { Call } from './sprints';

// Проверка доступа по кандидатам доски, а не по всему порталу. Прежний вариант
// перебирал tasks.task.list без фильтра: на боевом портале это 3233 задачи,
// 65 страниц волнами по 4, измерено 34 секунды одним только ACL. Доске при
// этом нужны её 280 строк из зеркала: те же проверки чанками по 50 id заняли
// 0,4 секунды. Фильтр именно объектом {ID: [...]} в JSON: строка через запятую
// портал напрямую игнорирует и отдаёт первую страницу без фильтра (проверено
// на боевом портале), а массив ограничивает выборку кандидатами.
const PAGE_SIZE = 50;
const PAGE_WAVE = 4;
// Набор кандидатов меняется вместе с доской, поэтому ключ кэша включает их
// хэш: новая задача в бэклогe сразу считается заново, а повторные загрузки
// доски в пределах TTL портал не дёргают. Прежний полный ACL жил 10 минут,
// здесь вдвое меньше при той же свежести для отзывов доступа.
const CACHE_TTL_MS = 5 * 60_000;

function resultField(result: unknown, key: 'tasks' | 'next'): unknown {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return undefined;
  return (result as Record<string, unknown>)[key];
}

function taskPage(result: unknown): Record<string, unknown>[] {
  const page = Array.isArray(result) ? result : resultField(result, 'tasks');
  if (!Array.isArray(page) || page.some((task) => !task || typeof task !== 'object'))
    throw new Error('Bitrix24 вернул некорректный список задач');
  return page as Record<string, unknown>[];
}

async function fetchChunk(call: Call, chunk: string[]): Promise<string[]> {
  const result = await call(
    'tasks.task.list',
    { select: ['ID'], filter: { ID: chunk } },
    false,
    true,
  );
  const wanted = new Set(chunk);
  const ids: string[] = [];
  for (const task of taskPage(result)) {
    const id = task?.id ?? task?.ID;
    // Лишний id в ответе не повод показать задачу вне кандидатов: портал
    // именно так и отвечает, если фильтр ему не понятен, и тогда это
    // fail-closed подмножество, а не чужие задачи на доске.
    if (id !== undefined && id !== null && wanted.has(String(id))) ids.push(String(id));
  }
  return ids;
}

async function fetchCandidates(call: Call, candidates: string[]): Promise<Set<string>> {
  const ids = new Set<string>();
  const chunks: string[][] = [];
  for (let i = 0; i < candidates.length; i += PAGE_SIZE)
    chunks.push(candidates.slice(i, i + PAGE_SIZE));
  for (let i = 0; i < chunks.length; i += PAGE_WAVE) {
    const wave = await Promise.all(
      chunks.slice(i, i + PAGE_WAVE).map((chunk) => fetchChunk(call, chunk)),
    );
    for (const found of wave) for (const id of found) ids.add(id);
  }
  return ids;
}

const cache = new Map<string, { ids: Set<string>; expires: number }>();
const inflight = new Map<string, Promise<Set<string>>>();

function pruneCache(now: number) {
  for (const [key, entry] of cache) if (entry.expires <= now) cache.delete(key);
}

/**
 * Какие из задач-кандидатов реально видны текущему человеку в портале.
 * tasks.task.list под токеном человека и так не отдаёт чужие задачи, поэтому
 * фильтр по id кандидатов даёт ответ ровно о нужных строках зеркала.
 */
export async function accessibleSprintTaskIds(
  call: Call,
  memberId: string,
  userId: string,
  candidateIds: Iterable<string> = [],
): Promise<Set<string>> {
  const candidates = [...new Set([...candidateIds].map(String).filter(Boolean))].sort();
  if (!candidates.length) return new Set();
  const hash = createHash('sha256').update(candidates.join(',')).digest('hex');
  const key = `${memberId}:${userId}:${hash}`;
  const now = Date.now();
  const cached = cache.get(key);
  if (cached && cached.expires > now) return new Set(cached.ids);
  const pending = inflight.get(key);
  if (pending) return pending;
  const job = (async () => {
    try {
      const ids = await fetchCandidates(call, candidates);
      pruneCache(Date.now());
      cache.set(key, { ids, expires: Date.now() + CACHE_TTL_MS });
      return ids;
    } catch {
      throw new SprintError('SPRINT_ACL_FAILED', 'Не удалось проверить доступ к задачам', 502);
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, job);
  return job;
}
