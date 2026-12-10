// Используем in-memory fallback для клиента, MongoDB для сервера
import { bitrixTaskTags, extractTaskTags, mergeTaskTags } from './task-tags';
import { isServiceGroup, isServiceTask } from './service-tasks';
import { portalDay } from './utils';

const isClient = typeof window !== 'undefined';

// In-memory кеш для клиента
const memoryCache = new Map<string, { data: any; expires: number }>();

async function cacheGet<T>(key: string): Promise<T | null> {
  if (isClient) {
    const item = memoryCache.get(key);
    if (!item || item.expires < Date.now()) return null;
    return item.data as T;
  }
  const { cacheGet } = await import('./mongo');
  return cacheGet<T>(key);
}

async function cacheSet<T>(key: string, data: T, ttlSeconds: number): Promise<void> {
  if (isClient) {
    memoryCache.set(key, { data, expires: Date.now() + ttlSeconds * 1000 });
    return;
  }
  const { cacheSet } = await import('./mongo');
  return cacheSet(key, data, ttlSeconds);
}

async function cacheInvalidate(key: string): Promise<void> {
  if (isClient) {
    memoryCache.delete(key);
    return;
  }
  const { cacheInvalidate } = await import('./mongo');
  return cacheInvalidate(key);
}

async function cacheInvalidateByPrefix(prefix: string): Promise<void> {
  if (isClient) {
    for (const key of memoryCache.keys()) {
      if (key.startsWith(prefix)) memoryCache.delete(key);
    }
    return;
  }
  const { cacheInvalidateByPrefix } = await import('./mongo');
  return cacheInvalidateByPrefix(prefix);
}

async function stagesCacheGet(entityId: string): Promise<any[] | null> {
  if (isClient) {
    const item = memoryCache.get(`stages:${entityId}`);
    if (!item || item.expires < Date.now()) return null;
    return item.data;
  }
  const { stagesCacheGet } = await import('./mongo');
  return stagesCacheGet(entityId);
}

async function stagesCacheSet(entityId: string, stages: any[]): Promise<void> {
  if (isClient) {
    memoryCache.set(`stages:${entityId}`, { data: stages, expires: Date.now() + 10 * 60 * 1000 });
    return;
  }
  const { stagesCacheSet } = await import('./mongo');
  return stagesCacheSet(entityId, stages);
}

async function tasksCacheGet(groupId: string): Promise<any[] | null> {
  if (isClient) {
    const item = memoryCache.get(`tasks:${groupId}`);
    if (!item || item.expires < Date.now()) return null;
    return item.data;
  }
  const { tasksCacheGet } = await import('./mongo');
  return tasksCacheGet(groupId);
}

async function tasksCacheSet(groupId: string, tasks: any[]): Promise<void> {
  if (isClient) {
    memoryCache.set(`tasks:${groupId}`, { data: tasks, expires: Date.now() + 30 * 1000 });
    return;
  }
  const { tasksCacheSet } = await import('./mongo');
  return tasksCacheSet(groupId, tasks);
}

async function taskInvalidate(taskId: string): Promise<void> {
  if (!isClient) {
    const { taskInvalidate } = await import('./mongo');
    return taskInvalidate(taskId);
  }
}

const WEBHOOK_URL = '/api/bitrix/';

export interface Bx24Task {
  id: string;
  title: string;
  description: string;
  status: string;
  subStatus: string;
  priority: string;
  createdDate: string;
  changedDate: string;
  deadline?: string;
  startDatePlan?: string;
  endDatePlan?: string;
  timeEstimate: number;
  timeSpentInLogs: number;
  groupId: string;
  groupName: string;
  responsibleId: string;
  responsibleName: string;
  responsibleIcon?: string;
  // Bitrix24 REST nests the assignee under `responsible` for some endpoints;
  // flat fields are not always populated. Keep the object around as a source
  // of truth so the UI can fall back when the flat fields are empty.
  responsible?: { id: string; name: string; icon?: string; link?: string; workPosition?: string };
  creatorId: string;
  creatorName: string;
  /** Спринт задачи: имя и статус служебной задачи из зеркала. */
  sprintId?: string;
  sprintName?: string;
  sprintStatus?: string;
  releaseId?: string;
  releaseName?: string;
  releaseStatus?: string;
  discoveryStatus?: string;
  discoveryChecks?: Record<string, boolean>;
  rndState?: string;
  rndSource?: string;
  rndLimit?: number;
  rndInitiatorId?: string;
  rndAcceptorId?: string;
  rndDecision?: string;
  isDeliveryTask?: boolean;
  isDraftTask?: boolean;
  isBlockedTask?: boolean;
  isOrganizationalTask?: boolean;
  dodChecks?: Record<string, boolean>;
  client?: string;
  commentsCount: number;
  storyPoints?: number;
  parentId?: string;
  stageId: string;
  stageName: string;
  chatId?: string;
  accompliceIds?: string[];
  auditorIds?: string[];
  tags: string[];
  actions?: Record<string, boolean>;
}

export interface Bx24Project {
  id: string;
  name: string;
  description: string;
  membersCount: number;
  image?: string;
  isArchived?: boolean;
  /** Ключевые слова группы: в них живёт класс часов проекта. */
  keywords?: string;
  /** Клиент из реестра проектов BitrixFlow. */
  client?: string;
  /** Сроки проекта из портала, гггг-мм-дд. */
  startDate?: string;
  finishDate?: string;
}

export interface Bx24Stage {
  id: string;
  name: string;
  color: string;
  sort: number;
  systemType: string; // NEW, PROCESS, SUCCESS, etc.
  entityId: string;
}

export interface Bx24Comment {
  id: string;
  authorId: string;
  authorName: string;
  text: string;
  createdDate: string;
  files?: Bx24File[];
}

export interface Bx24File {
  id: string;
  name: string;
  size: number;
  type: string;
  extension: string;
  width?: number;
  height?: number;
}

export interface Bx24TimeEntry {
  id: string;
  userId: string;
  userName: string;
  date: string;
  seconds: number;
  description: string;
}

export interface Bx24User {
  id: string;
  name: string;
  email?: string;
  icon?: string;
  userType?: 'employee' | 'extranet' | 'email' | string;
}

const TASK_LIST_FIELDS = [
  'ID',
  'TITLE',
  'DESCRIPTION',
  'STATUS',
  'SUB_STATUS',
  'PRIORITY',
  'CREATED_DATE',
  'CHANGED_DATE',
  'DEADLINE',
  'START_DATE_PLAN',
  'END_DATE_PLAN',
  'TIME_ESTIMATE',
  'TIME_SPENT_IN_LOGS',
  'GROUP_ID',
  'GROUP_NAME',
  'RESPONSIBLE_ID',
  'RESPONSIBLE_NAME',
  'CREATED_BY',
  'PARENT_ID',
  'STAGE_ID',
  'TAGS',
  'ACCOMPLICES',
  'AUDITORS',
];

function addTaskListFields(params: Record<string, string>) {
  TASK_LIST_FIELDS.forEach((field, index) => {
    params[`select[${index}]`] = field;
  });
}

export function mapBxPriority(priority: string): 'low' | 'medium' | 'high' | 'critical' {
  const p = parseInt(priority);
  if (p >= 4) return 'critical';
  if (p >= 2) return 'high';
  if (p >= 1) return 'medium';
  return 'low';
}

const UI_TO_BITRIX_PRIORITY: Record<string, string> = {
  low: '0',
  medium: '1',
  high: '2',
  // Bitrix24 REST has three levels only: 0 low, 1 medium, 2 high.
  critical: '2',
};

function toBitrixPriority(priority?: string): string {
  return UI_TO_BITRIX_PRIORITY[priority || ''] || priority || '1';
}

export function secondsToHours(seconds: number): number {
  return Math.round((seconds || 0) / 36) / 100;
}

export function hoursToSeconds(hours: number): number {
  return Math.round(hours * 3600);
}

// Получить member_id текущего пользователя из localStorage или URL
export function getMemberId(): string {
  if (typeof window === 'undefined') return '';
  try {
    const urlParams = new URLSearchParams(window.location.search);
    const fromUrl = urlParams.get('member_id');
    if (fromUrl) {
      localStorage.setItem('bitrix_member_id', fromUrl);
      return fromUrl;
    }
    return localStorage.getItem('bitrix_member_id') || '';
  } catch {
    return '';
  }
}

async function bx24(method: string, params: Record<string, string> = {}): Promise<any> {
  const formData = new URLSearchParams(params).toString();
  const memberId = getMemberId();

  // Без retry - сразу вызываем
  const res = await fetch(WEBHOOK_URL + method, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'X-Member-Id': memberId,
    },
    body: formData,
  });

  const data = await res.json();
  if (data.error) {
    // Битрикс объясняет отказ по-человечески («Не указан исполнитель»), но
    // текст лежит в message: без него пользователь видел только код ошибки.
    const reason = data.error_description || data.message || data.error;
    throw new Error(
      String(reason)
        .replace(/<br\s*\/?>/gi, ' ')
        .trim(),
    );
  }
  return data.result;
}

// Все проекты - кеш 5 минут в MongoDB
export async function fetchProjectList(): Promise<Bx24Project[]> {
  const cached = await cacheGet<Bx24Project[]>('projects:list:v3');
  if (cached)
    return cached.filter(
      (project) => !isServiceGroup(project as unknown as Record<string, unknown>),
    );

  const groupsMap = new Map<string, Bx24Project>();

  try {
    const result = await bx24('sonet_group.get', {});
    for (const g of result || []) {
      if (isServiceGroup(g)) continue;
      groupsMap.set(g.ID, {
        id: g.ID,
        name: g.NAME || 'Project',
        description: g.DESCRIPTION || '',
        membersCount: parseInt(g.NUMBER_OF_MEMBERS) || 0,
        image: g.IMAGE || undefined,
        isArchived: g.CLOSED === 'Y',
        keywords: g.KEYWORDS || '',
        startDate: portalDay(g.PROJECT_DATE_START),
        finishDate: portalDay(g.PROJECT_DATE_FINISH),
      });
    }
  } catch (e) {
    console.warn('sonet_group.get failed:', e);
  }

  const projects = Array.from(groupsMap.values()).sort((a, b) => a.name.localeCompare(b.name));
  await cacheSet('projects:list:v3', projects, 5 * 60);
  return projects;
}

export async function updateProjectStage(
  entityId: string,
  stageId: string,
  title: string,
): Promise<void> {
  await bx24('task.stages.update', { id: stageId, 'fields[TITLE]': title });
  memoryCache.delete(`stages:${entityId}`);
}

export async function createProjectStage(
  entityId: string,
  title: string,
  afterId?: string,
): Promise<void> {
  await bx24('task.stages.add', {
    'fields[TITLE]': title,
    'fields[COLOR]': '47D1E2',
    'fields[AFTER_ID]': afterId || '0',
    'fields[ENTITY_ID]': entityId,
  });
  memoryCache.delete(`stages:${entityId}`);
}

// Стадии проекта - кеш 10 минут
export async function fetchProjectStages(entityId: string): Promise<Bx24Stage[]> {
  const cached = await stagesCacheGet(entityId);
  if (cached) {
    return cached.map(mapStage).sort((a, b) => a.sort - b.sort);
  }

  try {
    const result = await bx24('task.stages.get', { entityId });
    const stages = Object.values(result || {}) as any[];

    const mapped = stages.map(mapStage).sort((a, b) => a.sort - b.sort);

    await stagesCacheSet(entityId, stages);
    return mapped;
  } catch (e) {
    console.warn('task.stages.get failed:', e);
    return [];
  }
}

// The server proxy returns camelCase fields, while older cache records use
// Bitrix uppercase fields. Accept both so names never disappear after reload.
export function mapStage(stage: any): Bx24Stage {
  return {
    id: stage.id || stage.ID,
    name: stage.name || stage.title || stage.TITLE || 'Без названия',
    color: stage.color || stage.COLOR || '47d1e2',
    sort: parseInt(stage.sort || stage.SORT) || 100,
    systemType: stage.systemType || stage.SYSTEM_TYPE || '',
    entityId: stage.entityId || stage.ENTITY_ID || '',
  };
}

// Задачи проекта с пагинацией и полной выборкой
export async function fetchTasksByProject(
  groupId: string,
  options: {
    limit?: number;
    offset?: number;
    status?: string; // active, all, completed
    filter?: {
      responsibleId?: string;
      priority?: string;
    };
  } = {},
): Promise<{ tasks: Bx24Task[]; hasMore: boolean; total: number }> {
  const { limit = 50, offset = 0, status = 'active', filter = {} } = options;

  const cacheKey = `tasks:v3:${groupId}:${offset}:${status}:${filter.responsibleId || ''}:${filter.priority || ''}`;

  // Для первой страницы - проверяем кеш MongoDB
  if (offset === 0 && status === 'all') {
    const cached = await tasksCacheGet(groupId);
    if (cached && cached.length > 0) {
      const visible = cached.filter(
        (task) => !isServiceTask(bitrixTaskTags(task.tags ?? task.TAGS)),
      );
      const page = visible.slice(offset, offset + limit).map(mapTask);
      return { tasks: page, hasMore: offset + limit < visible.length, total: visible.length };
    }
  }

  // In-memory кеш для быстрого доступа
  const cachedMem = await cacheGet<any>(cacheKey);
  if (cachedMem) return cachedMem;

  const params: Record<string, string> = {
    'order[ID]': 'DESC',
    start: offset.toString(),
  };
  addTaskListFields(params);

  if (groupId && groupId !== '0') params['filter[GROUP_ID]'] = groupId;
  if (filter.responsibleId) params['filter[RESPONSIBLE_ID]'] = filter.responsibleId;
  if (filter.priority) params['filter[PRIORITY]'] = filter.priority;

  // Активные задачи = незавершенные
  if (status === 'active') {
    params['filter[!STATUS]'] = '5';
  }

  try {
    const result = await bx24('tasks.task.list', params);
    const all = result.tasks || [];
    const tasks = all.filter((task: any) => !isServiceTask(bitrixTaskTags(task.tags ?? task.TAGS)));

    const mapped = tasks.map(mapTask);

    const result_data = {
      tasks: mapped,
      hasMore: result.next !== undefined && result.next !== null,
      total: Math.max(0, (Number(result.total) || all.length) - (all.length - tasks.length)),
    };

    // Кешируем в MongoDB если это полная загрузка
    if (offset === 0 && status === 'all' && mapped.length > 0) {
      await tasksCacheSet(groupId, mapped as any);
    }

    // In-memory кеш 30 сек
    await cacheSet(cacheKey, result_data, 30);

    return result_data;
  } catch (e) {
    console.error('fetchTasksByProject failed:', e);
    return { tasks: [], hasMore: false, total: 0 };
  }
}

function mapTask(t: any): Bx24Task {
  return {
    id: t.id,
    title: t.title,
    description: t.description || '',
    status: t.status,
    subStatus: t.subStatus,
    priority: t.priority,
    createdDate: t.createdDate,
    changedDate: t.changedDate,
    deadline: t.deadline || undefined,
    startDatePlan: t.startDatePlan || undefined,
    endDatePlan: t.endDatePlan || undefined,
    timeEstimate: parseInt(t.timeEstimate) || 0,
    timeSpentInLogs: parseInt(t.timeSpentInLogs) || 0,
    groupId: t.groupId || t.group_id || '0',
    groupName: t.groupName || t.group_name || '',
    responsibleId: t.responsibleId || t.responsible_id || t.responsible?.id || '',
    responsibleName: t.responsibleName || t.responsible_name || t.responsible?.name || '',
    responsibleIcon: t.responsibleIcon || t.responsible?.icon,
    // tasks.task.list отдаёт постановщика полем createdBy, а не creatorId.
    creatorId: String(t.creatorId || t.createdBy || t.creator?.id || t.creator_id || ''),
    creatorName: t.creatorName || t.creator?.name || t.creator_name || '',
    commentsCount: t.commentsCount || t.comments_count || 0,
    storyPoints: Number(t.storyPoints || t.story_points) || undefined,
    parentId: t.parentId,
    stageId: t.stageId || '0',
    stageName: '',
    chatId: t.chatId || t.CHAT_ID || undefined,
    accompliceIds: (t.accomplices || t.ACCOMPLICES || []).map(String),
    auditorIds: (t.auditors || t.AUDITORS || []).map(String),
    tags: mergeTaskTags(
      bitrixTaskTags(t.tags || t.TAGS),
      extractTaskTags(t.title || t.TITLE, t.description || t.DESCRIPTION),
    ),
    actions: t.action,
  };
}

// Поиск задач - кеш 30 секунд
// Поиск задач в проекте не зависит от уже загруженной страницы Kanban.
export async function searchProjectTasks(projectId: string, query: string): Promise<Bx24Task[]> {
  const normalizedQuery = query.trim();
  if (!projectId || !normalizedQuery) return [];

  const key = `project-search:${projectId}:${normalizedQuery.toLocaleLowerCase('ru')}`;
  const cached = await cacheGet<Bx24Task[]>(key);
  if (cached) return cached;

  try {
    const params: Record<string, string> = {
      'order[ID]': 'DESC',
      start: '0',
      'filter[GROUP_ID]': projectId,
    };
    addTaskListFields(params);
    if (/^\d+$/.test(normalizedQuery)) params['filter[ID]'] = normalizedQuery;
    else params['filter[%TITLE]'] = normalizedQuery;

    const result = await bx24('tasks.task.list', params);
    const tasks = (result.tasks || [])
      .filter((task: any) => !isServiceTask(bitrixTaskTags(task.tags ?? task.TAGS)))
      .map((task: any): Bx24Task => mapTask(task));
    await cacheSet(key, tasks, 30);
    return tasks;
  } catch {
    return [];
  }
}

// Подзадачи
export async function fetchSubtasks(parentId: string): Promise<Bx24Task[]> {
  const key = `subtasks:${parentId}`;
  const cached = await cacheGet<Bx24Task[]>(key);
  if (cached) return cached;

  try {
    const result = await bx24('tasks.task.list', {
      'order[ID]': 'DESC',
      start: '0',
      'filter[PARENT_ID]': parentId,
    });

    const tasks = (result.tasks || [])
      .filter((task: any) => !isServiceTask(bitrixTaskTags(task.tags ?? task.TAGS)))
      .map((t: any): Bx24Task => mapTask(t));
    await cacheSet(key, tasks, 60);
    return tasks;
  } catch {
    return [];
  }
}

// Комментарии
export async function fetchTaskComments(
  taskId: string,
  knownChatId?: string,
): Promise<Bx24Comment[]> {
  const key = `comments:${taskId}`;
  const cached = await cacheGet<Bx24Comment[]>(key);
  if (cached) return cached;

  try {
    // New Bitrix task cards store comments in the linked IM chat.
    const taskResult = knownChatId
      ? null
      : await bx24('tasks.task.get', { taskId }).catch(() => null);
    const task = taskResult?.task || taskResult;
    const chatId = knownChatId || task?.chatId || task?.CHAT_ID;

    // Комментарии, оставленные до появления чата задачи, лежат только в
    // task.commentitem.getlist — в чате их нет. Без второго источника карточка
    // показывала бы пустую переписку по старым задачам.
    const [legacy, dialog] = await Promise.all([
      bx24('task.commentitem.getlist', { TASKID: taskId }).catch(() => []),
      chatId
        ? bx24('im.dialog.messages.get', {
            DIALOG_ID: `chat${chatId}`,
            LIMIT: '50',
          }).catch(() => null)
        : Promise.resolve(null),
    ]);
    // Вложения приходят отдельным узлом `files`, сообщение ссылается на них
    // идентификаторами в `files` или в params.FILE_ID.
    const filesNode = dialog?.files;
    const filesById = new Map<string, any>(
      (Array.isArray(filesNode) ? filesNode : Object.values(filesNode || {})).map((file: any) => [
        String(file.id ?? file.ID),
        file,
      ]),
    );
    const messageFiles = (message: any): Bx24File[] =>
      [...(message.files || []), ...(message.params?.FILE_ID || [])]
        .map((id: any) => filesById.get(String(id)))
        .filter(Boolean)
        .map((file: any) => ({
          id: String(file.id ?? file.ID),
          name: file.name || 'Файл',
          size: Number(file.size) || 0,
          type: file.type || 'file',
          extension: file.extension || '',
          width: file.image?.width,
          height: file.image?.height,
        }));

    const legacyComments: Bx24Comment[] = (Array.isArray(legacy) ? legacy : []).map(
      (item: any): Bx24Comment => ({
        id: `legacy-${item.ID ?? item.id}`,
        authorId: String(item.AUTHOR_ID ?? item.author_id ?? ''),
        authorName: item.AUTHOR_NAME ?? item.author_name ?? '',
        text: item.POST_MESSAGE ?? item.text ?? '',
        createdDate: item.POST_DATE ?? item.createdDate ?? '',
      }),
    );

    const chatComments: Bx24Comment[] = (dialog?.messages || [])
      // Служебные сообщения чата («изменил стадию», «стал наблюдателем») — это
      // события, а не комментарии: в счётчике комментариев Битрикса их нет.
      .filter((message: any) => {
        // Именно ??, а не ||: author_id служебного сообщения — это число 0,
        // а || его проглатывал, и такие сообщения попадали в комментарии.
        const authorId = String(message.author_id ?? message.authorId ?? message.AUTHOR_ID ?? '');
        return authorId !== '0';
      })
      .map((message: any): Bx24Comment => ({
        id: `chat-${message.id ?? message.ID}`,
        authorId: String(message.author_id ?? message.authorId ?? message.AUTHOR_ID ?? ''),
        authorName: message.author_name ?? message.authorName ?? '',
        text: message.text || message.TEXT || '',
        createdDate: message.date || message.DATE || '',
        files: messageFiles(message),
      }));

    // Один и тот же комментарий может встретиться в обоих источниках.
    const seen = new Set<string>();
    const comments = [...legacyComments, ...chatComments]
      .filter((comment) => {
        const fingerprint = `${comment.authorId}|${comment.text}|${comment.createdDate}`;
        if (seen.has(fingerprint)) return false;
        seen.add(fingerprint);
        return true;
      })
      .sort(
        (left: Bx24Comment, right: Bx24Comment) =>
          (Date.parse(left.createdDate) || 0) - (Date.parse(right.createdDate) || 0),
      );
    await cacheSet(key, comments, 60);
    return comments;
  } catch {
    return [];
  }
}

// Время по задаче
export async function fetchTaskTimeLog(taskId: string): Promise<Bx24TimeEntry[]> {
  const key = `time:${taskId}`;
  const cached = await cacheGet<Bx24TimeEntry[]>(key);
  if (cached) return cached;

  try {
    const result = await bx24('task.elapseditem.getlist', { TASKID: taskId });
    const entries = (result || []).map((el: any): Bx24TimeEntry => ({
      id: el.ID,
      userId: el.USER_ID,
      userName: el.USER_NAME || '',
      date: el.DATE_PLAN || el.CREATED_DATE || '',
      seconds: parseInt(el.SECONDS) || 0,
      description: el.COMMENT_TEXT || '',
    }));
    await cacheSet(key, entries, 60);
    return entries;
  } catch {
    return [];
  }
}

export type BitrixTaskStatusAction =
  'start' | 'pause' | 'defer' | 'complete' | 'renew' | 'approve' | 'disapprove';

export async function runTaskStatusAction(
  taskId: string,
  action: BitrixTaskStatusAction,
): Promise<void> {
  await bx24(`tasks.task.${action}`, { taskId });
  await cacheInvalidateByPrefix('tasks:');
  await cacheInvalidateByPrefix('subtasks:');
  await taskInvalidate(taskId);
}

// Обновление - инвалидирует кеш
export async function updateTaskStatus(
  taskId: string,
  status: string,
  subStatus: string,
): Promise<void> {
  await bx24('tasks.task.update', {
    taskId,
    fields: JSON.stringify({ status, subStatus }),
  });
  await cacheInvalidateByPrefix('tasks:');
  await cacheInvalidateByPrefix('subtasks:');
  await cacheInvalidateByPrefix('comments:');
  await cacheInvalidateByPrefix('time:');
  await taskInvalidate(taskId);
}

export async function updateTaskFull(taskId: string, fields: any): Promise<any> {
  const updateFields: Record<string, any> = {};

  if (fields.title !== undefined) updateFields.TITLE = fields.title;
  if (fields.description !== undefined) updateFields.DESCRIPTION = fields.description;
  if (fields.responsibleId !== undefined) updateFields.RESPONSIBLE_ID = fields.responsibleId;
  if (fields.createdBy !== undefined) updateFields.CREATED_BY = fields.createdBy;
  if (fields.priority !== undefined) updateFields.PRIORITY = toBitrixPriority(fields.priority);
  if (fields.deadline !== undefined) updateFields.DEADLINE = fields.deadline || null;
  if (fields.estimate !== undefined) updateFields.TIME_ESTIMATE = fields.estimate * 3600;
  if (fields.parentId !== undefined) updateFields.PARENT_ID = fields.parentId || 0;
  if (fields.stageId !== undefined) updateFields.STAGE_ID = fields.stageId;
  if (fields.groupId !== undefined) updateFields.GROUP_ID = fields.groupId || 0;
  if (fields.accompliceIds !== undefined) updateFields.ACCOMPLICES = fields.accompliceIds;
  if (fields.auditorIds !== undefined) updateFields.AUDITORS = fields.auditorIds;
  if (fields.tags !== undefined) updateFields.TAGS = fields.tags;
  // Поле заменяется целиком: пустой список снимает все связи.
  if (fields.dependsOn !== undefined) updateFields.DEPENDS_ON = fields.dependsOn;

  const result = await bx24('tasks.task.update', {
    taskId,
    fields: JSON.stringify(updateFields),
  });
  await cacheInvalidateByPrefix('tasks:');
  await taskInvalidate(taskId);
  return result;
}

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg']);

// Вложения описания задачи. tasks.task.get отдаёт UF_TASK_WEBDAV_FILES только
// при явном select, и там лежат id прикреплений (disk.attachedObject), а не
// файлов на диске — имя и размер приходится добирать вторым вызовом.
// Прикрепление файла к задаче: загрузка в папку проекта и привязка к задаче.
export async function attachFileToTask(
  taskId: string,
  file: File,
): Promise<{ id: string; name: string }> {
  const body = new FormData();
  body.append('taskId', taskId);
  body.append('file', file);
  const response = await fetch('/api/task-file/upload', { method: 'POST', body });
  if (!response.ok) {
    const reason = await response.json().catch(() => null);
    throw new Error(reason?.detail || reason?.error || 'Не удалось прикрепить файл');
  }
  const result = await response.json();
  await cacheInvalidate(`attachments:${taskId}`);
  return result;
}

export async function fetchTaskAttachments(taskId: string): Promise<Bx24File[]> {
  const key = `attachments:${taskId}`;
  const cached = await cacheGet<Bx24File[]>(key);
  if (cached) return cached;

  let ids: string[] = [];
  try {
    const result = await bx24('tasks.task.get', {
      taskId,
      'select[0]': 'ID',
      'select[1]': 'UF_TASK_WEBDAV_FILES',
    });
    const task = result?.task || result;
    ids = (task?.ufTaskWebdavFiles || task?.UF_TASK_WEBDAV_FILES || []).map(String);
  } catch {
    return [];
  }
  if (!ids.length) {
    await cacheSet(key, [], 300);
    return [];
  }

  const files = await Promise.all(
    ids.map(async (rawId) => {
      const id = rawId.replace(/^n/, '');
      try {
        const result = await bx24('disk.attachedObject.get', { id });
        const object = result?.result || result;
        if (!object?.NAME) return null;
        const extension = String(object.NAME).split('.').pop()?.toLowerCase() || '';
        return {
          id,
          name: object.NAME,
          size: Number(object.SIZE) || 0,
          type: IMAGE_EXTENSIONS.has(extension) ? 'image' : 'file',
          extension,
        } satisfies Bx24File;
      } catch {
        return null;
      }
    }),
  );
  const resolved = files.filter((file): file is Bx24File => Boolean(file));
  await cacheSet(key, resolved, 300);
  return resolved;
}

export async function fetchTaskActions(taskId: string): Promise<Record<string, boolean>> {
  const result = await bx24('tasks.task.get', { taskId });
  const task = result?.task || result;
  return task?.action || {};
}

export async function fetchTaskById(taskId: string): Promise<Bx24Task> {
  // tasks.task.get без select не отдаёт штатные теги, с select — только их.
  // Без второго запроса карточка, открытая через loadTaskById, теряла теги.
  const [result, tagged] = await Promise.all([
    bx24('tasks.task.get', { taskId }),
    bx24('tasks.task.get', { taskId, 'select[0]': 'ID', 'select[1]': 'TAGS' }).catch(() => null),
  ]);
  const task = result?.task || result;
  const tags = (tagged?.task || tagged)?.tags;
  if (task && tags !== undefined) task.tags = tags;
  return {
    id: String(task.id),
    title: task.title || '',
    description: task.description || '',
    status: task.status || '2',
    subStatus: task.subStatus || '',
    priority: task.priority || '1',
    createdDate: task.createdDate || '',
    changedDate: task.changedDate || '',
    deadline: task.deadline || undefined,
    timeEstimate: Number(task.timeEstimate) || 0,
    timeSpentInLogs: Number(task.timeSpentInLogs) || 0,
    groupId: String(task.groupId || task.group?.id || '0'),
    groupName: task.group?.name || '',
    actions: task.action,
    responsibleId: String(task.responsibleId || task.responsible?.id || ''),
    responsibleName: task.responsible?.name || '',
    responsibleIcon: task.responsible?.icon,
    creatorId: String(task.createdBy || task.creator?.id || ''),
    creatorName: task.creator?.name || '',
    commentsCount: Number(task.commentsCount) || 0,
    parentId: task.parentId,
    stageId: task.stageId || '0',
    stageName: '',
    chatId: task.chatId ? String(task.chatId) : undefined,
    accompliceIds: task.accomplices || [],
    auditorIds: task.auditors || [],
    tags: mergeTaskTags(
      bitrixTaskTags(task.tags || task.TAGS),
      extractTaskTags(task.title, task.description),
    ),
  };
}

export type TaskHistoryEntry = {
  id: string;
  createdDate: string;
  field: string;
  from: string;
  to: string;
  userId: string;
  userName: string;
};

export async function fetchTaskHistory(taskId: string): Promise<TaskHistoryEntry[]> {
  const result = await bx24('tasks.task.history.list', { taskId });
  return (result?.list || []).map((item: any) => ({
    id: String(item.id),
    createdDate: String(item.createdDate || ''),
    field: String(item.field || ''),
    from: item.value?.from == null ? '' : String(item.value.from),
    to: item.value?.to == null ? '' : String(item.value.to),
    userId: String(item.user?.id || ''),
    userName: [item.user?.name, item.user?.lastName].filter(Boolean).join(' '),
  }));
}

export type RelatedTask = { id: string; title: string; status: string; groupId: string };

const relatedTask = (task: any): RelatedTask => ({
  id: String(task.id),
  title: String(task.title || ''),
  status: String(task.status || ''),
  groupId: String(task.groupId || task.group?.id || '0'),
});

const RELATED_SELECT = {
  'select[0]': 'ID',
  'select[1]': 'TITLE',
  'select[2]': 'STATUS',
  'select[3]': 'GROUP_ID',
};

/** «Связанные задачи» портала: от каких задач зависит эта и какие ждут её. */
export async function fetchTaskRelations(
  taskId: string,
): Promise<{ dependsOn: RelatedTask[]; blocks: RelatedTask[] }> {
  const [ids, blocking] = await Promise.all([
    bx24('task.item.getdependson', { TASKID: taskId }),
    bx24('tasks.task.list', { 'filter[DEPENDS_ON]': taskId, ...RELATED_SELECT }),
  ]);
  return {
    dependsOn: await fetchRelatedTasks((Array.isArray(ids) ? ids : []).map(String)),
    blocks: (blocking?.tasks || []).map(relatedTask),
  };
}

/** Название и статус задач по номерам, в том же порядке. */
export async function fetchRelatedTasks(ids: string[]): Promise<RelatedTask[]> {
  const found = ids.length
    ? // Прокси разворачивает «6235,6243» в массив; напрямую портал прочитал бы одну первую.
      await bx24('tasks.task.list', { 'filter[ID]': ids.join(','), ...RELATED_SELECT })
    : { tasks: [] };
  const byId = new Map<string, RelatedTask>(
    (found?.tasks || []).map((task: any) => [String(task.id), relatedTask(task)]),
  );
  // Задача без доступа не находится списком, но связь с ней есть: показываем номер.
  return ids.map((id) => byId.get(id) || { id, title: `#${id}`, status: '', groupId: '0' });
}

/** Личное отношение к задаче: избранное, звук, наблюдение. У каждого своё, поэтому не из зеркала. */
export type TaskPersonal = {
  favorite: boolean;
  muted: boolean;
  watching: boolean;
  /** Привязки к CRM в формате портала: D_12, C_5, CO_3, L_7, T8f_4. */
  crm: string[];
};

export async function fetchTaskPersonal(taskId: string, userId: string): Promise<TaskPersonal> {
  const result = await bx24('tasks.task.get', {
    taskId,
    'select[0]': 'ID',
    'select[1]': 'FAVORITE',
    'select[2]': 'IS_MUTED',
    'select[3]': 'AUDITORS',
    // Системное поле: без явного select портал его не отдаёт.
    'select[4]': 'UF_CRM_TASK',
  });
  const task = result?.task || result || {};
  return {
    favorite: task.favorite === 'Y',
    muted: task.isMuted === 'Y',
    watching: (task.auditors || []).map(String).includes(String(userId)),
    crm: Array.isArray(task.ufCrmTask) ? task.ufCrmTask.map(String) : [],
  };
}

export async function setTaskFavorite(taskId: string, favorite: boolean): Promise<void> {
  await bx24(favorite ? 'tasks.task.favorite.add' : 'tasks.task.favorite.remove', { taskId });
}

export async function setTaskWatching(taskId: string, watching: boolean): Promise<void> {
  await bx24(watching ? 'tasks.task.startwatch' : 'tasks.task.stopwatch', { taskId });
  await taskInvalidate(taskId);
}

// У mute/unmute параметр называется id, а не taskId, как у остальных действий.
export async function setTaskMuted(taskId: string, muted: boolean): Promise<void> {
  await bx24(muted ? 'tasks.task.mute' : 'tasks.task.unmute', { id: taskId });
}

// Делегировать может исполнитель без права править задачу: обычная смена исполнителя
// ему недоступна, а delegate разрешён.
export async function delegateTask(taskId: string, userId: string): Promise<void> {
  await bx24('tasks.task.delegate', { taskId, userId });
  await cacheInvalidateByPrefix('tasks:');
  await taskInvalidate(taskId);
}

// Поле заменяется целиком: передаём весь список привязок.
export async function setTaskCrm(taskId: string, crm: string[]): Promise<void> {
  await bx24('tasks.task.update', {
    taskId,
    fields: JSON.stringify({ UF_CRM_TASK: crm }),
  });
}

export type TaskCounters = { expired: number; newComments: number; mentioned: number };

export async function fetchTaskCounters(): Promise<TaskCounters> {
  const result = await bx24('tasks.task.counters.get', {});
  return {
    expired: Number(result?.expired?.counter) || 0,
    newComments: Number(result?.new_comments?.counter) || 0,
    mentioned: Number(result?.mentioned?.counter) || 0,
  };
}

export async function fetchChecklist(taskId: string) {
  const result = await bx24('task.checklistitem.getlist', {
    TASKID: taskId,
    'ORDER[SORT_INDEX]': 'asc',
  });
  return (Array.isArray(result) ? result : []).map((item: any) => ({
    id: String(item.ID),
    parentId: String(item.PARENT_ID || '0'),
    title: item.TITLE || '',
    completed: item.IS_COMPLETE === 'Y',
  }));
}

export async function addChecklistItem(taskId: string, title: string, parentId?: string) {
  return bx24('task.checklistitem.add', {
    TASKID: taskId,
    'fields[TITLE]': title,
    'FIELDS[PARENT_ID]': parentId || '0',
  });
}

export async function updateChecklistItem(taskId: string, itemId: string, title: string) {
  return bx24('task.checklistitem.update', {
    TASKID: taskId,
    ITEMID: itemId,
    'FIELDS[TITLE]': title,
  });
}

export async function setChecklistItemCompleted(
  taskId: string,
  itemId: string,
  completed: boolean,
) {
  return bx24(completed ? 'task.checklistitem.complete' : 'task.checklistitem.renew', {
    TASKID: taskId,
    ITEMID: itemId,
  });
}

export async function deleteChecklistItem(taskId: string, itemId: string) {
  return bx24('task.checklistitem.delete', { TASKID: taskId, ITEMID: itemId });
}

// «Результаты» — отдельная от чата/комментариев сущность в Битриксе (кнопка
// «Добавить результат» в карточке), только v3-эндпоинты, ключи в camelCase.
// tasks.task.result.list использует непубличный DSL фильтра — ни field/operator/value,
// ни один из вариантов, которые распознаёт эта версия портала, не найден, поэтому
// историю результатов читаем только в самом Битриксе, приложение только пишет.
export interface Bx24TaskResult {
  id: string;
  authorId: string;
  authorName?: string;
  text: string;
  createdAt: string;
}

function normalizeTaskResult(item: any): Bx24TaskResult {
  return {
    id: String(item.id ?? item.ID ?? ''),
    authorId: String(item.authorId ?? item.AUTHOR_ID ?? item.createdBy ?? ''),
    text: item.text ?? item.TEXT ?? '',
    createdAt: item.createdAt ?? item.CREATED_AT ?? item.createdDate ?? '',
  };
}

export async function addTaskResult(taskId: string, text: string): Promise<Bx24TaskResult> {
  const result = await bx24('tasks.task.result.add', { taskId, text });
  return normalizeTaskResult(result?.item ?? { text });
}

export async function updateTaskResult(resultId: string, text: string): Promise<void> {
  await bx24('tasks.task.result.update', { resultId, text });
}

export async function deleteTask(taskId: string): Promise<void> {
  await bx24('tasks.task.delete', { taskId });
  await cacheInvalidateByPrefix('tasks:');
  await cacheInvalidateByPrefix('subtasks:');
  await taskInvalidate(taskId);
}

export async function deleteTaskResult(resultId: string): Promise<void> {
  await bx24('tasks.task.result.delete', { resultId });
}

export async function addTaskComment(taskId: string, text: string): Promise<void> {
  const result = await bx24('tasks.task.chat.message.send', {
    taskId,
    text,
  });
  if (!result?.result) throw new Error('Bitrix24 did not confirm comment delivery');
  await cacheInvalidate(`comments:${taskId}`);
}

export async function addTimeEntry(
  taskId: string,
  seconds: number,
  description: string,
): Promise<string> {
  const result = await bx24('task.elapseditem.add', {
    TASKID: taskId,
    'fields[SECONDS]': seconds.toString(),
    'fields[COMMENT_TEXT]': description,
  });
  await cacheInvalidate(`time:${taskId}`);
  return String(
    typeof result === 'object' && result !== null ? (result.ID ?? result.id ?? '') : (result ?? ''),
  );
}

// Правка и удаление записи времени: без них ошибочную запись было нечем
// исправить — в карточке была только форма «Записать время».
export async function updateTimeEntry(
  taskId: string,
  entryId: string,
  seconds: number,
  description: string,
): Promise<void> {
  await bx24('task.elapseditem.update', {
    TASKID: taskId,
    ELAPSEDITEMID: entryId,
    'fields[SECONDS]': seconds.toString(),
    'fields[COMMENT_TEXT]': description,
  });
  await cacheInvalidate(`time:${taskId}`);
}

export async function deleteTimeEntry(taskId: string, entryId: string): Promise<void> {
  await bx24('task.elapseditem.delete', {
    TASKID: taskId,
    ELAPSEDITEMID: entryId,
  });
  await cacheInvalidate(`time:${taskId}`);
}

export async function fetchProjectMembers(projectId: string) {
  return bx24('sonet_group.user.get', { ID: projectId });
}

export async function addProjectMember(projectId: string, userId: string) {
  await bx24('sonet_group.user.add', { GROUP_ID: projectId, USER_ID: userId, ROLE: 'USER' });
}

export async function removeProjectMember(projectId: string, userId: string) {
  await bx24('sonet_group.user.delete', { GROUP_ID: projectId, USER_ID: userId });
}

/** Роль в проекте по-портальному: A владелец, E модератор, K участник. */
export type ProjectRole = 'A' | 'E' | 'K';

export async function setProjectMemberRole(projectId: string, userId: string, role: 'E' | 'K') {
  await bx24('sonet_group.user.update', { GROUP_ID: projectId, USER_ID: userId, ROLE: role });
}

// Владелец у проекта один: прежний становится обычным участником.
export async function setProjectOwner(projectId: string, userId: string) {
  await bx24('sonet_group.setowner', { GROUP_ID: projectId, USER_ID: userId });
}

// Портал удаляет вместе с проектом его ленту и Диск со всеми файлами, без корзины.
export async function deleteProject(projectId: string) {
  await bx24('sonet_group.delete', { GROUP_ID: projectId });
  await cacheInvalidateByPrefix('projects');
}

export type ProjectFields = {
  name?: string;
  description?: string;
  archived?: boolean;
  startDate?: string;
  finishDate?: string;
};

export async function updateProject(id: string, fields: ProjectFields): Promise<void> {
  if (fields.name !== undefined && isServiceGroup({ NAME: fields.name }))
    throw new Error(
      'Служебную группу спринтов или релизов нельзя переименовать как обычный проект',
    );
  const params: Record<string, string> = { GROUP_ID: id };
  // Пустая строка стирает срок в портале. Время портал отбрасывает и хранит день полночью,
  // поэтому и конец срока шлём полночью: 23:59:59 при разборе уезжал на следующий день.
  if (fields.startDate !== undefined)
    params.PROJECT_DATE_START = fields.startDate ? `${fields.startDate}T00:00:00` : '';
  if (fields.finishDate !== undefined)
    params.PROJECT_DATE_FINISH = fields.finishDate ? `${fields.finishDate}T00:00:00` : '';
  if (fields.name !== undefined) params.NAME = fields.name;
  if (fields.description !== undefined) params.DESCRIPTION = fields.description;
  if (fields.archived !== undefined) params.CLOSED = fields.archived ? 'Y' : 'N';
  await bx24('sonet_group.update', params);
}

export type CreateProjectInput = {
  name: string;
  description?: string;
  keywords?: string;
  visible?: boolean;
  opened?: boolean;
  initiatePerms?: 'A' | 'E' | 'K';
  startDate?: string;
  finishDate?: string;
};

export async function createProject({
  name,
  description = '',
  keywords = '',
  visible = true,
  opened = false,
  initiatePerms = 'K',
  startDate,
  finishDate,
}: CreateProjectInput): Promise<string> {
  if (isServiceGroup({ NAME: name, KEYWORDS: keywords }))
    throw new Error('Служебную группу спринтов или релизов нельзя создать как обычный проект');
  const params: Record<string, string> = {
    NAME: name,
    DESCRIPTION: description,
    KEYWORDS: keywords,
    PROJECT: 'Y',
    VISIBLE: visible ? 'Y' : 'N',
    OPENED: opened ? 'Y' : 'N',
    INITIATE_PERMS: initiatePerms,
  };
  if (startDate) params.PROJECT_DATE_START = `${startDate}T00:00:00`;
  if (finishDate) params.PROJECT_DATE_FINISH = `${finishDate}T00:00:00`;
  const result = await bx24('sonet_group.create', params);
  await cacheInvalidateByPrefix('projects:');
  return String(result.ID || result.id || result);
}

export async function createTask(
  fields: any,
  options: { skipDiscovery?: boolean } = {},
): Promise<string> {
  const result = await bx24('tasks.task.add', {
    ...(options.skipDiscovery ? { skipDiscovery: '1' } : {}),
    fields: JSON.stringify({
      TITLE: fields.title,
      DESCRIPTION: fields.description || '',
      GROUP_ID: fields.groupId || 0,
      RESPONSIBLE_ID: fields.responsibleId || 0,
      PRIORITY: toBitrixPriority(fields.priority),
      DEADLINE: fields.deadline || null,
      TIME_ESTIMATE: fields.estimate ? fields.estimate * 3600 : 0,
      PARENT_ID: fields.parentId || 0,
      STAGE_ID: fields.stageId || undefined,
      TAGS: fields.tags?.length ? fields.tags : undefined,
    }),
  });
  await cacheInvalidateByPrefix('tasks:');
  // Список подзадач родителя закэширован: без сброса кэша новая подзадача
  // не появилась бы в карточке до конца срока кэша.
  if (fields.parentId) await cacheInvalidate(`subtasks:${fields.parentId}`);
  return result.task.id;
}
