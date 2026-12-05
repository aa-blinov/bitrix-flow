// Перегруз, возникший вне экрана спринтов: исполнителя сменили в Битриксе, размер или тег
// спринта поставили руками. Подтверждение на экране тут не сработает, поэтому после каждого
// события о задаче сравниваем перегруженных «было / стало» и говорим только о новых.
import type { Db } from 'mongodb';
import { bx24OAuth } from './oauth-client';
import { getDb } from './mongo';
import { invalidateByPrefix } from './server-cache';
import { SPRINT_CAPACITY_HOURS } from './sprint-shared';
import { sizeHoursSettings } from './size-settings';
import { sprintMirrorRows, sprintOverloads, type SprintOverload } from './sprints';

const keyOf = (item: SprintOverload) => `${item.sprintId}:${item.personId}`;
const SEED_KEY = '__seeded__';

/**
 * Что из текущего перегруза ещё не объявлено. Часы у уже известных записей не поднимают
 * тревогу заново: иначе каждая правка в перегруженном спринте слала бы новое сообщение.
 */
export function newOverloads(current: SprintOverload[], knownKeys: Set<string>) {
  return current.filter((item) => !knownKeys.has(keyOf(item)));
}

export function overloadText(item: SprintOverload) {
  return `${item.personName}: ${item.hours} ч при лимите ${SPRINT_CAPACITY_HOURS} ч в «${item.sprintName}»`;
}

async function notify(db: Db, memberId: string, item: SprintOverload, now: Date) {
  const details = {
    type: 'sprint_overload',
    title: 'Перегрузка в спринте',
    message: overloadText(item),
  };
  await db
    .collection('notifications')
    .insertOne({ member_id: memberId, ...details, created_at: now, raw_event: 'SPRINT_OVERLOAD' });
  await db.collection('events_stream').insertOne({
    member_id: memberId,
    event: { ...details, createdAt: now.toISOString() },
    created_at: now,
  });
  invalidateByPrefix(`${memberId}:`);
  // В моке портала нет: bx24OAuth пошёл бы по настоящему адресу из токена и получил 403.
  if (process.env.MOCK_B24 === '1') return;
  // Сообщение в чат служебной задачи дойдёт до ответственного за спринт средствами портала.
  // Сбой портала не отменяет запись в историю выше и не должен ронять обработчик события.
  try {
    const mention = item.ownerId ? `[USER=${item.ownerId}]${item.ownerName}[/USER], ` : '';
    await bx24OAuth(
      memberId,
      'tasks.task.chat.message.send',
      {
        fields: {
          taskId: Number(item.sprintId),
          text: `${mention}перегруз: ${overloadText(item)}. Проверьте план спринта.`,
        },
      },
      { json: true, v3: true },
    );
  } catch (error) {
    console.warn('[sprint-overload] chat message failed', item.sprintId, error);
  }
}

export async function checkSprintOverload(memberId: string, db?: Db) {
  const database = db || (await getDb());
  const state = database.collection('sprint_overloads');
  // Часы размеров из настроек: иначе проверка считала бы ёмкость по старым числам.
  const [rows, hours] = await Promise.all([sprintMirrorRows(memberId), sizeHoursSettings()]);
  const current = sprintOverloads(rows, hours);
  const known = (await state.find({ member_id: memberId }).toArray()) as unknown as Array<{
    key: string;
  }>;
  const knownKeys = new Set(known.map((item) => item.key));
  const now = new Date();

  // Первый проход после выпуска: уже существующий перегруз молча запоминаем, иначе PM
  // получил бы пачку сообщений о том, что он и так видит на экране.
  const seeded = knownKeys.has(SEED_KEY);
  const fresh = seeded ? newOverloads(current, knownKeys) : [];

  const currentKeys = new Set(current.map(keyOf));
  const resolved = known.filter((item) => item.key !== SEED_KEY && !currentKeys.has(item.key));
  if (resolved.length)
    await state.deleteMany({ member_id: memberId, key: { $in: resolved.map((item) => item.key) } });

  const toStore = seeded ? fresh : current;
  const ops = [
    ...toStore.map((item) => ({
      updateOne: {
        filter: { member_id: memberId, key: keyOf(item) },
        update: { $setOnInsert: { member_id: memberId, key: keyOf(item), at: now } },
        upsert: true,
      },
    })),
    ...(seeded
      ? []
      : [
          {
            updateOne: {
              filter: { member_id: memberId, key: SEED_KEY },
              update: { $setOnInsert: { member_id: memberId, key: SEED_KEY, at: now } },
              upsert: true,
            },
          },
        ]),
  ];
  if (ops.length) await state.bulkWrite(ops, { ordered: false });
  for (const item of fresh) await notify(database, memberId, item, now);
  return fresh;
}
