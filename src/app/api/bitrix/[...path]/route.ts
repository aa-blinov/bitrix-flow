import { NextRequest, NextResponse } from 'next/server';
import { refreshToken as refreshPortalToken } from '@/lib/oauth-client';
import { getDb } from '@/lib/mongo';
import { serverCache, invalidateByPrefix } from '@/lib/server-cache';
import { postBitrixJson } from '@/lib/bitrix-request';
import { bitrixErrorMessage, getPayload } from '@/lib/bitrix-payload';
import { getAuthorizedMemberId, getAuthorizedPerson } from '@/lib/authorized-member';
import { findPersonToken } from '@/lib/people';
import { sessionCookie } from '@/lib/session';
import { isMockEnabled, mockHandle } from '@/lib/mock-b24';
import { saveTaskMirror } from '@/lib/task-mirror';
import { invalidateTaskMirrorVersion } from '@/lib/task-mirror-query';
import { bitrixTaskTags, tagKey } from '@/lib/task-tags';
import { assertSafeTaskTagUpdate, assertSprintProjectChange, SprintError } from '@/lib/sprints';
import {
  assertDiscoveryTagsUnchanged,
  maybeTransitionDiscovery,
  DiscoveryError,
} from '@/lib/discovery';
import { withSprintLock, withTaskTagLock } from '@/lib/sprint-lock';
import { assertReleaseTagsUnchanged, ReleaseError } from '@/lib/releases';
import { assertRndFieldsUnchanged, RndError } from '@/lib/rnd';
import { assertTaskCanComplete, WorkflowError } from '@/lib/task-workflow';
import {
  discoveryStatusFromTags,
  hasDiscoveryStatusTag,
  withDiscoveryStatus,
} from '@/lib/discovery-shared';
import {
  assertNoServiceTaskCreate,
  assertServiceTaskNotDeleted,
  assertServiceTaskProjectChange,
  assertServiceTaskStatusNotChanged,
  assertServiceTaskTagUpdate,
  assertServiceTaskUpdateAllowed,
  isServiceTask,
  ServiceTaskError,
} from '@/lib/service-tasks';

// ponytail: чтение/запись MongoDB-кэша задач прямо из прокси-роута.
// Клиентский fetchTasksByProject (в src/lib/bitrix24.ts) тоже ходит в tasksCacheGet,
// но в браузере это пустая трата — пусть proxy отдаёт кэш из MongoDB напрямую.
// Кэш содержит полный список проекта; запросы с любым дополнительным filter нельзя
// обслуживать из него, иначе поиск и фильтры получают лишние задачи.
function hasTaskListFiltersBeyondGroup(params: Record<string, string>): boolean {
  const allowed = new Set([
    'filter[GROUP_ID]',
    'filter%5BGROUP_ID%5D',
    'filter[>=CHANGED_DATE]',
    'filter%5B%3E%3DCHANGED_DATE%5D',
  ]);
  return Object.keys(params).some(
    (key) => (key.startsWith('filter[') || key.startsWith('filter%5B')) && !allowed.has(key),
  );
}

async function mongoTasksCacheRead(
  memberId: string,
  method: string,
  params: Record<string, string>,
): Promise<any | null> {
  if (method !== 'tasks.task.list') return null;
  // Только полный список проекта: любые дополнительные фильтры должны уйти в Bitrix.
  if (hasTaskListFiltersBeyondGroup(params)) return null;

  const groupId = params['filter[GROUP_ID]'] || params['filter%5BGROUP_ID%5D'];
  if (!groupId) return null;

  const since = params['filter[>=CHANGED_DATE]'] || params['filter%5B%3E%3DCHANGED_DATE%5D'];
  const offset = Math.max(0, Number(params.start) || 0);

  try {
    const db = await getDb();
    // Кэш живёт ровно до следующего прохода поллера. Раньше проверки свежести
    // не было вовсе: если фоновая синхронизация отставала (а она умела молчать
    // часами), клиент бесконечно получал старый список и обойти это не мог.
    const freshest = await db
      .collection('tasks')
      .find({ member_id: memberId, groupId })
      .sort({ updated_at: -1 })
      .limit(1)
      .toArray();
    const updatedAt = freshest[0]?.updated_at ? new Date(freshest[0].updated_at).getTime() : 0;
    if (Date.now() - updatedAt > TASKS_CACHE_MAX_AGE_MS) return null;
    if (since) {
      const docs = await db.collection('tasks').find({ member_id: memberId, groupId }).toArray();
      if (docs.length === 0) return null;
      const sinceDate = new Date(since);
      const tasks = docs
        .map((d) => d.data)
        .filter((t: any) => {
          const changed = t.changedDate || t.CHANGED_DATE;
          return changed && new Date(changed) >= sinceDate;
        });
      return { tasks, next: undefined, total: tasks.length };
    }
    const docs = await db.collection('tasks').find({ member_id: memberId, groupId }).toArray();
    if (docs.length === 0) return null;
    const pageSize = 50;
    const tasks = docs.slice(offset, offset + pageSize).map((d) => d.data);
    return {
      tasks,
      next: offset + pageSize < docs.length ? offset + pageSize : undefined,
      total: docs.length,
    };
  } catch {
    return null;
  }
}

async function mongoTasksCacheWrite(
  memberId: string,
  method: string,
  params: Record<string, string>,
  data: any,
): Promise<void> {
  if (method !== 'tasks.task.list') return;
  // Кэшируем только полный список проекта, не результаты поиска или фильтров.
  if (hasTaskListFiltersBeyondGroup(params)) return;

  const groupId = params['filter[GROUP_ID]'] || params['filter%5BGROUP_ID%5D'];
  if (!groupId) return; // без проекта — неклассифицированные задачи, скип

  const tasks = data?.tasks || (Array.isArray(data) ? data : []);
  if (!Array.isArray(tasks) || tasks.length === 0) return;

  try {
    const db = await getDb();
    const ops = tasks.map((t: any) => {
      const id = String(t.id ?? t.ID);
      return {
        updateOne: {
          filter: { member_id: memberId, groupId, id },
          update: {
            $set: { member_id: memberId, groupId, id, data: t, updated_at: new Date() },
          },
          upsert: true,
        },
      };
    });
    await db.collection('tasks').bulkWrite(ops, { ordered: false });
  } catch (e) {
    console.error('[mongo-cache-write] failed', e);
  }
}

// ТОЛЬКО OAuth. Webhook полностью убран.
// + Server-side in-memory cache (30 сек на запрос, 5 мин на projects/users)

const CACHE_TTL = 30 * 1000; // 30 секунд для задач
const PROJECTS_TTL = 5 * 60 * 1000; // 5 минут для проектов/пользователей
const BITRIX24_TIMEOUT_MS = 12_000;
const TASK_DETAILS_TTL = 60 * 1000;
// Поллер обходит задачи раз в минуту, даём запас на длительность прохода.
const TASKS_CACHE_MAX_AGE_MS = 2 * 60 * 1000;

const MUTATION_METHODS = new Set([
  'tasks.task.add',
  'tasks.task.update',
  // Кнопки статуса в карточке: без них в списке «Начать», «Отложить»,
  // «Завершить» и т. д. отвечали METHOD_NOT_ALLOWED.
  'tasks.task.start',
  'tasks.task.pause',
  'tasks.task.defer',
  'tasks.task.complete',
  'tasks.task.renew',
  // «Ждёт контроля»: постановщик принимает задачу или возвращает на доработку.
  'tasks.task.approve',
  'tasks.task.disapprove',
  'tasks.task.delete',
  'sonet_group.create',
  'sonet_group.update',
  'sonet_group.user.add',
  'sonet_group.user.delete',
  'sonet_group.user.update',
  'sonet_group.setowner',
  'sonet_group.delete',
  'task.commentitem.add',
  'task.commentitem.update',
  'task.commentitem.delete',
  'tasks.task.chat.message.send',
  'task.elapseditem.add',
  'task.elapseditem.update',
  'task.elapseditem.delete',
  'task.stages.add',
  'task.stages.delete',
  'task.stages.update',
  'task.checklistitem.add',
  'task.checklistitem.update',
  'task.checklistitem.delete',
  'task.checklistitem.complete',
  'task.checklistitem.renew',
  'tasks.task.result.add',
  'tasks.task.result.update',
  'tasks.task.result.delete',
  'tasks.task.favorite.add',
  'tasks.task.favorite.remove',
  'tasks.task.startwatch',
  'tasks.task.stopwatch',
  'tasks.task.mute',
  'tasks.task.unmute',
  'tasks.task.delegate',
]);
const JSON_PAYLOAD_METHODS = new Set([
  'tasks.task.list',
  'tasks.task.add',
  'tasks.task.update',
  'tasks.task.chat.message.send',
  // Результаты: только запись, tasks.task.result.list использует
  // недокументированный DSL фильтра, ни один вариант поля/оператора не принят
  // порталом, поэтому историю результатов читаем только в самом Битриксе.
  'tasks.task.result.add',
  'tasks.task.result.update',
  'tasks.task.result.delete',
  // Эти методы портал принимает только с целыми числами в идентификаторах,
  // поэтому уходят JSON-телом, а не строкой из query-параметров.
  'task.elapseditem.update',
  'task.elapseditem.delete',
  'task.checklistitem.update',
]);
const REST_V3_METHODS = new Set([
  'tasks.task.chat.message.send',
  'tasks.task.result.add',
  'tasks.task.result.update',
  'tasks.task.result.delete',
]);

function getCacheTtl(method: string): number {
  if (method === 'task.stages.get') return PROJECTS_TTL;
  if (method === 'task.commentitem.getlist' || method === 'task.elapseditem.getlist')
    return TASK_DETAILS_TTL;
  return CACHE_TTL;
}

function getBitrixResult(method: string, data: any) {
  if (method === 'tasks.task.list' && data.result && typeof data.result === 'object') {
    return {
      ...data.result,
      next: data.next,
      total: data.total,
    };
  }

  return data.result;
}

// id задачи из параметров мутации: у разных методов он лежит по-разному.
function mutatedTaskId(params: Record<string, string>, result: any): string {
  const candidates = [
    params.taskId,
    params.TASKID,
    params.taskID,
    params.id,
    params.ID,
    result?.task?.id,
    result?.task?.ID,
  ];
  const found = candidates.find((value) => value !== undefined && value !== null && value !== '');
  return found ? String(found) : '';
}

async function refreshMirrorAfterMutation(
  memberId: string,
  method: string,
  params: Record<string, string>,
  result: any,
): Promise<void> {
  const taskId = mutatedTaskId(params, result);
  // Избранное и звук личные и в зеркале не живут: синк задачи только задержал бы ответ.
  if (
    !taskId ||
    method.startsWith('tasks.task.favorite.') ||
    method === 'tasks.task.mute' ||
    method === 'tasks.task.unmute'
  )
    return;
  const { syncTaskMirror, removeTask } = await import('@/lib/task-mirror');
  if (method === 'tasks.task.delete') {
    await removeTask(memberId, taskId);
    return;
  }
  await syncTaskMirror(memberId, taskId, 'ONTASKUPDATE');
}

// Прокси ходит в портал с токеном приложения, поэтому список методов закрыт:
// с украденной сессией иначе открывался бы весь REST (пользователи, CRM, диск,
// бизнес-процессы), а не те действия, которые умеет интерфейс.
const ALLOWED_METHODS = new Set([
  'tasks.task.list',
  'tasks.task.get',
  'tasks.task.add',
  'tasks.task.update',
  // Кнопки статуса в карточке: без них в списке «Начать», «Отложить»,
  // «Завершить» и т. д. отвечали METHOD_NOT_ALLOWED.
  'tasks.task.start',
  'tasks.task.pause',
  'tasks.task.defer',
  'tasks.task.complete',
  'tasks.task.renew',
  // «Ждёт контроля»: постановщик принимает задачу или возвращает на доработку.
  'tasks.task.approve',
  'tasks.task.disapprove',
  'tasks.task.delete',
  'tasks.task.chat.message.send',
  'task.stages.get',
  'task.stages.add',
  'task.stages.update',
  'task.checklistitem.getlist',
  'task.checklistitem.add',
  'task.checklistitem.update',
  'task.checklistitem.complete',
  'task.checklistitem.renew',
  'task.checklistitem.delete',
  'task.elapseditem.getlist',
  'task.elapseditem.add',
  'task.elapseditem.update',
  'task.elapseditem.delete',
  // Комментарии, оставленные до появления чата задачи, лежат только здесь:
  // в чате их нет, и без этого метода карточка теряла бы всю переписку.
  'task.commentitem.getlist',
  // Имя и размер вложения задачи: без этого метода карточка показывала
  // пустой список файлов, даже когда они прикреплены.
  'disk.attachedObject.get',
  'tasks.task.result.add',
  'tasks.task.result.update',
  'tasks.task.result.delete',
  'sonet_group.get',
  'sonet_group.create',
  'sonet_group.update',
  'sonet_group.user.get',
  'sonet_group.user.add',
  'sonet_group.user.delete',
  // Роли, владелец и удаление: окна «Участники» и «Настройки» проекта.
  'sonet_group.user.update',
  'sonet_group.setowner',
  'sonet_group.delete',
  'user.get',
  'user.current',
  'im.dialog.messages.get',
  // История, связи, избранное и счётчики: карточка и меню показывают то же, что портал.
  // tasks.task.dependence.* на портале нет, связь «Связанные задачи» пишется полем
  // DEPENDS_ON через tasks.task.update, а читается только этим старым методом.
  'tasks.task.history.list',
  'task.item.getdependson',
  'tasks.task.favorite.add',
  'tasks.task.favorite.remove',
  'tasks.task.counters.get',
  // Наблюдать, без звука, делегировать: меню «…» карточки, как в портале.
  'tasks.task.startwatch',
  'tasks.task.stopwatch',
  'tasks.task.mute',
  'tasks.task.unmute',
  'tasks.task.delegate',
]);

async function handleRequest(req: NextRequest, method: string) {
  if (!ALLOWED_METHODS.has(method)) {
    return NextResponse.json({ error: 'METHOD_NOT_ALLOWED', method }, { status: 403 });
  }
  if (isMockEnabled()) {
    const params: Record<string, string> = {};
    req.nextUrl.searchParams.forEach((value, key) => {
      params[key] = value;
    });
    try {
      const body = await req.text();
      if (body) {
        const bodyParams = new URLSearchParams(body);
        bodyParams.forEach((value, key) => {
          params[key] = value;
        });
      }
    } catch {}

    const result = mockHandle(method, params);
    if (result === null) {
      // В mock-стенде задачи из тестовой базы (сидовые 101–108) живут в зеркале,
      // а базовый набор мока их не знает: отдаём из зеркала, чтобы прямой
      // ?task=<id> и карточка найденной сидовой задачи открывались как в портале.
      if (method === 'tasks.task.get') {
        const taskId = String(params.taskId || params['filter[ID]'] || '');
        const memberId =
          (await getAuthorizedMemberId(req.cookies.get(sessionCookie.name)?.value)) ||
          req.headers.get('x-member-id') ||
          'test-member';
        try {
          const db = await getDb();
          const doc = await db
            .collection('task_mirror')
            .findOne({ member_id: memberId, id: taskId });
          if (doc?.data) return NextResponse.json({ result: doc.data });
        } catch {}
      }
      return NextResponse.json({ error: 'NOT_MOCKED', method }, { status: 501 });
    }

    if (
      [
        'tasks.task.add',
        'tasks.task.update',
        'tasks.task.start',
        'tasks.task.complete',
        'tasks.task.pause',
        'tasks.task.defer',
        'tasks.task.renew',
        'tasks.task.approve',
        'tasks.task.disapprove',
      ].includes(method)
    ) {
      const mockResult = result as { task?: { id?: string | number }; id?: string | number };
      const taskId = String(
        (method === 'tasks.task.add' ? (mockResult.task?.id ?? mockResult.id) : params.taskId) ||
          '',
      );
      const memberId =
        (await getAuthorizedMemberId(req.cookies.get(sessionCookie.name)?.value)) ||
        req.headers.get('x-member-id') ||
        'test-member';
      if (taskId) {
        const full = mockHandle('tasks.task.get', { taskId }) as any;
        const task = full?.task ?? full;
        if (task) await saveTaskMirror(memberId, task);
        invalidateTaskMirrorVersion(memberId);
      }
    }

    // Маппинг для совместимости с UI: bitrix-style ответа в result.
    if (method === 'task.stages.get') {
      const stages = Array.isArray(result) ? result : Object.values(result || {});
      const mapped = stages.map((s: any) => ({
        id: s.ID,
        name: s.TITLE,
        color: s.COLOR,
        sort: parseInt(s.SORT) || 100,
        systemType: s.SYSTEM_TYPE || '',
        entityId: s.ENTITY_ID,
      }));
      return NextResponse.json({ result: mapped });
    }

    if (method === 'tasks.task.list') {
      const taskResult = result as { tasks?: any[]; next?: number; total?: number };
      const tasksList = taskResult.tasks || (Array.isArray(result) ? result : []);
      const mapped = tasksList.map((t: any) => ({
        id: t.id,
        title: t.title,
        description: t.description || '',
        status: t.status,
        subStatus: t.subStatus,
        priority: t.priority,
        createdDate: t.createdDate,
        changedDate: t.changedDate,
        deadline: t.deadline || undefined,
        timeEstimate: parseInt(t.timeEstimate) || 0,
        timeSpentInLogs: parseInt(t.timeSpentInLogs) || 0,
        groupId: t.groupId || t.group_id || '0',
        groupName: t.groupName || t.group_name || 'No Project',
        responsibleId: t.responsibleId || t.responsible_id || '',
        responsibleName: t.responsibleName || t.responsible_name || 'Unassigned',
        responsibleIcon: t.responsibleIcon,
        creatorId: t.creatorId || t.creator_id || '',
        creatorName: t.creatorName || t.creator_name || '',
        commentsCount: parseInt(t.commentsCount) || 0,
        parentId: t.parentId || undefined,
        stageId: t.stageId || '0',
        tags: t.tags || [],
      }));
      return NextResponse.json({
        result: {
          tasks: mapped,
          next: taskResult.next,
          total: taskResult.total,
        },
      });
    }

    if (method === 'im.dialog.messages.get') {
      const r = result as { messages: any[] };
      return NextResponse.json({ result: r });
    }

    if (method === 'task.elapseditem.getlist') {
      return NextResponse.json({ result });
    }

    return NextResponse.json({ result });
  }

  // Правки и чтения идут токеном вошедшего человека: в Битриксе они должны быть от него,
  // а не от владельца токена портала.
  const person = await getAuthorizedPerson(req.cookies.get(sessionCookie.name)?.value);
  const memberId = person?.memberId;

  if (!person || !memberId) {
    return NextResponse.json(
      {
        error: 'AUTHORIZATION_REQUIRED',
        message: 'Нужна авторизация через /install или /api/oauth',
      },
      { status: 401 },
    );
  }

  // Собираем параметры
  const params: Record<string, string> = {};
  req.nextUrl.searchParams.forEach((value, key) => {
    params[key] = value;
  });

  try {
    const body = await req.text();
    if (body) {
      const bodyParams = new URLSearchParams(body);
      bodyParams.forEach((value, key) => {
        params[key] = value;
      });
    }
  } catch {}

  // Получаем токен
  let token;
  try {
    const db = await getDb();
    token = await findPersonToken(memberId, person.userId);
  } catch (err: any) {
    return NextResponse.json({ error: 'MONGO_ERROR', message: err.message }, { status: 500 });
  }

  if (!token?.access_token) {
    return NextResponse.json(
      {
        error: 'NO_TOKEN',
        message: 'Нет OAuth токена. Переустановите приложение',
      },
      { status: 401 },
    );
  }

  // Read-запросы к Bitrix24 кэшируются и дедуплицируются. Записи всегда идут
  // напрямую и очищают кэш текущего портала.
  let result: any;
  let mutationRan = false;
  try {
    if (
      [
        'tasks.task.start',
        'tasks.task.complete',
        'tasks.task.defer',
        'tasks.task.renew',
        'tasks.task.pause',
        'tasks.task.approve',
        'tasks.task.disapprove',
      ].includes(method) &&
      params.taskId
    ) {
      try {
        await assertServiceTaskStatusNotChanged(
          (nextMethod, nextParams) =>
            callBitrix24(token, nextMethod, nextParams as Record<string, string>),
          params.taskId,
        );
      } catch (error) {
        if (error instanceof SprintError || error instanceof ServiceTaskError)
          return NextResponse.json(
            { error: error.portalCode, message: error.message, ...(error.details || {}) },
            { status: error.status },
          );
        throw error;
      }
    }
    if (method === 'tasks.task.delete' && params.taskId) {
      try {
        await assertServiceTaskNotDeleted(
          (nextMethod, nextParams) =>
            callBitrix24(token, nextMethod, nextParams as Record<string, string>),
          params.taskId,
        );
      } catch (error) {
        if (error instanceof SprintError || error instanceof ServiceTaskError)
          return NextResponse.json(
            { error: error.portalCode, message: error.message, ...(error.details || {}) },
            { status: error.status },
          );
        throw error;
      }
    }
    if (method === 'tasks.task.add' && params.fields) {
      const fields = JSON.parse(params.fields || '{}');
      const skipDiscovery = params.skipDiscovery === '1';
      delete params.skipDiscovery;
      try {
        let tags = bitrixTaskTags(fields.TAGS);
        assertNoServiceTaskCreate(tags, person.user.role === 'admin');
        if (tags.some((tag) => /^(sprint|release):/.test(tagKey(tag))))
          return NextResponse.json(
            {
              error: 'MEMBERSHIP_TAG_CREATE_FORBIDDEN',
              message: 'Принадлежность к спринту или релизу задаётся в соответствующем разделе',
            },
            { status: 409 },
          );
        if (!skipDiscovery && !isServiceTask(tags) && !hasDiscoveryStatusTag(tags))
          tags = withDiscoveryStatus(tags, 'initiative');
        fields.TAGS = tags;
        params.fields = JSON.stringify(fields);
      } catch (error) {
        if (error instanceof ServiceTaskError)
          return NextResponse.json(
            { error: error.portalCode, message: error.message },
            { status: error.status },
          );
        throw error;
      }
    }
    if (method === 'tasks.task.update' && params.taskId && params.fields) {
      const fields = JSON.parse(params.fields || '{}');
      const runUpdate = async () => {
        if (person.user.role !== 'admin')
          await assertServiceTaskUpdateAllowed(
            (nextMethod, nextParams) =>
              callBitrix24(token, nextMethod, nextParams as Record<string, string>),
            params.taskId,
            false,
          );
        const changesStatus =
          fields.STATUS !== undefined ||
          fields.status !== undefined ||
          fields.SUB_STATUS !== undefined ||
          fields.subStatus !== undefined;
        await assertRndFieldsUnchanged(
          (nextMethod, nextParams) =>
            callBitrix24(token, nextMethod, nextParams as Record<string, string>),
          params.taskId,
          {
            status: changesStatus,
            estimate: fields.TIME_ESTIMATE !== undefined,
            description: fields.DESCRIPTION !== undefined,
          },
        );
        if (changesStatus)
          await assertServiceTaskStatusNotChanged(
            (nextMethod, nextParams) =>
              callBitrix24(token, nextMethod, nextParams as Record<string, string>),
            params.taskId,
          );
        if (String(fields.STATUS ?? fields.status ?? '') === '5')
          await assertTaskCanComplete(
            (nextMethod, nextParams) =>
              callBitrix24(token, nextMethod, nextParams as Record<string, string>),
            params.taskId,
          );
        if (fields.GROUP_ID !== undefined) {
          await assertServiceTaskProjectChange(
            (nextMethod, nextParams) =>
              callBitrix24(token, nextMethod, nextParams as Record<string, string>),
            params.taskId,
            String(fields.GROUP_ID || '0'),
          );
          await assertSprintProjectChange(
            (nextMethod, nextParams) =>
              callBitrix24(token, nextMethod, nextParams as Record<string, string>),
            params.taskId,
            String(fields.GROUP_ID || '0'),
          );
        }
        if (Array.isArray(fields.TAGS)) {
          const nextTags = fields.TAGS.map(String);
          await assertServiceTaskTagUpdate(
            (nextMethod, nextParams) =>
              callBitrix24(token, nextMethod, nextParams as Record<string, string>),
            params.taskId,
            nextTags,
          );
          await assertSafeTaskTagUpdate(
            (nextMethod, nextParams) =>
              callBitrix24(token, nextMethod, nextParams as Record<string, string>),
            params.taskId,
            nextTags,
          );
          await assertDiscoveryTagsUnchanged(
            (nextMethod, nextParams) =>
              callBitrix24(token, nextMethod, nextParams as Record<string, string>),
            params.taskId,
            nextTags,
          );
          await assertReleaseTagsUnchanged(
            (nextMethod, nextParams) =>
              callBitrix24(token, nextMethod, nextParams as Record<string, string>),
            params.taskId,
            nextTags,
          );
        }
        return callBitrix24(token, method, params);
      };
      try {
        const changesStatus =
          fields.STATUS !== undefined ||
          fields.status !== undefined ||
          fields.SUB_STATUS !== undefined ||
          fields.subStatus !== undefined;
        result = changesStatus
          ? await withSprintLock(memberId, 'release:global', () =>
              withTaskTagLock(memberId, params.taskId, runUpdate),
            )
          : await withTaskTagLock(memberId, params.taskId, runUpdate);
        mutationRan = true;
      } catch (error) {
        if (
          error instanceof SprintError ||
          error instanceof DiscoveryError ||
          error instanceof ServiceTaskError ||
          error instanceof ReleaseError ||
          error instanceof RndError ||
          error instanceof WorkflowError
        )
          return NextResponse.json(
            { error: error.portalCode, message: error.message, ...(error.details || {}) },
            { status: error.status },
          );
        throw error;
      }
    }
    if (MUTATION_METHODS.has(method)) {
      if (!mutationRan) {
        const statusMutation = [
          'tasks.task.start',
          'tasks.task.complete',
          'tasks.task.defer',
          'tasks.task.renew',
          'tasks.task.pause',
          'tasks.task.approve',
          'tasks.task.disapprove',
        ].includes(method);
        if (statusMutation && params.taskId) {
          const mutate = async () => {
            await assertServiceTaskStatusNotChanged(
              (nextMethod, nextParams) =>
                callBitrix24(token, nextMethod, nextParams as Record<string, string>),
              params.taskId,
            );
            if (method === 'tasks.task.complete' || method === 'tasks.task.approve')
              await assertTaskCanComplete(
                (nextMethod, nextParams) =>
                  callBitrix24(token, nextMethod, nextParams as Record<string, string>),
                params.taskId,
              );
            await assertRndFieldsUnchanged(
              (nextMethod, nextParams) =>
                callBitrix24(token, nextMethod, nextParams as Record<string, string>),
              params.taskId,
              { status: true },
            );
            return callBitrix24(token, method, params);
          };
          result = await withSprintLock(memberId, 'release:global', () =>
            withTaskTagLock(memberId, params.taskId, mutate),
          );
        } else result = await callBitrix24(token, method, params);
      }
      invalidateByPrefix(`${memberId}:`);
      // Зеркало узнавало о правке только от вебхука или следующего прохода
      // поллера, поэтому сразу после сохранения перезагруженная страница
      // показывала старое значение. Обновляем задачу точечно.
      //
      // Ждём обновления зеркала: клиент сразу после ответа перезапрашивает
      // список, и без этого новая задача ещё не попадала в выдачу — доска
      // показывала её только после ручного перезахода страницы.
      try {
        await refreshMirrorAfterMutation(memberId, method, params, result);
      } catch (error) {
        // Зеркало — кэш, а не источник истины: его не удалось обновить, но и
        // сама правка в Битриксе уже прошла.
        console.error('[mirror-refresh] failed', error);
      }
      if (method === 'tasks.task.update' || method === 'tasks.task.add') {
        const fields = params.fields ? JSON.parse(params.fields || '{}') : {};
        const candidate =
          method === 'tasks.task.add'
            ? discoveryStatusFromTags(bitrixTaskTags(fields.TAGS)) === 'ready'
            : fields.DESCRIPTION !== undefined ||
              fields.GROUP_ID !== undefined ||
              (Array.isArray(fields.TAGS) &&
                discoveryStatusFromTags(fields.TAGS.map(String)) === 'ready');
        const taskId = mutatedTaskId(params, result);
        if (candidate && taskId) {
          try {
            await maybeTransitionDiscovery(memberId, taskId, (nextMethod, nextParams) =>
              callBitrix24(token, nextMethod, nextParams as Record<string, string>),
            );
          } catch (error) {
            // Основная правка уже сохранена. Переход повторит вебхук или фоновый синк.
            console.error('[discovery] transition failed', error);
          }
        }
      }
    } else {
      // ponytail: на холодном старте serverCache пуст, и каждый запрос летит
      // в Битрикс напрямую (10+ проектов × 200-800мс = секунды на первый рендер).
      // Сначала проверяем MongoDB-кэш (он переживает рестарт) — если данные есть,
      // Битрикс вообще не трогаем. Это и есть причина медленного первого апдейта.
      const cached = await mongoTasksCacheRead(memberId, method, params);
      if (cached) {
        result = cached;
      } else {
        // У каждого свой ответ: user.current и права на задачи зависят от человека.
        const cacheKey = `${memberId}:${person.userId}:${method}:${JSON.stringify(params)}`;
        result = await serverCache(
          cacheKey,
          async () => {
            const data = await callBitrix24(token, method, params);
            // Фоновая запись в MongoDB — чтобы следующий запрос попал в кэш
            void mongoTasksCacheWrite(memberId, method, params, data).catch(() => {});
            return data;
          },
          getCacheTtl(method),
        );
      }
    }
  } catch (error) {
    if (error instanceof RndError || error instanceof WorkflowError)
      return NextResponse.json(
        { error: error.portalCode, message: error.message, ...(error.details || {}) },
        { status: error.status },
      );
    const message = error instanceof Error ? error.message : 'Bitrix24 request failed';
    const timedOut = message === 'BITRIX24_TIMEOUT';
    return NextResponse.json(
      {
        error: timedOut ? 'BITRIX24_TIMEOUT' : 'BITRIX24_REQUEST_FAILED',
        message: timedOut ? 'Bitrix24 did not respond in time. Please try again.' : message,
      },
      { status: timedOut ? 504 : 502 },
    );
  }

  // Маппим ответы для совместимости с UI (lowercase keys)
  if (method === 'task.stages.get') {
    const stages = Array.isArray(result) ? result : Object.values(result || {});
    const mapped = stages.map((s: any) => ({
      id: s.ID,
      name: s.TITLE,
      color: s.COLOR,
      sort: parseInt(s.SORT) || 100,
      systemType: s.SYSTEM_TYPE || '',
      entityId: s.ENTITY_ID,
    }));
    return NextResponse.json({ result: mapped });
  }

  if (method === 'tasks.task.list') {
    const taskResult = result as { tasks?: any[]; next?: number; total?: number };
    const tasksList = taskResult.tasks || (Array.isArray(result) ? result : []);
    const mapped = tasksList.map((t: any) => ({
      id: t.id,
      title: t.title,
      description: t.description || '',
      status: t.status,
      subStatus: t.subStatus,
      priority: t.priority,
      createdDate: t.createdDate,
      changedDate: t.changedDate,
      deadline: t.deadline || undefined,
      timeEstimate: parseInt(t.timeEstimate) || 0,
      timeSpentInLogs: parseInt(t.timeSpentInLogs) || 0,
      groupId: t.group?.id || t.groupId || t.group_id || '0',
      groupName: t.group?.name || t.groupName || t.group_name || 'No Project',
      responsibleId: t.responsible?.id || t.responsibleId || t.responsible_id || '',
      responsibleName:
        t.responsible?.name || t.responsibleName || t.responsible_name || 'Unassigned',
      responsibleIcon: t.responsible?.icon || t.responsibleIcon,
      creatorId: t.creator?.id || t.creatorId || t.creator_id || '',
      creatorName: t.creator?.name || t.creatorName || t.creator_name || '',
      commentsCount: parseInt(t.commentsCount) || 0,
      parentId: t.parentId || undefined,
      stageId: t.stageId || '0',
      // Раньше список пересобирался без этих полей: у задач доски не было
      // штатных тегов, соисполнителей и наблюдателей, и карточка их не видела.
      tags: t.tags || t.TAGS || undefined,
      accomplices: t.accomplices || t.ACCOMPLICES || undefined,
      auditors: t.auditors || t.AUDITORS || undefined,
    }));
    return NextResponse.json({
      result: {
        tasks: mapped,
        next: taskResult.next,
        total: taskResult.total,
      },
    });
  }

  return NextResponse.json({ result });
}

async function callBitrix24(
  token: any,
  method: string,
  params: Record<string, string>,
): Promise<any> {
  const getUrl = (accessToken: string) => {
    const domain = token.domain || 'eora.bitrix24.ru';
    const apiPath = REST_V3_METHODS.has(method) ? 'rest/api' : 'rest';
    return `https://${domain}/${apiPath}/${method}?auth=${accessToken}`;
  };
  const url = getUrl(token.access_token);
  const isMutation = MUTATION_METHODS.has(method);

  let lastError: any;
  for (let attempt = 0; attempt < (isMutation ? 1 : 3); attempt++) {
    try {
      const data = await postBitrixJson(
        url,
        getPayload(method, params),
        JSON_PAYLOAD_METHODS.has(method),
        !isMutation,
      );

      if (data.error === 'expired_token' || data.error === 'invalid_token') {
        const refreshed = await refreshToken(token);
        if (refreshed) {
          const retryUrl = getUrl(refreshed);
          const retryData = await postBitrixJson(
            retryUrl,
            getPayload(method, params),
            JSON_PAYLOAD_METHODS.has(method),
            !isMutation,
          );
          if (!retryData.error) return getBitrixResult(method, retryData);
        }
        throw new Error('Token expired and refresh failed');
      }

      if (data.error) {
        throw new Error(bitrixErrorMessage(data));
      }

      return getBitrixResult(method, data);
    } catch (err: any) {
      if (err instanceof Error && err.name === 'TimeoutError') {
        throw new Error('BITRIX24_TIMEOUT');
      }
      lastError = err;
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, (attempt + 1) * 500));
        continue;
      }
    }
  }
  throw lastError;
}

// Обновление токена общее с остальным приложением: своя копия тратила тот же refresh_token
// параллельно с фоном и роняла запросы.
async function refreshToken(token: any): Promise<string | null> {
  try {
    const fresh = await refreshPortalToken(
      String(token.member_id),
      token.access_token,
      token.user_id ? String(token.user_id) : undefined,
    );
    invalidateByPrefix(token.member_id);
    return fresh;
  } catch {
    return null;
  }
}

// Читающие методы. Всё остальное меняет данные и доступно только POST: при
// SameSite=Lax кука уходит с чужого сайта при обычном переходе по ссылке, и
// GET-мутация вроде tasks.task.delete сработала бы как CSRF.
const READ_ONLY_METHODS = new Set([
  'tasks.task.list',
  'tasks.task.get',
  'task.stages.get',
  'task.checklistitem.getlist',
  'task.elapseditem.getlist',
  'sonet_group.get',
  'sonet_group.user.get',
  'user.get',
  'user.current',
  'im.dialog.messages.get',
  'tasks.task.history.list',
  'task.item.getdependson',
  'tasks.task.counters.get',
]);

export async function GET(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const method = path.join('.');
  if (!READ_ONLY_METHODS.has(method)) {
    return NextResponse.json({ error: 'METHOD_REQUIRES_POST', method }, { status: 405 });
  }
  return handleRequest(req, method);
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  return handleRequest(req, path.join('.'));
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
