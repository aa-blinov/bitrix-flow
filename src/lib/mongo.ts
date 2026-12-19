// Server-only MongoDB кэш. Клиентские компоненты используют fallback in-memory.

import { MongoClient, Db } from 'mongodb';

const MONGO_URL = process.env.MONGO_URL || 'mongodb://localhost:27017';
const DB_NAME = process.env.MONGO_DB || 'bitrix_kanban';

let db: Db | null = null;
let connecting: Promise<Db> | null = null;
let syncWorkerStarted = false;

export function getDb(): Promise<Db> {
  if (db) return Promise.resolve(db);
  // Холодный старт и параллельные запросы страницы раньше создавали по клиенту
  // и по полному набору индексов на каждого. Один promise закрывает оба случая.
  if (!connecting) {
    connecting = (async () => {
      const nextClient = new MongoClient(MONGO_URL, {
        serverSelectionTimeoutMS: 5000,
      });
      try {
        await nextClient.connect();
        const nextDb = nextClient.db(DB_NAME);
        await setupIndexes(nextDb);
        startSyncWorker();
        startWorkloadTimeScheduler();
        db = nextDb;
        return nextDb;
      } catch (error) {
        await nextClient.close().catch(() => {});
        throw error;
      }
    })().catch((error) => {
      connecting = null;
      throw error;
    });
  }
  return connecting;
}

function startWorkloadTimeScheduler() {
  void import('./workload-time-scheduler')
    .then(({ startWorkloadTimeScheduler: start }) => start())
    .catch((error) => console.error('Workload-time scheduler failed to start', error));
}

function startSyncWorker() {
  if (syncWorkerStarted) return;
  syncWorkerStarted = true;
  const timer = setInterval(() => {
    void import('./task-mirror')
      .then(({ processTaskMirrorJobs }) => processTaskMirrorJobs(undefined, 20))
      .catch((error) => console.error('Task mirror worker failed', error));
  }, 15_000);
  timer.unref();
}

async function setupIndexes(database: Db) {
  // Раньше все createIndex шли одной цепочкой в try/catch {}: первая же
  // ошибка обрывала остальные, и молча — ни лога, ни индекса.
  const specs: Array<[string, Record<string, 1 | -1>, Record<string, unknown>?]> = [
    ['cache', { key: 1 }],
    ['cache', { expiresAt: 1 }, { expireAfterSeconds: 0 }],
    ['app_users', { username: 1 }, { unique: true }],
    ['user_tokens', { member_id: 1 }, { unique: true }],
    ['user_tokens', { updated_at: -1, installed_at: -1, _id: -1 }],
    ['person_tokens', { member_id: 1, user_id: 1 }, { unique: true }],
    ['projects', { id: 1 }, { unique: true }],
    ['projects', { member_id: 1 }],
    ['project_summary_snapshots', { member_id: 1 }, { unique: true }],
    ['workload_time_task', { member_id: 1, start: 1 }],
    ['workload_time_aggregate', { member_id: 1, start: 1 }],
    ['workload_time_status', { member_id: 1, start: 1 }],
    ['stages', { entityId: 1, stageId: 1 }, { unique: true }],
    ['tasks', { id: 1 }, { unique: true }],
    ['tasks', { groupId: 1 }],
    ['tasks', { member_id: 1, id: 1 }],
    ['comments', { taskId: 1, id: 1 }, { unique: true }],
    ['time_entries', { taskId: 1, id: 1 }, { unique: true }],
    ['task_mirror', { member_id: 1, id: 1 }, { unique: true }],
    ['task_mirror', { member_id: 1, project_id: 1 }],
    ['task_mirror', { member_id: 1, updated_at: -1 }],
    ['task_mirror', { member_id: 1, synced_at: -1 }],
    ['sprint_locks', { key: 1 }, { unique: true }],
    ['sprint_create_requests', { member_id: 1, request_id: 1 }, { unique: true }],
    ['release_create_requests', { member_id: 1, request_id: 1 }, { unique: true }],
    ['tasks', { member_id: 1, updated_at: -1 }],
    ['task_sync_jobs', { member_id: 1, status: 1, next_run_at: 1 }],
    ['sessions', { session_hash: 1 }, { unique: true }],
    ['sessions', { expiresAt: 1 }, { expireAfterSeconds: 0 }],
    ['mcp_tokens', { hash: 1 }, { unique: true }],
    ['mcp_tokens', { user_id: 1 }],
    ['mcp_tokens', { refresh_hash: 1 }, { unique: true, sparse: true }],
    ['mcp_tokens', { refresh_expires_at: 1 }, { expireAfterSeconds: 0 }],
    ['oauth_clients', { client_id: 1 }, { unique: true }],
    ['oauth_clients', { expires_at: 1 }, { expireAfterSeconds: 0 }],
    ['oauth_codes', { hash: 1 }, { unique: true }],
    ['oauth_codes', { expires_at: 1 }, { expireAfterSeconds: 0 }],
    // Поток событий и история уведомлений росли без границ (4655 и 3976
    // записей, ни одного индекса): SSE и колокольчик читали их полным сканом.
    ['events_stream', { member_id: 1, _id: 1 }],
    ['events_stream', { created_at: 1 }, { expireAfterSeconds: 2 * 24 * 60 * 60 }],
    ['notifications', { member_id: 1, created_at: -1 }],
    ['notifications', { created_at: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 }],
    [
      'notifications',
      { member_id: 1, groupKey: 1 },
      { unique: true, partialFilterExpression: { groupKey: { $exists: true } } },
    ],
    // Задания синка копились навсегда (22 тысячи за три месяца). TTL по отметкам
    // завершения: у ждущих и взятых в работу этих полей нет, их индекс не тронет.
    ['task_sync_jobs', { completed_at: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 }],
    ['task_sync_jobs', { failed_at: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 }],
    ['deadline_changes', { member_id: 1, messageId: 1 }, { unique: true }],
    ['deadline_changes', { member_id: 1, at: 1 }],
    ['wiki_outline_links', { member_id: 1, outline_id: 1 }, { unique: true }],
    // /api/tasks/all джойнит клиента по проекту на каждую задачу: без индекса
    // это скан реестра на каждую строку выборки.
    ['project_status', { projectId: 1 }],
  ];
  for (const [collection, key, options] of specs) {
    try {
      await database.collection(collection).createIndex(key, options ?? {});
    } catch (error) {
      console.error(`[mongo] индекс ${collection} ${JSON.stringify(key)} не создан`, error);
    }
  }
}

export interface CachedItem<T> {
  key: string;
  data: T;
  expiresAt: Date;
}

export async function cacheGet<T>(key: string): Promise<T | null> {
  try {
    const database = await getDb();
    const item = await database.collection<CachedItem<T>>('cache').findOne({ key });
    if (!item) return null;
    if (item.expiresAt < new Date()) return null;
    return item.data;
  } catch {
    return null;
  }
}

/** Запись кэша как есть, в том числе просроченную: для stale-while-revalidate. */
export async function cacheGetEntry<T>(key: string): Promise<CachedItem<T> | null> {
  try {
    const database = await getDb();
    return await database.collection<CachedItem<T>>('cache').findOne({ key });
  } catch {
    return null;
  }
}

export async function cacheSet<T>(key: string, data: T, ttlSeconds: number): Promise<void> {
  try {
    const database = await getDb();
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
    await database
      .collection<CachedItem<T>>('cache')
      .replaceOne({ key }, { key, data, expiresAt }, { upsert: true });
  } catch {}
}

export async function cacheInvalidate(key: string): Promise<void> {
  try {
    const database = await getDb();
    await database.collection('cache').deleteOne({ key });
  } catch {}
}

export async function cacheInvalidateByPrefix(prefix: string): Promise<void> {
  try {
    const database = await getDb();
    await database.collection('cache').deleteMany({ key: { $regex: `^${prefix}` } });
  } catch {}
}

export async function stagesCacheGet(entityId: string): Promise<any[] | null> {
  try {
    const database = await getDb();
    const docs = await database.collection('stages').find({ entityId }).toArray();
    return docs.length > 0 ? docs.map((d) => d.data) : null;
  } catch {
    return null;
  }
}

export async function stagesCacheSet(entityId: string, stages: any[]): Promise<void> {
  try {
    const database = await getDb();
    await database.collection('stages').deleteMany({ entityId });
    if (stages.length > 0) {
      await database
        .collection('stages')
        .insertMany(
          stages.map((data) => ({ entityId, stageId: data.ID, data, cachedAt: new Date() })),
        );
    }
  } catch {}
}

export async function tasksCacheGet(groupId: string): Promise<any[] | null> {
  try {
    const database = await getDb();
    const docs = await database.collection('tasks').find({ groupId }).toArray();
    return docs.length > 0 ? docs.map((d) => d.data) : null;
  } catch {
    return null;
  }
}

export async function tasksCacheSet(groupId: string, tasks: any[]): Promise<void> {
  try {
    const database = await getDb();
    await database.collection('tasks').deleteMany({ groupId });
    if (tasks.length > 0) {
      await database
        .collection('tasks')
        .insertMany(tasks.map((data) => ({ groupId, id: data.id, data, cachedAt: new Date() })));
    }
  } catch {}
}

export async function taskInvalidate(taskId: string): Promise<void> {
  try {
    const database = await getDb();
    await database.collection('tasks').deleteOne({ id: taskId });
    await database.collection('comments').deleteMany({ taskId });
    await database.collection('time_entries').deleteMany({ taskId });
  } catch {}
}
