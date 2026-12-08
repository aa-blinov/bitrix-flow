// Часы размеров меняются в настройках, а спринт уже прожит: его цифры не должны
// переезжать задним числом. Замораживаем карту часов и исходный состав на момент
// завершения спринта, чтобы история не теряла перенесённые хвосты.
import { getDb } from './mongo';
import { hoursOfSize, sizeFromTags, type SizeHours, type SprintTask } from './sprint-shared';

const COLLECTION = 'sprint_size_history';

export type SprintHistoryTask = Pick<SprintTask, 'id' | 'done' | 'size' | 'sizeHours'>;
export type SprintHistory = { sizeHours: SizeHours; tasks?: SprintHistoryTask[] };

export async function freezeSprintHours(
  memberId: string,
  sprintId: string,
  hours: SizeHours,
  tasks?: SprintHistoryTask[],
  replace = false,
) {
  const data = {
    member_id: memberId,
    sprint_id: sprintId,
    sizeHours: hours,
    ...(tasks ? { tasks } : {}),
    frozen_at: new Date(),
  };
  await (
    await getDb()
  )
    .collection(COLLECTION)
    .updateOne(
      { member_id: memberId, sprint_id: sprintId },
      replace ? { $set: data } : { $setOnInsert: data },
      { upsert: true },
    );
}

export async function frozenSprintHistory(
  memberId: string,
  sprintIds: string[],
): Promise<Map<string, SprintHistory>> {
  if (!sprintIds.length) return new Map();
  const rows = await (
    await getDb()
  )
    .collection(COLLECTION)
    .find(
      { member_id: memberId, sprint_id: { $in: sprintIds } },
      { projection: { sprint_id: 1, sizeHours: 1, tasks: 1 } },
    )
    .toArray();
  return new Map(
    rows.map((row) => [
      String(row.sprint_id),
      {
        sizeHours: row.sizeHours as SizeHours,
        tasks: row.tasks as SprintHistoryTask[] | undefined,
      },
    ]),
  );
}

export function sprintHistoryTask(
  task: Record<string, unknown>,
  tags: string[],
  hours: SizeHours,
): SprintHistoryTask {
  const size = sizeFromTags(tags);
  return {
    id: String(task.id ?? task.ID ?? ''),
    done: String(task.status ?? task.STATUS ?? '') === '5',
    size,
    sizeHours: hoursOfSize(size, hours),
  };
}
