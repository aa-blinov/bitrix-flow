import { cacheGetEntry, cacheSet } from './mongo';
import { SprintError } from './sprints';
import type { Call } from './sprints';

const PAGE_SIZE = 50;
// Перебор всех доступных задач портала страницами по 50 — секунды работы:
// кэш на 5 секунд из прежней версии означал, что почти каждый первый заход
// на экран спринтов застревал на «Загрузка…». Живём десять минут и дополнительно
// не даём параллельным запросам одного человека считать один и тот же список дважды.
const CACHE_TTL_SECONDS = 600;
// Страницы пагинации независимы и только читаются, поэтому ходим волнами по
// несколько страниц сразу: портал при этом не нагружаем больше прежнего, а холодный
// расчёт ускоряется в разы. Мутаций здесь нет, параллелить чтение можно.
const PAGE_WAVE = 4;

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

type PageResult = { page: Record<string, unknown>[]; next: number | null };

async function fetchPage(call: Call, start: number): Promise<PageResult> {
  const result = await call('tasks.task.list', { select: ['ID'], start }, false, true);
  const page = taskPage(result);
  return { page, next: nextPageStart(result, start, page.length) };
}

function collect(ids: Set<string>, page: Record<string, unknown>[]) {
  for (const task of page) {
    const id = task?.id ?? task?.ID;
    if (id !== undefined && id !== null && id !== '') ids.add(String(id));
  }
}

async function fetchAllIds(call: Call): Promise<Set<string>> {
  const ids = new Set<string>();
  const first = await fetchPage(call, 0);
  collect(ids, first.page);
  if (first.page.length < PAGE_SIZE || first.next === null) return ids;

  // Обычный численный next по шагу страницы: следующие страницы независимы,
  // ходим волнами. Нечисловой курсор (если портал начнёт его отдавать) ведём
  // последовательно по цепочке next, как раньше.
  if (first.next !== PAGE_SIZE) {
    const visited = new Set([0, first.next]);
    let next = first.next;
    for (;;) {
      const res = await fetchPage(call, next);
      collect(ids, res.page);
      if (res.next === null || visited.has(res.next)) return ids;
      visited.add(res.next);
      next = res.next;
    }
  }

  for (let base = PAGE_SIZE; ; base += PAGE_SIZE * PAGE_WAVE) {
    const starts = Array.from({ length: PAGE_WAVE }, (_, i) => base + i * PAGE_SIZE);
    const wave = await Promise.all(starts.map((start) => fetchPage(call, start)));
    let short = false;
    for (const res of wave) {
      collect(ids, res.page);
      if (res.page.length < PAGE_SIZE) short = true;
    }
    if (short) return ids;
  }
}

const inflight = new Map<string, Promise<Set<string>>>();

async function computeAndCache(key: string, call: Call): Promise<Set<string>> {
  const ids = await fetchAllIds(call);
  await cacheSet(key, [...ids], CACHE_TTL_SECONDS);
  return ids;
}

function refresh(key: string, call: Call): Promise<Set<string>> {
  const pending = inflight.get(key);
  if (pending) return pending;
  const job = computeAndCache(key, call)
    .catch(() => {
      throw new SprintError('SPRINT_ACL_FAILED', 'Не удалось проверить доступ к задачам', 502);
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, job);
  return job;
}

export async function accessibleSprintTaskIds(
  call: Call,
  memberId: string,
  userId: string,
): Promise<Set<string>> {
  const key = `sprint-acl:${memberId}:${userId}`;
  const entry = await cacheGetEntry<string[]>(key);
  if (entry && entry.expiresAt > new Date()) return new Set(entry.data);
  if (entry) {
    // Просроченный список лучше, чем ждать полный пересчёт: доступы меняются редко,
    // а экран спринтов из-за них выглядел зависшим. Свежий список досчитаем в фоне;
    // его сбой не роняет показ по устаревшему списку.
    void refresh(key, call).catch(() => {});
    return new Set(entry.data);
  }
  return refresh(key, call);
}
