import { getDb } from '@/lib/mongo';
import { bx24OAuth } from '@/lib/oauth-client';
import { randomUUID } from 'node:crypto';
import { tagNewTask } from '@/lib/project-class-tags';
import { invalidateTaskMirrorVersion } from './task-mirror-query';
import { bitrixTaskTags } from './task-tags';
import { discoveryStatusFromTags } from './discovery-shared';

function taskId(task: any) {
  return String(task?.id || task?.ID || '');
}

function projectId(task: any) {
  return String(task?.group?.id || task?.groupId || task?.group_id || task?.GROUP_ID || '0');
}

function parentId(task: any) {
  return String(task?.parentId || task?.parent_id || task?.PARENT_ID || '');
}

// Удалённая задача должна исчезнуть из обеих коллекций: список склеивает
// task_mirror и tasks, поэтому запись, снесённая только в одной, возвращалась
// призраком из второй.
export async function removeTask(memberId: string, id: string) {
  const db = await getDb();
  await Promise.all([
    db.collection('task_mirror').deleteMany({ member_id: memberId, id }),
    db.collection('tasks').deleteMany({ member_id: memberId, id }),
  ]);
}

export async function saveTaskMirror(memberId: string, task: any) {
  const resolvedId = taskId(task);
  if (!resolvedId) return;
  const db = await getDb();
  await db.collection('task_mirror').updateOne(
    { member_id: memberId, id: resolvedId },
    {
      $set: {
        member_id: memberId,
        id: resolvedId,
        project_id: projectId(task),
        parent_id: parentId(task),
        data: task,
        synced_at: new Date(),
      },
    },
    { upsert: true },
  );
  invalidateTaskMirrorVersion(memberId);
}

export async function syncTaskMirror(memberId: string, id: string, event: string) {
  if (!id) return;
  if (event === 'ONTASKDELETE') {
    await removeTask(memberId, id);
    return;
  }
  // tasks.task.get без select не отдаёт теги, а с select отдаёт только их:
  // два запроса параллельно. Раньше любая правка задачи из интерфейса
  // перезаписывала зеркало без тегов, и они пропадали до полного синка.
  const [response, tagged] = await Promise.all([
    bx24OAuth(memberId, 'tasks.task.get', { taskId: id }),
    bx24OAuth(memberId, 'tasks.task.get', {
      taskId: id,
      'select[0]': 'ID',
      'select[1]': 'TAGS',
    }),
  ]);
  const task = response?.task || response;
  const tags = (tagged?.task || tagged)?.tags;
  if (task && tags !== undefined) task.tags = tags;
  const resolvedId = taskId(task);
  if (!resolvedId) return;
  await saveTaskMirror(memberId, task);
  // Новая задача проекта с классом сразу получает его тег: класс должен лежать на задаче.
  if (event === 'ONTASKADD')
    await tagNewTask(
      memberId,
      resolvedId,
      projectId(task),
      String(task.createdBy || task.creator?.id || ''),
    );
}

// Reuses the verified complete paginated summary snapshot for the initial mirror.
export async function seedTaskMirror(memberId: string) {
  const db = await getDb();
  const mirror = db.collection('task_mirror');
  if (await mirror.countDocuments({ member_id: memberId }, { limit: 1 })) return;
  const snapshot = await db
    .collection('project_summary_snapshots')
    .findOne({ member_id: memberId });
  const tasks = snapshot?.source?.tasks;
  if (!Array.isArray(tasks) || tasks.length === 0) return;
  await mirror.bulkWrite(
    tasks.map((task: any) => ({
      updateOne: {
        filter: { member_id: memberId, id: taskId(task) },
        update: {
          $set: {
            member_id: memberId,
            id: taskId(task),
            project_id: projectId(task),
            parent_id: parentId(task),
            data: task,
            synced_at: new Date(),
          },
        },
        upsert: true,
      },
    })),
    { ordered: false },
  );
  await transitionDiscoveryBackfill(memberId, tasks);
}

export async function enqueueTaskMirrorSync(memberId: string, id: string, event: string) {
  if (!id) return;
  const db = await getDb();
  await db.collection('task_sync_jobs').insertOne({
    member_id: memberId,
    task_id: id,
    event,
    status: 'pending',
    attempts: 0,
    next_run_at: new Date(),
    created_at: new Date(),
  });
}

// Зеркало заполняют несколько путей: cold start, первый запрос спринтов и snapshot.
// Готовую задачу проверяем сразу, а сбой перевода в Delivery превращаем в retry-job,
// иначе неизменная задача может навсегда остаться в Discovery.
export async function transitionDiscoveryBackfill(memberId: string, tasks: any[]) {
  const ready = tasks.filter(
    (task) => discoveryStatusFromTags(bitrixTaskTags(task.tags ?? task.TAGS)) === 'ready',
  );
  if (!ready.length) return;
  const { maybeTransitionDiscovery } = await import('./discovery');
  for (const task of ready) {
    const id = String(task.id || task.ID || '');
    if (!id) continue;
    try {
      await maybeTransitionDiscovery(memberId, id);
    } catch (error) {
      console.error('[discovery] backfill transition failed', id, error);
      await enqueueTaskMirrorSync(memberId, id, 'ONTASKUPDATE');
    }
  }
}

export async function processTaskMirrorJobs(memberId?: string, limit = 10) {
  const db = await getDb();
  const jobs = db.collection('task_sync_jobs');
  for (let processed = 0; processed < limit; processed += 1) {
    const now = new Date();
    const lock = randomUUID();
    const claim: any = await jobs.findOneAndUpdate(
      {
        ...(memberId ? { member_id: memberId } : {}),
        $or: [
          { status: 'pending', next_run_at: { $lte: now } },
          { status: 'processing', locked_until: { $lte: now } },
        ],
      },
      {
        $set: {
          status: 'processing',
          lock,
          locked_until: new Date(Date.now() + 60_000),
          started_at: now,
        },
      },
      { sort: { created_at: 1 }, returnDocument: 'after' },
    );
    const job = claim?.value ?? claim;
    if (!job?._id) break;
    try {
      await seedTaskMirror(job.member_id);
      await syncTaskMirror(job.member_id, job.task_id, job.event);
      const row = await db
        .collection('task_mirror')
        .findOne(
          { member_id: job.member_id, id: job.task_id },
          { projection: { 'data.tags': 1, 'data.TAGS': 1 } },
        );
      if (
        row &&
        discoveryStatusFromTags(bitrixTaskTags(row.data?.tags ?? row.data?.TAGS)) === 'ready'
      ) {
        const { maybeTransitionDiscovery } = await import('./discovery');
        await maybeTransitionDiscovery(job.member_id, job.task_id);
      }
      await jobs.updateOne(
        { _id: job._id, lock },
        {
          $set: { status: 'done', completed_at: new Date() },
          $unset: { lock: '', locked_until: '' },
        },
      );
    } catch (error) {
      const attempts = Number(job.attempts || 0) + 1;
      const retryable = attempts < 8;
      await jobs.updateOne(
        { _id: job._id, lock },
        {
          $set: retryable
            ? {
                status: 'pending',
                attempts,
                next_run_at: new Date(Date.now() + Math.min(300_000, 1_000 * 2 ** attempts)),
                last_error: String(error),
              }
            : { status: 'failed', attempts, failed_at: new Date(), last_error: String(error) },
          $unset: { lock: '', locked_until: '' },
        },
      );
    }
  }
}
