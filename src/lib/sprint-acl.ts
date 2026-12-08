import { cacheGet, cacheSet } from './mongo';
import { SprintError } from './sprints';
import type { Call } from './sprints';

const PAGE_SIZE = 50;
const CACHE_TTL_SECONDS = 60;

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

function nextPageStart(result: unknown, start: number, pageSize: number): number | null {
  const rawNext = resultField(result, 'next');
  if (rawNext !== undefined && rawNext !== null) {
    const next = Number(rawNext);
    return Number.isInteger(next) && next > start ? next : null;
  }
  return pageSize < PAGE_SIZE ? null : start + PAGE_SIZE;
}

export async function accessibleSprintTaskIds(
  call: Call,
  memberId: string,
  userId: string,
): Promise<Set<string>> {
  const key = `sprint-acl:${memberId}:${userId}`;
  const cached = await cacheGet<string[]>(key);
  if (cached !== null) return new Set(cached);

  const ids = new Set<string>();
  const visited = new Set<number>();
  try {
    for (let start = 0; !visited.has(start);) {
      visited.add(start);
      const result = await call('tasks.task.list', { select: ['ID'], start }, false, true);
      const page = taskPage(result);
      for (const task of page) {
        const id = task?.id ?? task?.ID;
        if (id !== undefined && id !== null && id !== '') ids.add(String(id));
      }
      const next = nextPageStart(result, start, page.length);
      if (next === null) break;
      start = next;
    }
  } catch {
    throw new SprintError('SPRINT_ACL_FAILED', 'Не удалось проверить доступ к задачам', 502);
  }

  await cacheSet(key, [...ids], CACHE_TTL_SECONDS);
  return ids;
}
