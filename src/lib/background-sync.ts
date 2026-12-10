// Серверный фоновый поллер задач.
//
// Запускается ровно один раз (через globalThis-синглтон, переживает hot-reload),
// опрашивает Bitrix24 раз в POLL_INTERVAL_MS по всем известным проектам и
// складывает обновления в MongoDB (`tasks` коллекция). После этого клиентские
// `tasksCacheGet` отдают свежие данные мгновенно.
//
// Ключевое требование: поллинг работает и тогда, когда ни один пользователь
// не открыл приложение — он живёт в фоне Next.js-сервера.

import { bx24OAuth } from './oauth-client';
import { getDb } from './mongo';
import { invalidateByPrefix } from './server-cache';
import { enqueueTaskMirrorSync } from './task-mirror';
import { maybeTransitionDiscovery } from './discovery';
import { discoveryStatusFromTags } from './discovery-shared';
import { bitrixTaskTags } from './task-tags';

const POLL_INTERVAL_MS = 60_000; // 60 сек между полными проходами
const FIRST_RUN_DELAY_MS = 15_000; // первый проход после старта сервера
const RECONCILE_EVERY_MS = 10 * 60_000; // полная сверка состава раз в 10 минут
const OVERLAP_MS = 2 * 60_000; // перехлёст окна, чтобы не терять правки на границе прохода
const LOOKBACK_MS = 5 * 60_000; // первый запуск смотрит на 5 мин назад, чтобы поймать задачи, изменённые пока сервер лежал
const PAGE_SIZE = 50; // Bitrix24 tasks.task.list возвращает максимум 50 за раз

interface SyncState {
  intervalId: NodeJS.Timeout | null;
  lastSyncAt: Date;
  lastReconcileAt: number;
  /** Последний проход, в котором все участники синхронизировались без ошибок. */
  lastOkAt: number;
  lastError: string;
  inFlight: boolean;
  subscribers: Set<(event: SyncEvent) => void>;
}

export type SyncEvent =
  | { type: 'task-updated'; memberId: string; projectId: string; count: number }
  | { type: 'sync-complete'; memberId: string; updatedTotal: number }
  | { type: 'sync-error'; memberId: string; error: string };

declare global {
  // eslint-disable-next-line no-var
  var __taskSync: SyncState | undefined;
}

function getState(): SyncState {
  if (!globalThis.__taskSync) {
    globalThis.__taskSync = {
      intervalId: null,
      lastSyncAt: new Date(Date.now() - LOOKBACK_MS),
      lastReconcileAt: 0,
      lastOkAt: 0,
      lastError: '',
      inFlight: false,
      subscribers: new Set(),
    };
  }
  return globalThis.__taskSync;
}

export function startBackgroundSync(): void {
  // В mock-режиме живого портала нет: поллер только сыпал бы 403 в логи.
  if (process.env.MOCK_B24 === '1') {
    console.log('[task-sync] mock-режим: фоновая синхронизация выключена');
    return;
  }
  const state = getState();
  if (state.intervalId) return; // идемпотентно — singleton уже идёт

  // Не конкурируем с первым открытием приложения после рестарта: Bitrix24
  // ограничивает параллельные REST-вызовы. Но и ждать целую минуту незачем —
  // после рестарта состояние тем более устарело, поэтому первый проход через
  // FIRST_RUN_DELAY_MS, дальше по интервалу.
  setTimeout(() => {
    void syncOnce().catch((e) => console.error('[task-sync] iteration failed', e));
  }, FIRST_RUN_DELAY_MS);
  state.intervalId = setInterval(() => {
    void syncOnce().catch((e) => console.error('[task-sync] iteration failed', e));
  }, POLL_INTERVAL_MS);
  console.log(`[task-sync] поллер запущен, интервал ${POLL_INTERVAL_MS / 1000}с`);
}

export function getSyncHealth() {
  const { lastOkAt, lastError } = getState();
  return { lastOkAt, lastError };
}

/** Для админки: health хватает «жив ли», а здесь видно ещё, где проход сейчас. */
export function getSyncStatus() {
  const { lastOkAt, lastError, lastSyncAt, lastReconcileAt, inFlight, intervalId } = getState();
  return {
    running: Boolean(intervalId),
    lastOkAt,
    lastError,
    lastSyncAt: lastSyncAt.getTime(),
    lastReconcileAt,
    inFlight,
  };
}

export function getLastSyncAt(): Date {
  return getState().lastSyncAt;
}

export function subscribeSync(listener: (event: SyncEvent) => void): () => void {
  const state = getState();
  state.subscribers.add(listener);
  return () => {
    state.subscribers.delete(listener);
  };
}

function notify(event: SyncEvent): void {
  getState().subscribers.forEach((l) => {
    try {
      l(event);
    } catch (e) {
      console.error('[task-sync] subscriber error', e);
    }
  });
}

async function syncOnce(): Promise<void> {
  const state = getState();
  if (state.inFlight) return; // не запускаем параллельные проходы
  state.inFlight = true;
  // Окно отсчитываем от начала прохода и с перехлёстом: раньше отметка
  // ставилась по завершении, поэтому всё, что изменилось во время прохода,
  // не попадало ни в этот круг, ни в следующий.
  const startedAt = new Date();
  const since = new Date(state.lastSyncAt.getTime() - OVERLAP_MS);
  try {
    const db = await getDb();
    // Берём все активные OAuth-токены портала
    const tokens = await db
      .collection('user_tokens')
      .find({ access_token: { $exists: true } })
      .toArray();

    let failure = '';
    for (const token of tokens) {
      try {
        if (!(await syncMember(token.member_id as string, since))) failure = 'fetch failed';
        if (Date.now() - state.lastReconcileAt > RECONCILE_EVERY_MS) {
          await reconcileDeleted(token.member_id as string);
          state.lastReconcileAt = Date.now();
        }
      } catch (e) {
        console.error('[task-sync] member failed', token.member_id, e);
        failure = String(e);
        notify({
          type: 'sync-error',
          memberId: String(token.member_id),
          error: String(e),
        });
      }
    }
    state.lastSyncAt = startedAt;
    // Проход, где участник не отдал изменения, успешным не считается: иначе молчащий
    // портал выглядел бы здоровым, пока зеркало тихо стареет.
    if (failure) state.lastError = failure;
    else {
      state.lastOkAt = Date.now();
      state.lastError = '';
    }
  } finally {
    state.inFlight = false;
  }
}

async function syncMember(memberId: string, since: Date): Promise<boolean> {
  const db = await getDb();
  // Раньше проход шёл по списку проектов из локальной БД: 51 запрос за круг,
  // любая сетевая ошибка на первом же проекте обрывала весь круг (а этот
  // портал регулярно не отвечает с части адресов), и задачи вне проектов
  // не синхронизировались вовсе. Один запрос по CHANGED_DATE закрывает всё:
  // и все проекты сразу, и задачи без группы.
  let updated: any[] = [];
  try {
    updated = await fetchChanged(memberId, since);
  } catch (e) {
    console.error('[task-sync] fetch failed', memberId, e);
    throw e;
  }
  if (updated.length === 0) return true;

  await upsertTasks(memberId, updated);
  // Серверный кэш ответов Bitrix сбрасывается на мутациях через прокси, а
  // синк пишет в зеркало напрямую: без сброса клиенты до полуминуты видели
  // старые данные.
  invalidateByPrefix(`${memberId}:`);
  await markSummaryStale(memberId);
  // Вебхук мог потеряться, а DoR заполнили прямо в портале. Фоновый проход
  // повторяет только явно готовые задачи, не читая остальные целиком.
  for (const task of updated) {
    const id = String(task.id || task.ID || '');
    if (!id || discoveryStatusFromTags(bitrixTaskTags(task.tags ?? task.TAGS)) !== 'ready')
      continue;
    try {
      await maybeTransitionDiscovery(memberId, id);
    } catch (error) {
      console.error('[discovery] background transition failed', id, error);
    }
  }
  console.log(`[task-sync] обновлено задач: ${updated.length} (с ${since.toISOString()})`);

  // Клиентам сообщаем по проектам: доска слушает свой projectId.
  const byProject = new Map<string, number>();
  for (const task of updated) {
    const projectId = String(task.groupId ?? task.group?.id ?? task.GROUP_ID ?? '0');
    byProject.set(projectId, (byProject.get(projectId) || 0) + 1);
  }
  for (const [projectId, count] of byProject) {
    notify({ type: 'task-updated', memberId, projectId, count });
    // Пуш в events_stream — существующий /api/events SSE подхватит
    // и раздаст подключённым клиентам (через src/hooks/useSSE.ts).
    await db.collection('events_stream').insertOne({
      member_id: memberId,
      event: {
        type: 'tasks-changed',
        projectId,
        count,
        at: new Date().toISOString(),
      },
      created_at: new Date(),
    });
  }

  notify({ type: 'sync-complete', memberId, updatedTotal: updated.length });
  return true;
}

// Фильтр CHANGED_DATE на портале работает не на всех узлах: один и тот же
// запрос на одном узле возвращает только изменённые задачи, на другом —
// первую страницу задач вообще. Поэтому дату проверяем сами: иначе в зеркало
// попадали бы тысячи неизменившихся задач, а реальные правки терялись.
export function isChangedSince(task: any, sinceMs: number): boolean {
  const raw = task?.changedDate ?? task?.CHANGED_DATE ?? '';
  const changedMs = Date.parse(String(raw));
  // Дату не разобрали — считаем задачу изменённой: лучше лишняя запись в
  // зеркале, чем потерянная правка.
  if (!Number.isFinite(changedMs)) return true;
  return changedMs >= sinceMs;
}

async function fetchChanged(memberId: string, since: Date): Promise<any[]> {
  // Bitrix24 tasks.task.list с фильтром >=CHANGED_DATE возвращает только
  // изменённые после указанной даты. Идём постранично.
  const allTasks: any[] = [];
  const sinceMs = since.getTime();
  let start = 0;
  // На всякий случай — защита от бесконечного цикла (макс 1000 задач за проход)
  for (let page = 0; page < 20; page += 1) {
    const data = await bx24OAuth(
      memberId,
      'tasks.task.list',
      {
        'filter[>=CHANGED_DATE]': since.toISOString(),
        // '*' сохраняет весь набор полей по умолчанию, TAGS добавляет штатные
        // теги задачи — без него зеркало о них не знает.
        'select[0]': '*',
        'select[1]': 'TAGS',
        start: String(start),
      },
      { parallel: true },
    );
    const batch = data?.result?.tasks || data?.tasks || [];
    if (!Array.isArray(batch) || batch.length === 0) break;
    allTasks.push(...batch.filter((task: any) => isChangedSince(task, sinceMs)));
    if (batch.length < PAGE_SIZE) break;
    start += PAGE_SIZE;
  }
  return allTasks;
}

// Изменения ловятся по CHANGED_DATE, а удаление даты не меняет: задача просто
// исчезает из Битрикса. Вебхук ONTASKDELETE её убирает, но если он потерялся
// (или задачу удалили, пока сервер лежал), запись остаётся навсегда — на
// проверке 300 задач зеркала таких призраков нашлось 52. Поэтому регулярно
// сверяем состав и подчищаем: 40 запросов по 50 id на пару тысяч задач.
async function reconcileDeleted(memberId: string): Promise<void> {
  const db = await getDb();
  const alive = new Set<string>();
  const changed = new Map<string, number>();
  let start = 0;
  let complete = true;
  for (let page = 0; page < 200; page += 1) {
    let data: any;
    try {
      data = await bx24OAuth(
        memberId,
        'tasks.task.list',
        { 'select[0]': 'ID', 'select[1]': 'CHANGED_DATE', start: String(start) },
        { parallel: true },
      );
    } catch (e) {
      // Неполный список — не повод удалять: пропускаем сверку до следующего раза.
      console.error('[task-sync] reconcile aborted', memberId, e);
      return;
    }
    const batch = data?.result?.tasks || data?.tasks || [];
    if (!Array.isArray(batch) || batch.length === 0) break;
    batch.forEach((t: any) => {
      const id = String(t.id ?? t.ID);
      alive.add(id);
      changed.set(id, Date.parse(String(t.changedDate ?? t.CHANGED_DATE ?? '')));
    });
    if (batch.length < PAGE_SIZE) break;
    if (page === 199) {
      // Дальше страницы могут быть, а отсутствие в этой выборке ещё не доказывает удаление.
      complete = false;
      break;
    }
    start += PAGE_SIZE;
  }
  if (!complete) {
    console.error('[task-sync] reconcile aborted: список задач превышает лимит сверки', memberId);
    return;
  }
  if (alive.size === 0) return;

  const mirror = await db
    .collection('task_mirror')
    .find({ member_id: memberId }, { projection: { id: 1, 'data.changedDate': 1 } })
    .toArray();
  const localIds = mirror.map((doc) => doc.id);
  const mirrorChanged = new Map(
    mirror.map((doc) => [String(doc.id), Date.parse(String(doc.data?.changedDate ?? ''))]),
  );
  // Сверка в обратную сторону: задача, событие о которой потерялось, в зеркало не
  // попадала никогда, и её часы в аналитике уходили в «без проекта» (10 таких из 2586).
  // Тот же потерянный вебхук оставлял и устаревшую запись: проход выше пишет только в
  // tasks, и задачи, закрытые в портале, неделями числились в зеркале открытыми (4 из 206).
  // Разбор очереди идёт по 20 задач в 15 секунд: без этой проверки сверка через 10 минут
  // поставила бы ещё не разобранные задачи второй раз.
  const queued = new Set(
    (
      await db
        .collection('task_sync_jobs')
        .distinct('task_id', { member_id: memberId, status: { $in: ['pending', 'processing'] } })
    ).map(String),
  );
  for (const id of alive) {
    if (queued.has(id)) continue;
    const local = mirrorChanged.get(id);
    if (local === undefined) await enqueueTaskMirrorSync(memberId, id, 'reconcile');
    else if (Number.isFinite(changed.get(id)) && !(local >= changed.get(id)!))
      await enqueueTaskMirrorSync(memberId, id, 'reconcile-stale');
  }
  const stale = localIds.filter((id: string) => !alive.has(String(id)));
  if (stale.length === 0) return;

  await Promise.all([
    db.collection('task_mirror').deleteMany({ member_id: memberId, id: { $in: stale } }),
    db.collection('tasks').deleteMany({ member_id: memberId, id: { $in: stale } }),
  ]);
  await markSummaryStale(memberId);
  console.log(`[task-sync] удалено задач, которых больше нет в Битриксе: ${stale.length}`);
}

// Сводка проектов живёт отдельным снимком и пересчитывается, только когда её
// пометили устаревшей. Делал это лишь вебхук, поэтому при потере события
// сводка могла показывать вчерашние числа сколь угодно долго.
async function markSummaryStale(memberId: string): Promise<void> {
  try {
    const db = await getDb();
    await db
      .collection('project_summary_snapshots')
      .updateOne({ member_id: memberId }, { $set: { stale: true, stale_at: new Date() } });
  } catch (e) {
    console.error('[task-sync] не удалось пометить сводку устаревшей', e);
  }
}

async function upsertTasks(memberId: string, tasks: any[]): Promise<void> {
  const db = await getDb();
  const ops = tasks.map((t) => {
    const id = String(t.id ?? t.ID);
    const projectId = String(t.groupId ?? t.group?.id ?? t.GROUP_ID ?? '0');
    return {
      updateOne: {
        // При переносе задачи в другой проект группа не входит в ключ, иначе
        // старая запись остаётся висеть. Портал в ключе обязателен: id задач
        // разных порталов могут совпадать.
        filter: { member_id: memberId, id },
        update: {
          $set: {
            groupId: projectId,
            id,
            member_id: memberId,
            data: t,
            updated_at: new Date(),
          },
        },
        upsert: true,
      },
    };
  });
  if (ops.length > 0) {
    await db.collection('tasks').bulkWrite(ops, { ordered: false });
  }
}
