import { after, NextRequest, NextResponse } from 'next/server';
import { eventFields } from '@/lib/bitrix-event';
import { saveDeadlineChanges } from '@/lib/deadline-changes';
import { getDb } from '@/lib/mongo';
import { invalidateByPrefix } from '@/lib/server-cache';
import { bx24OAuth } from '@/lib/oauth-client';
import { checkSprintOverload } from '@/lib/sprint-overload';
import {
  isNoisySprintComment,
  mentionedUserIds,
  notificationGroupKey,
  taskParticipantIds,
} from '@/lib/notifications';
import { enqueueTaskMirrorSync, processTaskMirrorJobs } from '@/lib/task-mirror';
import { timingSafeEqual } from 'node:crypto';

// Bitrix may follow the install callback with a browser-side GET after the
// OAuth code is exchanged, expecting a JSON-ish response. Mirror it so the
// browser doesn't surface a "405 Method Not Allowed" while still treating
// this URL as the webhook handler for subsequent POSTs.
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  if (code) {
    // Если Bitrix ошибочно отправил OAuth-callback на webhook-handler (часто
    // бывает, когда в кабинете приложения перепутан «Путь для первоначальной
    // установки» и «Путь вашего обработчика»), перенаправляем код на основной
    // /api/oauth, чтобы обмен токеном прошёл там.
    const target = new URL('/api/oauth', process.env.BITRIX24_APP_URL);
    target.searchParams.set('code', code);
    for (const key of ['state', 'domain', 'member_id', 'scope', 'server_domain']) {
      const value = url.searchParams.get(key);
      if (value) target.searchParams.set(key, value);
    }
    return NextResponse.redirect(target);
  }
  return NextResponse.json({ status: 'ok', method: 'GET' });
}

function setNested(target: Record<string, any>, key: string, value: string) {
  const parts = key.match(/[^\[\]]+/g) || [key];
  let cursor = target;
  parts.forEach((part, index) => {
    if (index === parts.length - 1) cursor[part] = value;
    else cursor = cursor[part] ||= {};
  });
}

async function payload(req: NextRequest) {
  if ((req.headers.get('content-type') || '').includes('application/json')) return req.json();
  const data: Record<string, any> = {};
  const form = await req.formData();
  form.forEach((value, key) => setNested(data, key, String(value)));
  return data;
}

function eventDetails(event: string, raw: any) {
  const data = eventFields(raw);
  const taskId = String(
    data.TASK_ID || data.taskId || data.ID || data.id || raw?.TASK_ID || raw?.taskId || '',
  );
  const messageId = String(
    data.MESSAGE_ID || data.messageId || raw?.MESSAGE_ID || raw?.messageId || '',
  );
  const title = data.TITLE || data.title || `#${taskId}`;
  const projectId = String(data.GROUP_ID || data.groupId || raw?.GROUP_ID || raw?.groupId || '');
  const base = projectId ? { projectId } : {};
  if (event === 'ONTASKADD')
    return { type: 'task_added', taskId, title: 'Новая задача', message: title, ...base };
  if (event === 'ONTASKDELETE')
    return { type: 'task_deleted', taskId, title: 'Задача удалена', message: title, ...base };
  if (event === 'ONTASKCOMMENTADD')
    return {
      type: 'comment_added',
      taskId,
      messageId,
      title: 'Новый комментарий',
      message: raw?.POST_MESSAGE || raw?.MESSAGE || `в задаче ${title}`,
      ...base,
    };
  return {
    type: 'task_updated',
    taskId,
    messageId,
    title: 'Изменение задачи',
    message: title,
    ...base,
  };
}

type EventDetails = ReturnType<typeof eventDetails> & { userIds?: string[] };

async function enrichComment(memberId: string, details: EventDetails) {
  if (details.type !== 'comment_added' || !details.taskId) return details;
  // The event can arrive just before the chat message becomes visible in REST.
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      // In the new Bitrix task card comments are chat messages, while the legacy
      // task.commentitem.getlist method returns an empty array.
      const taskResult = await bx24OAuth(memberId, 'tasks.task.get', { taskId: details.taskId });
      const task = taskResult?.task || taskResult;
      const chatId = task?.chatId || task?.CHAT_ID;
      if (!chatId) return details;
      const dialog = await bx24OAuth(memberId, 'im.dialog.messages.get', {
        DIALOG_ID: `chat${chatId}`,
        LIMIT: 10,
      });
      const messages = dialog?.messages || [];
      const message =
        messages.find((item: any) => String(item.id || item.ID) === (details as any).messageId) ||
        messages[0];
      if (message?.text) {
        return {
          ...details,
          title: task?.title ? `Комментарий к задаче «${task.title}»` : details.title,
          message: message.text,
        };
      }
    } catch {
      // A history record must still be created if an auxiliary REST call fails.
    }
    if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 750));
  }
  return details;
}

async function enrichTaskTitle(memberId: string, details: EventDetails): Promise<EventDetails> {
  if (!details.taskId || details.type === 'task_deleted') return details;
  try {
    const taskResult = await bx24OAuth(memberId, 'tasks.task.get', { taskId: details.taskId });
    const task = taskResult?.task || taskResult;
    const userIds = taskParticipantIds(task);
    const withUsers = userIds.length ? { ...details, userIds } : details;
    const taskTitle = task?.title || task?.TITLE;
    if (!taskTitle) return withUsers;
    const projectId = String(task?.group?.id || task?.groupId || task?.group_id || '');
    return details.type === 'comment_added'
      ? { ...withUsers, title: `Комментарий к задаче «${taskTitle}»`, projectId }
      : { ...withUsers, message: taskTitle, projectId };
  } catch {
    return details;
  }
}

async function recordEvent(
  db: Awaited<ReturnType<typeof getDb>>,
  memberId: string,
  event: string,
  raw: EventDetails,
  now: Date,
) {
  const enriched = await enrichTaskTitle(memberId, await enrichComment(memberId, raw));
  if (enriched.type === 'comment_added' && isNoisySprintComment(enriched.message)) return;
  // Портал не ответил: участников берём из зеркала, иначе уведомление не дойдёт никому.
  let participants = enriched.userIds;
  if (!participants && enriched.taskId) {
    const known = await db
      .collection('task_mirror')
      .findOne({ member_id: memberId, id: enriched.taskId }, { projection: { data: 1 } });
    participants = taskParticipantIds(known?.data);
  }
  const mentioned = enriched.type === 'comment_added' ? mentionedUserIds(enriched.message) : [];
  const details = {
    ...enriched,
    userIds: [...new Set([...(participants || []), ...mentioned])],
  };
  if (details.type === 'task_updated' && details.taskId) {
    const groupKey = notificationGroupKey(details.taskId, now.getTime());
    const notice = await db.collection('notifications').findOneAndUpdate(
      { member_id: memberId, groupKey },
      {
        $set: { ...details, created_at: now, raw_event: event },
        $inc: { count: 1 },
      },
      { upsert: true, returnDocument: 'after' },
    );
    const count = Number(notice?.count || 1);
    const noticeId = notice?._id;
    await db.collection('events_stream').insertOne({
      member_id: memberId,
      event: {
        ...details,
        id: String(noticeId),
        groupKey,
        count,
        createdAt: now.toISOString(),
      },
      created_at: now,
    });
    invalidateByPrefix(`${memberId}:`);
    return;
  }
  const messageId = 'messageId' in details ? details.messageId : '';
  if (messageId) {
    const existing = await db
      .collection('notifications')
      .findOne({ member_id: memberId, messageId });
    if (existing) {
      // Дублирующийся комментарий: не плодим карточки, только обновляем детали.
      await db
        .collection('notifications')
        .updateOne(
          { _id: existing._id },
          { $set: { ...details, created_at: now, raw_event: event } },
        );
      invalidateByPrefix(`${memberId}:`);
      return;
    }
  }
  await db
    .collection('notifications')
    .insertOne({ member_id: memberId, ...details, created_at: now, raw_event: event });
  if (details.type === 'comment_added')
    await saveDeadlineChanges(db, [{ member_id: memberId, ...details, created_at: now }]);
  await db.collection('events_stream').insertOne({
    member_id: memberId,
    event: { ...details, createdAt: now.toISOString() },
    created_at: now,
  });
  invalidateByPrefix(`${memberId}:`);
}

const INSTALL_TRUST_WINDOW_MS = 60 * 60 * 1000;

/** Окно, в котором портал ещё вправе назвать свой application_token. */
function withinInstallWindow(record: Record<string, unknown> | null) {
  const stamp = record?.installed_at || record?.updated_at;
  const installedAt = stamp instanceof Date ? stamp.getTime() : Date.parse(String(stamp || ''));
  if (!Number.isFinite(installedAt)) return false;
  return Date.now() - installedAt < INSTALL_TRUST_WINDOW_MS;
}

// Public Bitrix24 handler: persists a history record then forwards it to SSE.
export async function POST(req: NextRequest) {
  try {
    const body = await payload(req);
    const event = String(body.event || '').toUpperCase();
    const memberId = body.auth?.member_id || body.member_id;
    if (!memberId || !event) return NextResponse.json({ error: 'INVALID_EVENT' }, { status: 400 });

    // Bitrix documents application_token as the way to authenticate event
    // handlers. Do not accept an event solely because it supplies a member id.
    const db = await getDb();
    const tokens = await db
      .collection('user_tokens')
      .findOne(
        { member_id: String(memberId) },
        { projection: { application_token: 1, installed_at: 1, updated_at: 1 } },
      );
    const receivedToken = String(body.auth?.application_token || '');
    const expectedToken =
      typeof tokens?.application_token === 'string' ? tokens.application_token : '';
    if (expectedToken && receivedToken && expectedToken.length === receivedToken.length) {
      const validToken = timingSafeEqual(Buffer.from(expectedToken), Buffer.from(receivedToken));
      if (!validToken) return NextResponse.json({ error: 'INVALID_EVENT_AUTH' }, { status: 403 });
    } else if (!expectedToken && receivedToken && withinInstallWindow(tokens)) {
      // Установки, сделанные до появления этой проверки, токен не сохраняли.
      // Подхватываем его с первого события, но только в течение часа после
      // установки: иначе любой, кто знает member_id, записал бы свой токен и
      // получил право слать события от имени портала.
      await db
        .collection('user_tokens')
        .updateOne(
          { member_id: String(memberId) },
          { $set: { application_token: receivedToken, updated_at: new Date() } },
        );
    } else {
      return NextResponse.json({ error: 'INVALID_EVENT_AUTH' }, { status: 403 });
    }

    const raw: EventDetails = eventDetails(event, body.data);
    // Название и участников удалённой задачи портал не присылает, а зеркало сотрёт её в
    // фоне: берём сейчас.
    if (raw.type === 'task_deleted' && raw.taskId) {
      const known = await db
        .collection('task_mirror')
        .findOne({ member_id: memberId, id: raw.taskId }, { projection: { data: 1 } });
      if (known?.data?.title) raw.message = String(known.data.title);
      raw.userIds = taskParticipantIds(known?.data);
    }
    const now = new Date();
    invalidateByPrefix(`${memberId}:`);
    await db
      .collection('project_summary_snapshots')
      .updateOne({ member_id: memberId }, { $set: { stale: true, stale_at: now } });
    // Без taskId нечего синхронизировать. Заглушка нужна, чтобы пустое событие
    // не помечалось как «все задачи устарели» в сводке.
    if (raw.taskId) {
      await db.collection('tasks').deleteOne({ member_id: memberId, id: raw.taskId });
      await enqueueTaskMirrorSync(memberId, raw.taskId, event);
    }
    // До ответа только проверка и постановка в очередь. Текст комментария и название задачи
    // портал отдаёт за секунды (с повторами до 3 с), и пока мы ждали их до ответа, каждое
    // десятое событие отвечало дольше 15 с: Битрикс считает такое событие потерянным.
    // Запись в историю и синк зеркала идут параллельно, чтобы задача не ждала текста.
    after(async () => {
      await Promise.all([
        recordEvent(db, memberId, event, raw, now).catch((recordError) =>
          console.error('Event history record failed', recordError),
        ),
        processTaskMirrorJobs(memberId)
          .catch((syncError) => console.error('Incremental task mirror sync failed', syncError))
          // Перегруз считается по зеркалу, поэтому только после синка. Комментарий
          // нагрузку не меняет.
          .then(() => (raw.type === 'comment_added' ? null : checkSprintOverload(memberId, db)))
          .catch((overloadError) => console.error('Sprint overload check failed', overloadError)),
      ]);
    });
    return NextResponse.json({ status: 'ok' });
  } catch (error) {
    console.error('Bitrix event handler failed', error);
    return NextResponse.json({ error: 'HANDLER_FAILED' }, { status: 500 });
  }
}
