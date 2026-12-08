import { getDb } from './mongo';

// Итог недели это текст от ПМ, а не новая сущность портала: храним рядом с
// зеркалом, чтобы история показывала его без чтения комментариев каждой задачи.
const collection = async () => (await getDb()).collection('sprint_results');

export async function saveSprintResult(memberId: string, sprintId: string, result: string) {
  const text = result.trim().slice(0, 2000);
  await (
    await collection()
  ).updateOne(
    { member_id: memberId, sprint_id: sprintId },
    text
      ? { $set: { result: text, updated_at: new Date() } }
      : { $unset: { result: '' }, $set: { updated_at: new Date() } },
    { upsert: true },
  );
}

export async function sprintResults(memberId: string, sprintIds: string[]) {
  const map = new Map<string, string>();
  if (!sprintIds.length) return map;
  const rows = await (
    await collection()
  )
    .find({ member_id: memberId, sprint_id: { $in: sprintIds } })
    .toArray();
  for (const row of rows) {
    if (typeof row.sprint_id === 'string' && typeof row.result === 'string')
      map.set(row.sprint_id, row.result);
  }
  return map;
}
