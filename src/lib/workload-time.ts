import { getDb } from './mongo';
import { invalidateByPrefix } from './server-cache';
import { bx24OAuth } from './oauth-client';
import { portalDay } from './planned-hours';
import { bitrixTaskTags } from './task-tags';
import { isSprintService } from './sprint-shared';

const MAX_CONCURRENT_REQUESTS = 2;

export type TimeEntry = { userId: string; day: string; seconds: number; taskId: string };

const dayKey = (value: unknown) => portalDay(value) || null;

async function taskEntries(memberId: string, taskId: string, start: string, end: string) {
  let result: unknown;
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      result = await bx24OAuth(memberId, 'task.elapseditem.getlist', { TASKID: taskId });
      lastError = undefined;
      break;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
    }
  }
  if (lastError) throw lastError;
  return (Array.isArray(result) ? result : [])
    .map((item: any): TimeEntry | null => {
      // Та же дата, что у основного сбора: иначе одно списание попадало в разные недели
      // в зависимости от того, какой путь сработал.
      const day = dayKey(item.CREATED_DATE);
      if (!day || day < start || day > end) return null;
      return {
        userId: String(item.USER_ID || ''),
        day,
        seconds: Number(item.SECONDS) || 0,
        taskId,
      };
    })
    .filter((entry): entry is TimeEntry => entry !== null && Boolean(entry.userId));
}

function shiftDay(day: string, days: number) {
  const value = new Date(`${day}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export async function globalEntries(memberId: string, start: string, end: string) {
  const entries: TimeEntry[] = [];
  // Без фильтра портал отдаёт всю историю списаний, и сбор одной недели листал её целиком.
  // Запас в день с каждой стороны покрывает разницу часовых поясов портала и сервера,
  // точная граница периода всё равно проверяется ниже по dayKey.
  const filter = { '>=CREATED_DATE': shiftDay(start, -1), '<CREATED_DATE': shiftDay(end, 2) };
  for (let page = 1; ; page += 1) {
    const result = await bx24OAuth(memberId, 'task.elapseditem.getlist', [
      { ID: 'asc' },
      filter,
      ['ID', 'TASK_ID', 'USER_ID', 'SECONDS', 'CREATED_DATE'],
      { NAV_PARAMS: { nPageSize: 50, iNumPage: page } },
    ]);
    const items = Array.isArray(result) ? result : result?.items || [];
    for (const item of items) {
      const day = dayKey(item.CREATED_DATE);
      if (day && day >= start && day <= end && item.USER_ID) {
        entries.push({
          userId: String(item.USER_ID),
          day,
          seconds: Number(item.SECONDS) || 0,
          taskId: String(item.TASK_ID),
        });
      }
    }
    if (items.length < 50) break;
  }
  return entries;
}

async function fallbackEntries(memberId: string, start: string, end: string) {
  const db = await getDb();
  const [mirrored, recent] = await Promise.all([
    db
      .collection('task_mirror')
      .find({ member_id: memberId }, { projection: { id: 1, 'data.tags': 1, 'data.TAGS': 1 } })
      .toArray(),
    db
      .collection('tasks')
      .find({ member_id: memberId }, { projection: { id: 1, 'data.tags': 1, 'data.TAGS': 1 } })
      .toArray(),
  ]);
  const taskIds = [
    ...new Set(
      [...mirrored, ...recent]
        .filter((task) => !isSprintService(bitrixTaskTags(task.data?.tags ?? task.data?.TAGS)))
        .map((task) => String(task.id))
        .filter(Boolean),
    ),
  ];
  const entries: TimeEntry[] = [];
  let skipped = 0;

  for (let index = 0; index < taskIds.length; index += MAX_CONCURRENT_REQUESTS) {
    const batch = await Promise.all(
      taskIds.slice(index, index + MAX_CONCURRENT_REQUESTS).map(async (taskId) => {
        try {
          return await taskEntries(memberId, taskId, start, end);
        } catch (error) {
          console.warn('[workload-time] skipped fallback task', taskId, String(error));
          skipped += 1;
          return [];
        }
      }),
    );
    entries.push(...batch.flat());
  }
  return { entries, skipped };
}

export async function getWorkloadTime(memberId: string, start: string) {
  const db = await getDb();
  return db.collection('workload_time_aggregate').findOne({ member_id: memberId, start });
}

// Признак «идёт сбор» лежит в базе, чтобы пережить перезагрузку страницы. Сбор, начатый
// больше 15 минут назад, считаем оборвавшимся вместе с сервером: иначе крутилка висела бы вечно.
const REFRESH_STALE_MS = 15 * 60_000;

export async function markRefreshing(memberId: string, starts: string[]) {
  if (!starts.length) return;
  const db = await getDb();
  await db.collection('workload_time_status').bulkWrite(
    starts.map((start) => ({
      updateOne: {
        filter: { member_id: memberId, start },
        update: { $set: { refreshing: true, started_at: new Date() } },
        upsert: true,
      },
    })),
  );
}

export async function refreshStatus(
  memberId: string,
  starts: string[],
): Promise<{ refreshing: boolean; error: string }> {
  const db = await getDb();
  const statuses = await db
    .collection('workload_time_status')
    .find({ member_id: memberId, start: { $in: starts } })
    .toArray();
  const fresh = Date.now() - REFRESH_STALE_MS;
  const refreshing = statuses.some(
    (status) => status.refreshing && new Date(status.started_at).getTime() > fresh,
  );
  const failed = statuses.find((status) => !status.refreshing && status.last_error);
  return { refreshing, error: refreshing ? '' : String(failed?.last_error || '') };
}

// Два «Обновить» подряд (вторая вкладка, коллега, ночной сбор) шли параллельно: оба
// стирали и писали одну неделю, и последний перетирал первого. Повтор ждёт уже идущий сбор.
// ponytail: склейка в памяти процесса, при нескольких экземплярах приложения нужен замок в Mongo.
const running = new Map<string, Promise<Awaited<ReturnType<typeof collectWorkloadTime>>>>();

export function refreshWorkloadTime(memberId: string, start: string, end: string) {
  const key = `${memberId}:${start}:${end}`;
  const pending = running.get(key);
  if (pending) return pending;
  const job = collectWorkloadTime(memberId, start, end).finally(() => {
    running.delete(key);
    invalidateByPrefix(`hours:${memberId}:`);
  });
  running.set(key, job);
  return job;
}

async function collectWorkloadTime(memberId: string, start: string, end: string) {
  const db = await getDb();
  await db
    .collection('workload_time_status')
    .updateOne(
      { member_id: memberId, start },
      { $set: { refreshing: true, started_at: new Date() } },
      { upsert: true },
    );

  let failure = '';
  try {
    let entries: TimeEntry[];
    let source = 'global';
    // Пропущенные задачи запасного сбора отчёты показывают предупреждением: неделя
    // с дырой иначе выглядела собранной целиком.
    let skipped = 0;
    try {
      entries = await globalEntries(memberId, start, end);
    } catch (error) {
      source = 'task-fallback';
      console.warn(
        '[workload-time] global time-log query failed; using task fallback',
        String(error),
      );
      ({ entries, skipped } = await fallbackEntries(memberId, start, end));
    }
    await db.collection('workload_time_task').deleteMany({ member_id: memberId, start });
    await db.collection('workload_time_task').insertOne({
      member_id: memberId,
      start,
      task_id: `__${source}__`,
      entries,
      skipped,
      updated_at: new Date(),
    });

    const rows = new Map<string, number>();
    const details: TimeEntry[] = [];
    const stored = await db
      .collection('workload_time_task')
      .find({ member_id: memberId, start })
      .toArray();
    for (const task of stored) {
      for (const entry of task.entries || []) {
        const key = `${entry.userId}:${entry.day}`;
        rows.set(key, (rows.get(key) || 0) + entry.seconds);
        details.push(entry);
      }
    }
    const updated_at = new Date();
    const data = {
      rows: [...rows].map(([key, seconds]) => {
        const [userId, day] = key.split(':');
        return { userId, day, seconds };
      }),
      details,
      updatedAt: updated_at.toISOString(),
    };
    await db
      .collection('workload_time_aggregate')
      .updateOne(
        { member_id: memberId, start },
        { $set: { ...data, updated_at } },
        { upsert: true },
      );
    return data;
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
    throw error;
  } finally {
    await db
      .collection('workload_time_status')
      .updateOne(
        { member_id: memberId, start },
        { $set: { refreshing: false, finished_at: new Date(), last_error: failure } },
        { upsert: true },
      );
  }
}
