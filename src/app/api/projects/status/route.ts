import { after, NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/mongo';
import { isMockEnabled } from '@/lib/mock-b24';
import { postBitrixJson } from '@/lib/bitrix-request';
import { getAuthorizedMemberId, getAuthorizedPerson } from '@/lib/authorized-member';
import { sessionCookie } from '@/lib/session';
import { withSprintLock } from '@/lib/sprint-lock';
import { SprintError } from '@/lib/sprints';
type TokenRef = { access_token: string; domain: string };

import {
  STATUS_LIST_CODE,
  STATUS_LIST_TYPE_ID,
  buildFieldMap,
  ensureStatusList,
  elementCode,
  elementFields,
  mapStatusElement,
  mergeStatusPatch,
  validateStatusPatch,
  type ProjectStatus,
  type StatusFieldMap,
  type StatusPatch,
} from '@/lib/project-status';

// Один агрегированный запрос на открытие сводки: списки REST отдают все
// элементы разом, отдельного запроса на проект здесь нет — иначе открытие
// страницы превратится в десятки вызовов портала.
async function listElements(token: TokenRef, method: string, params: Record<string, unknown>) {
  const url = `https://${token.domain}/rest/${method}?auth=${token.access_token}`;
  const response = await postBitrixJson(url, params, true);
  if (response.error) throw new Error(`${response.error}: ${response.error_description}`);
  return response.result;
}

// Адресация элемента по IBLOCK_ID: lists.element.get принимает его или код
// списка, но поиск по коду надёжнее — ID свежесозданного списка не кешируем.
// Список и его поля меняются раз в жизни портала, а их чтение стоило двух вызовов
// портала подряд на каждое открытие экрана. Держим 10 минут; сбой чтения элементов
// сбрасывает запись, чтобы удалённый и пересозданный список подхватился сразу.
const IBLOCK_TTL_MS = 10 * 60_000;
const iblockCache = new Map<
  string,
  { at: number; value: { id: string; fieldMap: StatusFieldMap } }
>();

async function findIblock(
  token: TokenRef,
): Promise<{ id: string; fieldMap: StatusFieldMap } | null> {
  const cached = iblockCache.get(token.domain);
  if (cached && Date.now() - cached.at < IBLOCK_TTL_MS) return cached.value;
  const [lists, fieldMap] = await Promise.all([
    listElements(token, 'lists.get', { IBLOCK_TYPE_ID: STATUS_LIST_TYPE_ID }),
    buildFieldMap((method, params) => listElements(token, method, params)),
  ]);
  // У списков REST ключ кода — CODE, на старых порталах встречается IBLOCK_CODE.
  const list = (lists || []).find(
    (item: any) => item?.IBLOCK_CODE === STATUS_LIST_CODE || item?.CODE === STATUS_LIST_CODE,
  );
  if (!list) return null;
  const value = { id: String(list.ID || list.IBLOCK_ID || ''), fieldMap };
  iblockCache.set(token.domain, { at: Date.now(), value });
  return value;
}

async function fetchStatuses(token: TokenRef): Promise<ProjectStatus[]> {
  const iblock = await findIblock(token);
  if (!iblock) return [];
  const elements = await listElements(token, 'lists.element.get', {
    IBLOCK_TYPE_ID: STATUS_LIST_TYPE_ID,
    IBLOCK_ID: iblock.id,
    IBLOCK_CODE: STATUS_LIST_CODE,
  }).catch((error) => {
    iblockCache.delete(token.domain);
    throw error;
  });
  return (elements || [])
    .map((element: Record<string, unknown>) => mapStatusElement(element, iblock.fieldMap))
    .filter(Boolean) as ProjectStatus[];
}

export async function getMemberToken(memberId: string): Promise<TokenRef | null> {
  const db = await getDb();
  return (await db
    .collection('user_tokens')
    .findOne({ member_id: memberId })) as unknown as TokenRef | null;
}

// Статусы всех порталов лежат в одной коллекции: вместо этого сужаем выборку
// по проекту — записи уникальны по projectId.
async function readMirror(): Promise<ProjectStatus[]> {
  const db = await getDb();
  const rows = await db.collection('project_status').find({}).toArray();
  return rows.map((row) => ({
    projectId: String(row.projectId),
    client: String(row.client || ''),
    status: String(row.status || ''),
    goal: String(row.goal || ''),
    state: String(row.state || ''),
    step: String(row.step || ''),
    stepDeadline: row.stepDeadline ? new Date(row.stepDeadline).toISOString() : '',
    risk: String(row.risk || ''),
    ownerId: String(row.ownerId || ''),
    online: String(row.online || ''),
    folder: String(row.folder || ''),
    chat: String(row.chat || ''),
    board: String(row.board || ''),
    updatedAt: String(row.updatedAt || row.updated_at || ''),
  }));
}

// replace: после полного чтения списка зеркало повторяет портал, и запись,
// удалённая в Битриксе, не возвращается призраком при следующем сбое портала.
async function writeMirror(statuses: ProjectStatus[], replace = false) {
  const db = await getDb();
  const collection = db.collection('project_status');
  if (replace)
    await collection.deleteMany({ projectId: { $nin: statuses.map((row) => row.projectId) } });
  if (!statuses.length) return;
  const now = new Date();
  await collection.bulkWrite(
    statuses.map((status) => ({
      updateOne: {
        filter: { projectId: status.projectId },
        update: { $set: { ...status, synced_at: now } },
        upsert: true,
      },
    })),
  );
}

// Подписи полей в истории: ключи совпадают с payload.
const TRACKED_FIELDS: { key: keyof ProjectStatus; label: string }[] = [
  { key: 'client', label: 'Клиент' },
  { key: 'status', label: 'Статус' },
  { key: 'goal', label: 'Цель' },
  { key: 'state', label: 'Текущее состояние' },
  { key: 'step', label: 'Ближайший шаг' },
  { key: 'stepDeadline', label: 'Срок шага' },
  { key: 'risk', label: 'Главный риск' },
  { key: 'ownerId', label: 'Ответственный' },
  { key: 'online', label: 'Онлайн' },
  { key: 'folder', label: 'Папка проекта' },
  { key: 'chat', label: 'Чат / каналы' },
  { key: 'board', label: 'Борда проекта' },
];

// userId это человек, сделавший правку. Раньше писался только memberId, а он один на весь
// портал, и по истории нельзя было понять, кто менял статус.
async function appendHistory(
  memberId: string,
  userId: string,
  previous: ProjectStatus | null,
  next: ProjectStatus,
): Promise<void> {
  const changes: { field: string; from: string; to: string }[] = [];
  for (const { key, label } of TRACKED_FIELDS) {
    const old = previous ? String(previous[key] ?? '') : '';
    const value = String(next[key] ?? '');
    if (old === value) continue;
    changes.push({ field: label, from: previous ? old : '', to: value });
  }
  if (!changes.length) return;
  const db = await getDb();
  // Таймлайн проекта: что и когда менялось. Запись без изменений полей историю не растит.
  await db.collection('project_status_history').insertOne({
    projectId: next.projectId,
    memberId,
    userId,
    changes,
    at: new Date(),
  });
}

export async function GET(req: NextRequest) {
  const memberId = await getAuthorizedMemberId(req.cookies.get(sessionCookie.name)?.value);
  if (!memberId) return NextResponse.json({ error: 'AUTHORIZATION_REQUIRED' }, { status: 401 });

  // Таймлайн отдельным запросом: лента проекта от свежих к старым.
  const historyProject = req.nextUrl.searchParams.get('history_project_id');
  if (historyProject) {
    const db = await getDb();
    const rows = await db
      .collection('project_status_history')
      .find({ projectId: historyProject })
      .sort({ at: -1 })
      .limit(200)
      .toArray();
    return NextResponse.json({
      timeline: rows.map((row) => ({
        memberId: String(row.memberId || ''),
        userId: String(row.userId || ''),
        changes: row.changes || [],
        at: row.at instanceof Date ? row.at.toISOString() : String(row.at),
      })),
    });
  }

  // Mock-режим (демо и UI-тесты) читает сеянные записи из Mongo, живой портал
  // не вызывается.
  if (isMockEnabled()) {
    return NextResponse.json({ statuses: await readMirror() });
  }

  const token = await getMemberToken(memberId).catch(() => null);
  if (!token?.access_token || !token.domain)
    return NextResponse.json({ error: 'NO_TOKEN' }, { status: 401 });
  // Чтение списка из портала это несколько запросов подряд, до 2,5 с на каждый заход.
  // Зеркало отдаём сразу, а свежий список забираем в фоне: свои правки и так пишутся в
  // оба места, чужие из портала видны со следующего захода.
  const mirror = await readMirror();
  if (mirror.length) {
    after(() => refreshStatuses(token, memberId));
    return NextResponse.json({ statuses: mirror });
  }
  return NextResponse.json({ statuses: await refreshStatuses(token, memberId) });
}

const refreshing = new Map<string, Promise<Awaited<ReturnType<typeof readMirror>>>>();

function refreshStatuses(token: Parameters<typeof fetchStatuses>[0], memberId: string) {
  let job = refreshing.get(memberId);
  if (job) return job;
  job = (async () => {
    try {
      const ensured = await ensureStatusList(
        (method, params) => listElements(token, method, params as any),
        token.domain,
      );
      if (ensured.changed) iblockCache.delete(token.domain);
      if (!ensured.complete) throw new Error('STATUS_FIELDS_MISSING');
      // Список портала не отдаёт время правки элемента: его помнит только зеркало.
      // Без этого «Обновлено» в форме всегда показывало момент открытия страницы.
      const [mirror, fresh] = await Promise.all([readMirror(), fetchStatuses(token)]);
      const known = new Map(mirror.map((row) => [row.projectId, row.updatedAt]));
      const statuses = fresh.map((row) => ({
        ...row,
        updatedAt: known.get(row.projectId) || '',
      }));
      await writeMirror(statuses, true);
      return statuses;
    } catch (error) {
      // Портал недоступен — отдаём зеркало, чтобы сводка оставалась читаемой.
      console.warn('[project-status] список недоступен, читаем зеркало:', error);
      return readMirror();
    }
  })().finally(() => refreshing.delete(memberId));
  refreshing.set(memberId, job);
  return job;
}

// Удаление статуса проекта. Сначала портал, потом зеркало: раньше зеркало
// чистилось первым, и при сбое портала запись пропадала с экрана, оставаясь в Битриксе.
export async function DELETE(req: NextRequest) {
  const person = await getAuthorizedPerson(req.cookies.get(sessionCookie.name)?.value);
  if (!person) return NextResponse.json({ error: 'AUTHORIZATION_REQUIRED' }, { status: 401 });
  const { memberId, userId } = person;

  const projectId = req.nextUrl.searchParams.get('project_id');
  if (!projectId || !/^\d+$/.test(projectId)) {
    return NextResponse.json({ error: 'VALIDATION_FAILED' }, { status: 400 });
  }

  if (!isMockEnabled()) {
    try {
      const token = await getMemberToken(memberId);
      if (!token?.access_token || !token.domain)
        return NextResponse.json({ error: 'NO_TOKEN' }, { status: 401 });
      await listElements(token, 'lists.element.delete', {
        IBLOCK_TYPE_ID: STATUS_LIST_TYPE_ID,
        IBLOCK_CODE: STATUS_LIST_CODE,
        ELEMENT_CODE: elementCode(projectId),
      });
    } catch (error) {
      // Элемент могли удалить раньше прямо в портале: это не ошибка, зеркало
      // всё равно надо дочистить. Реальный сбой портала отдаём наверх.
      const message = error instanceof Error ? error.message : '';
      if (!/ELEMENT_NOT_FOUND/i.test(message)) {
        console.warn('[project-status] удаление в портале не прошло:', message);
        return NextResponse.json({ error: 'DELETE_FAILED', message }, { status: 502 });
      }
    }
  }

  const db = await getDb();
  const removed = await db.collection('project_status').findOneAndDelete({ projectId });
  // История остаётся: удаление это тоже событие проекта, и после него видно, что было и кто
  // снёс. Раньше история стиралась вместе с записью, и удалённый статус пропадал бесследно.
  if (removed)
    await db.collection('project_status_history').insertOne({
      projectId,
      memberId,
      userId,
      changes: [{ field: 'Запись', from: String(removed.status || ''), to: 'удалена' }],
      at: new Date(),
    });
  return NextResponse.json({ ok: true, deleted: Boolean(removed) });
}

export async function PUT(req: NextRequest) {
  const person = await getAuthorizedPerson(req.cookies.get(sessionCookie.name)?.value);
  if (!person) return NextResponse.json({ error: 'AUTHORIZATION_REQUIRED' }, { status: 401 });
  const { memberId, userId } = person;

  let patch: StatusPatch;
  try {
    patch = validateStatusPatch(await req.json());
  } catch {
    return NextResponse.json({ error: 'VALIDATION_FAILED' }, { status: 400 });
  }

  const save = async () => {
    const db = await getDb();

    if (isMockEnabled()) {
      const previous = await readMirror();
      const before = previous.find((row) => row.projectId === patch.projectId) || null;
      const values = mergeStatusPatch(patch.projectId, patch, before);
      const record: ProjectStatus = { ...values, updatedAt: new Date().toISOString() };
      await db
        .collection('project_status')
        .updateOne({ projectId: patch.projectId }, { $set: record }, { upsert: true });
      await appendHistory(memberId, userId, before, record);
      return NextResponse.json({ status: record });
    }

    try {
      const token = await getMemberToken(memberId);
      if (!token?.access_token || !token.domain)
        return NextResponse.json({ error: 'NO_TOKEN' }, { status: 401 });
      const ensured = await ensureStatusList(
        (method, params) => listElements(token, method, params as any),
        token.domain,
      );
      if (ensured.changed) iblockCache.delete(token.domain);
      if (!ensured.complete) throw new Error('STATUS_FIELDS_MISSING');
      const iblock = await findIblock(token);
      if (!iblock) throw new Error('STATUS_LIST_MISSING');
      const code = elementCode(patch.projectId);
      const existing = await listElements(token, 'lists.element.get', {
        IBLOCK_TYPE_ID: STATUS_LIST_TYPE_ID,
        IBLOCK_ID: iblock.id,
        IBLOCK_CODE: STATUS_LIST_CODE,
        ELEMENT_CODE: code,
      });
      const before = existing?.length ? mapStatusElement(existing[0], iblock.fieldMap) : null;
      const values = mergeStatusPatch(patch.projectId, patch, before);
      const record: ProjectStatus = { ...values, updatedAt: new Date().toISOString() };
      // Мутация ровно одна за запрос (правило одиночных мутаций): сначала
      // ищем элемент, потом по результату update или add.
      const payload = {
        IBLOCK_TYPE_ID: STATUS_LIST_TYPE_ID,
        IBLOCK_ID: iblock.id,
        IBLOCK_CODE: STATUS_LIST_CODE,
        ELEMENT_CODE: code,
      };
      if (existing && existing.length) {
        await listElements(token, 'lists.element.update', {
          ...payload,
          ELEMENT_ID: String(existing[0].ID),
          FIELDS: elementFields(values, iblock.fieldMap),
        });
      } else {
        await listElements(token, 'lists.element.add', {
          ...payload,
          FIELDS: elementFields(values, iblock.fieldMap),
        });
      }
      await appendHistory(memberId, userId, before, record);
      await writeMirror([record]);
      return NextResponse.json({ status: record });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'SAVE_FAILED';
      console.warn('[project-status] сохранение не прошло:', message);
      return NextResponse.json({ error: 'SAVE_FAILED', message }, { status: 502 });
    }
  };

  try {
    // Полная запись элемента списка заменяет все поля. Lease на проект не даёт
    // двум частичным правкам прочитать одно старое состояние и стереть друг друга.
    return await withSprintLock(memberId, `project-status:${patch.projectId}`, save, {
      code: 'PROJECT_STATUS_BUSY',
      message: 'Запись проекта уже меняется, повторите через секунду',
    });
  } catch (error) {
    if (error instanceof SprintError && error.portalCode === 'PROJECT_STATUS_BUSY')
      return NextResponse.json(
        { error: error.portalCode, message: error.message },
        { status: 409 },
      );
    throw error;
  }
}
