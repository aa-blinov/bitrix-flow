// Часы размеров меняются в настройках, а спринт уже прожит: его цифры не должны
// переезжать задним числом. Замораживаем карту часов на момент завершения спринта
// и считаем историю ею, а не текущими настройками.
import { getDb } from './mongo';
import type { SizeHours } from './sprint-shared';

const COLLECTION = 'sprint_size_history';

export async function freezeSprintHours(memberId: string, sprintId: string, hours: SizeHours) {
  await (await getDb()).collection(COLLECTION).updateOne(
    { member_id: memberId, sprint_id: sprintId },
    {
      // $setOnInsert: первая запись и есть момент завершения, позже её не трогаем.
      $setOnInsert: {
        member_id: memberId,
        sprint_id: sprintId,
        sizeHours: hours,
        frozen_at: new Date(),
      },
    },
    { upsert: true },
  );
}

export async function frozenSprintHours(
  memberId: string,
  sprintIds: string[],
): Promise<Map<string, SizeHours>> {
  if (!sprintIds.length) return new Map();
  const rows = await (
    await getDb()
  )
    .collection(COLLECTION)
    .find(
      { member_id: memberId, sprint_id: { $in: sprintIds } },
      { projection: { sprint_id: 1, sizeHours: 1 } },
    )
    .toArray();
  return new Map(rows.map((row) => [String(row.sprint_id), row.sizeHours as SizeHours]));
}
