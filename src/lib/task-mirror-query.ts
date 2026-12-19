import type { Db } from 'mongodb';
import { getDb } from '@/lib/mongo';
import { SPRINT_SERVICE_TAG } from './sprint-shared';
import { DISCOVERY_CHECKS, DISCOVERY_STAGES } from './discovery-shared';
import { RELEASE_SERVICE_TAG } from './release-shared';

const rawTags = { $ifNull: ['$data.tags', '$data.TAGS'] };

// Нормализация task_mirror: полезная нагрузка приходит и из REST, и из вебхуков,
// поэтому у полей два регистра. Приводим один раз — этими же полями фильтрует
// /api/tasks/all и агрегирует /api/workload/summary, иначе числа в списке и в
// календаре нагрузки расходятся.
export const normalizedTaskFields = {
  taskId: {
    $convert: {
      input: { $ifNull: ['$data.id', '$data.ID'] },
      to: 'string',
      onError: '',
      onNull: '',
    },
  },
  title: { $ifNull: ['$data.title', '$data.TITLE'] },
  description: { $ifNull: ['$data.description', '$data.DESCRIPTION'] },
  // Чат задачи: без него карточка тянула задачу ещё раз, только чтобы узнать
  // id чата для чтения комментариев.
  chatId: {
    $convert: {
      input: { $ifNull: ['$data.chatId', '$data.CHAT_ID'] },
      to: 'string',
      onError: '',
      onNull: '',
    },
  },
  rawStatus: {
    $convert: {
      input: { $ifNull: ['$data.status', '$data.STATUS'] },
      to: 'string',
      onError: '',
      onNull: '',
    },
  },
  // У задачи вне проекта Bitrix отдаёт group пустым массивом, а $ifNull массив
  // за null не считает — $convert падал, и groupId выходил пустой строкой
  // вместо '0'. Из-за этого задачи без проекта не находились ни одним фильтром.
  groupId: {
    $let: {
      vars: {
        raw: {
          $cond: [
            { $eq: [{ $type: '$data.group' }, 'object'] },
            '$data.group.id',
            { $ifNull: ['$data.groupId', '$data.GROUP_ID'] },
          ],
        },
      },
      in: {
        $let: {
          vars: {
            text: { $convert: { input: '$$raw', to: 'string', onError: '0', onNull: '0' } },
          },
          in: { $cond: [{ $eq: ['$$text', ''] }, '0', '$$text'] },
        },
      },
    },
  },
  groupName: {
    $ifNull: ['$data.group.name', { $ifNull: ['$data.groupName', '$data.GROUP_NAME'] }],
  },
  responsibleId: {
    $convert: {
      input: {
        $ifNull: [
          '$data.responsible.id',
          { $ifNull: ['$data.responsibleId', '$data.RESPONSIBLE_ID'] },
        ],
      },
      to: 'string',
      onError: '',
      onNull: '',
    },
  },
  responsibleName: {
    $ifNull: [
      '$data.responsible.name',
      { $ifNull: ['$data.responsibleName', '$data.RESPONSIBLE_NAME'] },
    ],
  },
  // Постановщик виден в списках рядом с исполнителем; имя берём из той же строки,
  // что и исполнителя, иначе колонка показывала бы «#5» вместо человека.
  creatorName: {
    $ifNull: ['$data.creator.name', { $ifNull: ['$data.creatorName', '$data.CREATOR_NAME'] }],
  },
  creatorId: {
    $convert: {
      input: {
        $ifNull: ['$data.creator.id', { $ifNull: ['$data.createdBy', '$data.CREATED_BY'] }],
      },
      to: 'string',
      onError: '',
      onNull: '',
    },
  },
  // Соисполнители и наблюдатели приходят массивом id (или отсутствуют вовсе).
  accompliceIds: {
    $map: {
      input: {
        $let: {
          vars: { raw: { $ifNull: ['$data.accomplices', '$data.ACCOMPLICES'] } },
          in: { $cond: [{ $isArray: '$$raw' }, '$$raw', []] },
        },
      },
      as: 'id',
      in: { $toString: '$$id' },
    },
  },
  auditorIds: {
    $map: {
      input: {
        $let: {
          vars: { raw: { $ifNull: ['$data.auditors', '$data.AUDITORS'] } },
          in: { $cond: [{ $isArray: '$$raw' }, '$$raw', []] },
        },
      },
      as: 'id',
      in: { $toString: '$$id' },
    },
  },
  changedDate: { $ifNull: ['$data.changedDate', '$data.CHANGED_DATE'] },
  createdDate: { $ifNull: ['$data.createdDate', '$data.CREATED_DATE'] },
  deadline: { $ifNull: ['$data.deadline', '$data.DEADLINE'] },
  planStart: { $ifNull: ['$data.startDatePlan', '$data.START_DATE_PLAN'] },
  planEnd: { $ifNull: ['$data.endDatePlan', '$data.END_DATE_PLAN'] },
  priorityValue: { $ifNull: ['$data.priority', '$data.PRIORITY'] },
  stageId: {
    $convert: {
      input: { $ifNull: ['$data.stageId', '$data.STAGE_ID'] },
      to: 'string',
      onError: '',
      onNull: '0',
    },
  },
  // Битрикс отдаёт часы строкой («108000»), а Mongo сравнивает строку с числом
  // по типу, а не по значению: без приведения «факт больше плана» срабатывало
  // почти на всех задачах, и сортировка по часам шла лексикографически.
  estimate: {
    $convert: {
      input: { $ifNull: ['$data.timeEstimate', '$data.TIME_ESTIMATE'] },
      to: 'double',
      onError: 0,
      onNull: 0,
    },
  },
  actual: {
    $convert: {
      input: { $ifNull: ['$data.timeSpentInLogs', '$data.TIME_SPENT_IN_LOGS'] },
      to: 'double',
      onError: 0,
      onNull: 0,
    },
  },
  comments: { $ifNull: ['$data.commentsCount', '$data.COMMENTS_COUNT'] },
  parent: { $ifNull: ['$data.parentId', '$data.PARENT_ID'] },
  // Штатные теги приходят объектом id -> { id, title } или массивом строк.
  bitrixTags: {
    $map: {
      input: {
        $cond: [
          { $eq: [{ $type: rawTags }, 'array'] },
          rawTags,
          {
            $cond: [{ $eq: [{ $type: rawTags }, 'object'] }, { $objectToArray: rawTags }, []],
          },
        ],
      },
      as: 'tag',
      in: {
        $let: {
          vars: {
            value: {
              $cond: [
                { $eq: [{ $type: '$$tag' }, 'string'] },
                '$$tag',
                { $ifNull: ['$$tag.v', '$$tag'] },
              ],
            },
          },
          in: {
            $cond: [
              { $eq: [{ $type: '$$value' }, 'string'] },
              '$$value',
              { $ifNull: ['$$value.title', { $ifNull: ['$$value.TITLE', ''] }] },
            ],
          },
        },
      },
    },
  },
};

// Поля спринтов считаются после bitrixTags: в одном $set Mongo ещё не видит
// соседнее вычисленное поле. Системные теги читаем только из штатных, #хэштег
// из текста задачи остаётся пользовательским.
const systemTagKeys = {
  $map: {
    input: {
      $filter: {
        input: { $ifNull: ['$bitrixTags', []] },
        as: 'tag',
        cond: { $ne: [{ $substrCP: ['$$tag', 0, 1] }, '#'] },
      },
    },
    as: 'tag',
    in: { $toLower: '$$tag' },
  },
};

const sprintTagIds = {
  $map: {
    input: {
      $filter: {
        input: systemTagKeys,
        as: 'tag',
        cond: { $regexMatch: { input: '$$tag', regex: '^sprint:[0-9]{1,12}$' } },
      },
    },
    as: 'tag',
    in: { $substrCP: ['$$tag', 7, 12] },
  },
};

const sizeTagValues = {
  $map: {
    input: {
      $filter: {
        input: systemTagKeys,
        as: 'tag',
        // Размер теперь обычный тег (`xs`), старое `size:xs` читаем тоже.
        cond: { $regexMatch: { input: '$$tag', regex: '^(size:)?(xxs|xs|s|m|l|xl)$' } },
      },
    },
    as: 'tag',
    in: { $toUpper: { $replaceOne: { input: '$$tag', find: 'size:', replacement: '' } } },
  },
};

// Приоритет и тип это обычные теги портала (`P1`, `Баг`), поэтому читаем штатные теги как есть, с
// опцией i: $toLower не приводит кириллицу. Берём значение, только если оно ровно одно.
const plainTags = {
  $filter: {
    input: { $ifNull: ['$bitrixTags', []] },
    as: 'tag',
    cond: { $ne: [{ $substrCP: ['$$tag', 0, 1] }, '#'] },
  },
};
const hasTag = (pattern: string) => ({
  $anyElementTrue: {
    $map: {
      input: plainTags,
      as: 'tag',
      in: { $regexMatch: { input: '$$tag', regex: `^(${pattern})$`, options: 'i' } },
    },
  },
});
const oneOfValues = (candidates: { value: string; pattern: string }[]) => ({
  $let: {
    vars: {
      found: {
        $filter: {
          input: candidates.map((item) => ({
            $cond: [hasTag(item.pattern), item.value, null],
          })),
          as: 'item',
          cond: { $ne: ['$$item', null] },
        },
      },
    },
    in: { $cond: [{ $eq: [{ $size: '$$found' }, 1] }, { $arrayElemAt: ['$$found', 0] }, null] },
  },
});

const discoveryStatusExpression = {
  $let: {
    vars: {
      found: {
        $filter: {
          input: DISCOVERY_STAGES.map((stage) => ({ value: stage.id, tag: stage.tag })),
          as: 'item',
          cond: { $in: ['$$item.tag', systemTagKeys] },
        },
      },
    },
    in: {
      $cond: [{ $eq: [{ $size: '$$found' }, 1] }, { $arrayElemAt: ['$$found.value', 0] }, null],
    },
  },
};

export const normalizedDiscoveryFields = {
  discoveryStatus: discoveryStatusExpression,
  isDiscoveryTask: {
    $gt: [
      {
        $size: {
          $filter: {
            input: systemTagKeys,
            as: 'tag',
            cond: { $in: ['$$tag', DISCOVERY_STAGES.map((stage) => stage.tag)] },
          },
        },
      },
      0,
    ],
  },
  discoveryChecks: Object.fromEntries(
    DISCOVERY_CHECKS.map((check) => [check.id, { $in: [check.tag, systemTagKeys] }]),
  ),
};

const workflowValue = (prefix: string, pattern: string) => ({
  $let: {
    vars: {
      found: {
        $map: {
          input: {
            $filter: {
              input: systemTagKeys,
              as: 'tag',
              cond: { $regexMatch: { input: '$$tag', regex: `^${prefix}(${pattern})$` } },
            },
          },
          as: 'tag',
          in: { $substrCP: ['$$tag', prefix.length, 64] },
        },
      },
    },
    in: {
      $cond: [
        { $eq: [{ $size: { $setUnion: ['$$found'] } }, 1] },
        { $arrayElemAt: [{ $setUnion: ['$$found'] }, 0] },
        null,
      ],
    },
  },
});

export const normalizedWorkflowFields = {
  rndState: workflowValue('rnd:state:', 'queue|design|confirm|active|review|done|parked'),
  rndSource: workflowValue('rnd:source:', 'product|market|tech'),
  rndLimit: {
    $convert: {
      input: workflowValue('rnd:limit:', '[0-9]{1,3}(?:\\.[0-9]{1,2})?'),
      to: 'double',
      onError: null,
      onNull: null,
    },
  },
  rndInitiatorId: workflowValue('rnd:initiator:', '[0-9]{1,12}'),
  rndAcceptorId: workflowValue('rnd:acceptor:', '[0-9]{1,12}'),
  rndDecision: workflowValue('rnd:decision:', 'requirements|initiative|delivery|closed'),
  isDeliveryTask: { $in: ['flow:delivery', systemTagKeys] },
  isDraftTask: { $in: ['flow:draft', systemTagKeys] },
  isBlockedTask: { $in: ['flow:blocked', systemTagKeys] },
  isOrganizationalTask: { $in: ['flow:organizational', systemTagKeys] },
  dodChecks: {
    tested: { $in: ['dod:tested', systemTagKeys] },
    docs: { $in: ['dod:docs', systemTagKeys] },
    accepted: { $in: ['dod:accepted', systemTagKeys] },
  },
};

const releaseTagIds = {
  $map: {
    input: {
      $filter: {
        input: systemTagKeys,
        as: 'tag',
        cond: { $regexMatch: { input: '$$tag', regex: '^release:[1-9][0-9]{0,11}$' } },
      },
    },
    as: 'tag',
    in: { $substrCP: ['$$tag', 8, 12] },
  },
};

export const normalizedReleaseFields = {
  releaseId: {
    $let: {
      vars: { ids: { $setUnion: [releaseTagIds] } },
      in: {
        $cond: [{ $eq: [{ $size: '$$ids' }, 1] }, { $arrayElemAt: ['$$ids', 0] }, null],
      },
    },
  },
  isReleaseTask: { $in: [RELEASE_SERVICE_TAG, systemTagKeys] },
  hasReleaseTag: {
    $gt: [
      {
        $size: {
          $filter: {
            input: systemTagKeys,
            as: 'tag',
            cond: { $regexMatch: { input: '$$tag', regex: '^release:' } },
          },
        },
      },
      0,
    ],
  },
  isServiceTask: {
    $or: [
      { $in: [SPRINT_SERVICE_TAG, systemTagKeys] },
      { $in: [RELEASE_SERVICE_TAG, systemTagKeys] },
    ],
  },
};

export const normalizedSprintFields = {
  prio: oneOfValues(['P1', 'P2', 'P3'].map((value) => ({ value, pattern: value }))),
  taskType: oneOfValues([
    { value: 'feature', pattern: 'фича|feature' },
    { value: 'bug', pattern: 'баг|bug' },
    { value: 'debt', pattern: 'техдолг|tech ?debt|debt' },
  ]),
  isSprintTask: { $in: [SPRINT_SERVICE_TAG, systemTagKeys] },
  hasSprintTag: {
    $gt: [
      {
        $size: {
          $filter: {
            input: systemTagKeys,
            as: 'tag',
            cond: { $regexMatch: { input: '$$tag', regex: '^sprint:' } },
          },
        },
      },
      0,
    ],
  },
  sprintId: {
    $let: {
      vars: { ids: { $setUnion: [sprintTagIds] } },
      in: {
        $cond: [{ $eq: [{ $size: '$$ids' }, 1] }, { $arrayElemAt: ['$$ids', 0] }, null],
      },
    },
  },
  size: {
    $let: {
      vars: { sizes: { $setUnion: [sizeTagValues] } },
      in: {
        $cond: [{ $eq: [{ $size: '$$sizes' }, 1] }, { $arrayElemAt: ['$$sizes', 0] }, null],
      },
    },
  },
};

// Ключ дня в календаре нагрузки считает браузер по локальной зоне, поэтому
// $dateToString должен работать с тем же смещением, иначе задача с дедлайном
// в 23:00 уедет в соседний день.
export function timezoneOffsetString(date: Date) {
  const minutes = -date.getTimezoneOffset();
  const sign = minutes < 0 ? '-' : '+';
  const abs = Math.abs(minutes);
  return `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

// Свежесть строки определяется временем её записи: `task_mirror` обновляется
// сразу после правки в интерфейсе, а `tasks` — только на ближайшем проходе
// поллера. Раньше приоритет отдавался коллекции `tasks` без учёта времени:
// отсортированная по priority выборка брала её строку всегда, и свежая правка
// из зеркала терялась до следующего прохода поллера (до минуты).
//
// Пайплайн вынесен в отдельную функцию, чтобы правило сортировки можно было
// проверить в тестах без поднятой MongoDB.
export function taskMergeStages(memberId: string): Record<string, unknown>[] {
  return [
    { $match: { member_id: memberId } },
    {
      $set: {
        priority: 0,
        freshAt: { $max: [{ $ifNull: ['$synced_at', null] }, { $ifNull: ['$updated_at', null] }] },
      },
    },
    {
      $unionWith: {
        coll: 'tasks',
        pipeline: [
          { $match: { member_id: memberId } },
          { $set: { priority: 1, freshAt: '$updated_at' } },
        ],
      },
    },
    // Сначала свежесть, при равенстве — коллекция фонового синка.
    { $sort: { id: 1, freshAt: -1, priority: -1 } },
    // Коллекции хранят разный набор полей: у полного снимка задачи их 70+, у
    // фонового списка — 25, и там нет ни chatId, ни прав на действия (action),
    // ни счётчика комментариев. Раньше бралась целиком свежайшая строка, и
    // карточка теряла эти поля вместе с ними. Теперь берём обе: свежая
    // побеждает, а пробелы добираются из полного снимка.
    { $group: { _id: '$id', rows: { $push: '$data' } } },
    { $set: { data: mergeRows() } },
    { $unset: 'rows' },
    { $set: normalizedTaskFields },
    {
      $set: {
        ...normalizedSprintFields,
        ...normalizedReleaseFields,
        ...normalizedDiscoveryFields,
        ...normalizedWorkflowFields,
        deadlineDate: {
          $convert: { input: '$deadline', to: 'date', onError: null, onNull: null },
        },
        createdAt: {
          $convert: { input: '$createdDate', to: 'date', onError: null, onNull: null },
        },
        changedAt: {
          $convert: { input: '$changedDate', to: 'date', onError: null, onNull: null },
        },
      },
    },
  ];
}

// Две строки задачи в одно поле: первая (свежая) побеждает, но пустые
// значения в ней — это «поля нет», а не «значение пустое», поэтому пробелы
// добираются из второй строки.
function mergeRows(): Record<string, unknown> {
  // $rows.0 у массива документов читается как «поле 0 у каждого» — берём
  // элемент через $arrayElemAt.
  const withoutEmpties = (index: number) => ({
    $arrayToObject: {
      $filter: {
        input: { $objectToArray: { $ifNull: [{ $arrayElemAt: ['$rows', index] }, {}] } },
        as: 'kv',
        cond: { $and: [{ $ne: ['$$kv.v', ''] }, { $ne: ['$$kv.v', null] }] },
      },
    },
  });
  return {
    $mergeObjects: [withoutEmpties(1), withoutEmpties(0)],
  };
}

// Склейка двух коллекций дорогая: на 2800 задачах около 0,5 с, и платил её каждый запрос
// списка (медиана /api/tasks/all была 1 с). Поэтому готовая склейка лежит в своей коллекции
// и пересобирается, только когда меняются исходные: отпечаток это число записей и последние
// метки времени обеих коллекций, его подсчёт стоит миллисекунды. Все записи в task_mirror
// и tasks ставят updated_at или synced_at, на этом держится свежесть.
const MIRROR_SCHEMA_VERSION = 4;
const built = new Map<string, string>();
const pending = new Map<string, { version: string; done: Promise<void> }>();

export const mergedCollection = (memberId: string) => `task_merged_${memberId}`;
const indexedMerged = new Set<string>();

async function ensureMergedIndexes(db: Db, memberId: string) {
  const name = mergedCollection(memberId);
  if (indexedMerged.has(name)) return;
  const collection = db.collection(name);
  const specs: Array<Record<string, 1 | -1>> = [
    { taskId: 1 },
    { groupId: 1, stageId: 1 },
    { groupId: 1, isSprintTask: 1 },
    { groupId: 1, sprintId: 1 },
    { releaseId: 1 },
    { groupId: 1, releaseId: 1 },
    { isServiceTask: 1 },
    { discoveryStatus: 1 },
    { groupId: 1, discoveryStatus: 1 },
    { rndState: 1 },
    { rndSource: 1 },
    { isDeliveryTask: 1 },
    { isDraftTask: 1 },
    { isBlockedTask: 1 },
    { responsibleId: 1 },
    { deadlineDate: 1 },
    { changedAt: -1 },
    // Сортировка доски и грида по сроку/обновлению внутри проекта: без этих
    // индексов каждая колонка сортировала все совпавшие задачи в памяти.
    { groupId: 1, changedDate: -1 },
    { groupId: 1, deadlineDate: 1 },
    { groupId: 1, createdDate: -1 },
  ];
  for (const key of specs) {
    try {
      await collection.createIndex(key);
    } catch (error) {
      console.error(`[mongo] индекс ${name} ${JSON.stringify(key)} не создан`, error);
    }
  }
  indexedMerged.add(name);
}

async function sourceVersion(db: Db, memberId: string) {
  // Отпечаток через $group с $max сканировал коллекцию целиком (~40 мс на
  // проде) и платился каждым запросом списка. Максимум по индексу
  // {member_id, поле:-1} — это findOne с сортировкой на одну строку.
  const stamp = async (coll: string, fields: string[]) => {
    const col = db.collection(coll);
    const [n, ...latest] = await Promise.all([
      col.countDocuments({ member_id: memberId }),
      ...fields.map((field) =>
        col.findOne(
          { member_id: memberId },
          { sort: { [field]: -1 }, projection: { _id: 0, [field]: 1 } },
        ),
      ),
    ]);
    return {
      n,
      ...Object.fromEntries(fields.map((field, i) => [field, latest[i]?.[field] ?? null])),
    };
  };
  const [mirror, tasks] = await Promise.all([
    stamp('task_mirror', ['updated_at', 'synced_at']),
    stamp('tasks', ['updated_at']),
  ]);
  return JSON.stringify([MIRROR_SCHEMA_VERSION, mirror, tasks]);
}

// Колонки канбана просят задачи пачкой одновременно: каждая считала отпечаток сама, и девять
// одинаковых агрегаций по обеим коллекциям выстраивались в очередь. Одновременные запросы
// ждут один подсчёт; следующий запрос после него считает заново, так что свежесть та же.
const counting = new Map<string, Promise<string>>();
const versionCache = new Map<string, { version: string; expires: number }>();
const VERSION_TTL_MS = 250;

export function currentVersion(db: Db, memberId: string) {
  const cached = versionCache.get(memberId);
  if (cached && cached.expires > Date.now()) return Promise.resolve(cached.version);
  let job = counting.get(memberId);
  if (!job) {
    job = sourceVersion(db, memberId)
      .then((version) => {
        versionCache.set(memberId, { version, expires: Date.now() + VERSION_TTL_MS });
        return version;
      })
      .finally(() => counting.delete(memberId));
    counting.set(memberId, job);
  }
  return job;
}

// Прямые записи в зеркало происходят до ответа API. Без сброса короткого кэша
// версии следующий запрос может пересобрать доску по старому отпечатку и вернуть
// устаревшие задачи ещё 250 мс.
//
// urgent=true — своя правка через API (спринты, релизы): следующее чтение
// обязано видеть её сразу и ждёт пересборку. Обычная инвалидация приходит и от
// фонового синка (поллер, события портала): там свежесть в пределах полминуты
// уже есть у источника, а ожидание пересборки на 3.3k задач превращало каждое
// открытие доски в полсекунды. Такое чтение отдаёт предыдущую склейку и
// пересобирается в фоне.
const urgentRebuild = new Set<string>();

export function invalidateTaskMirrorVersion(memberId: string, urgent = false) {
  versionCache.delete(memberId);
  built.delete(memberId);
  if (urgent) urgentRebuild.add(memberId);
  const job = counting.get(memberId);
  if (job)
    void job.then(
      () => versionCache.delete(memberId),
      () => versionCache.delete(memberId),
    );
}

async function ensureMerged(db: Db, memberId: string) {
  // Сборки сериализованы: если версия сменилась во время $out, новая ждёт
  // завершения старой и только потом заменяет коллекцию. Иначе поздний старый
  // $out мог перезаписать более свежий результат.
  //
  // Фоновая пересборка (см. invalidateTaskMirrorVersion): пока версия разошлась
  // только из-за синка, чтение отдаёт предыдущую склейку. $out заменяет
  // коллекцию атомарно, читатели не видят полуфайла. Первый запуск в процессе
  // (built пуст) всегда ждёт: коллекция в Mongo могла остаться от старой схемы.
  while (true) {
    const version = await currentVersion(db, memberId);
    if (built.get(memberId) === version) {
      urgentRebuild.delete(memberId);
      return;
    }
    const current = pending.get(memberId);
    if (current) {
      if (!urgentRebuild.has(memberId)) return;
      await current.done;
      continue;
    }
    const done = db
      .collection('task_mirror')
      .aggregate(
        [
          ...taskMergeStages(memberId),
          { $set: { member_id: memberId } },
          { $out: mergedCollection(memberId) },
        ],
        { allowDiskUse: true },
      )
      .toArray()
      .then(async () => {
        await ensureMergedIndexes(db, memberId);
        built.set(memberId, version);
        urgentRebuild.delete(memberId);
      })
      .finally(() => {
        if (pending.get(memberId)?.done === done) pending.delete(memberId);
      });
    pending.set(memberId, { version, done });
    if (built.has(memberId) && !urgentRebuild.has(memberId)) {
      void done.catch((error) =>
        console.error(`[task-mirror] фоновая пересборка склейки ${memberId} не удалась`, error),
      );
      return;
    }
    await done;
  }
}

/**
 * Стадии для агрегации по task_mirror: $match по _id: null ничего не находит по индексу, и подмешивание готовой
 * склейки. Вызывающим ничего менять не надо: документы те же, что дал бы taskMergeStages.
 */
export async function taskMirrorStages(
  memberId: string,
  options: { includeService?: boolean } = {},
) {
  const db = await getDb();
  await ensureMerged(db, memberId);
  return {
    db,
    stages: [
      { $match: { _id: null } },
      { $unionWith: { coll: mergedCollection(memberId), pipeline: [] } },
      // Служебные задачи спринтов и релизов не задачи проекта: по умолчанию они
      // не попадают в списки, отчёты и нагрузку. Спринты явно просят includeService.
      ...(options.includeService ? [] : [{ $match: { isServiceTask: { $ne: true } } }]),
    ] as Record<string, unknown>[],
  };
}
