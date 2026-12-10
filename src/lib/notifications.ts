export type Notice = {
  id: string;
  type: string;
  title: string;
  message: string;
  taskId?: string;
  projectId?: string;
  created_at?: string;
  createdAt?: string;
  count?: number;
  groupKey?: string;
  firstAt?: string;
  lastAt?: string;
  /** Кому адресовано: участники задачи и упомянутые. Без поля запись видна только в общей ленте. */
  userIds?: string[];
  /** Пометка SSE для конкретной вкладки: адресовано ли событие её человеку. */
  forMe?: boolean;
};

const GROUP_WINDOW_MS = 5 * 60 * 1000;

export function notificationGroupKey(taskId: string, at: number, windowMs = GROUP_WINDOW_MS) {
  return `task:${taskId}:${Math.floor(at / windowMs)}`;
}

export function isNoisySprintComment(message: string) {
  return /^Перенос:\s.+\s→\s.+/u.test(message.trim());
}

const validUserId = (id: unknown) => {
  const value = String(id ?? '');
  return /^\d+$/.test(value) && value !== '0' ? value : '';
};
const idList = (value: unknown) => (Array.isArray(value) ? value : []);

/**
 * События задач портал шлёт приложению по всем задачам компании, без адресата. Личными
 * считаем те, где человек ответственный, постановщик, соисполнитель или наблюдатель.
 */
export function taskParticipantIds(task: any): string[] {
  if (!task) return [];
  const ids = [
    task.responsibleId ?? task.responsible?.id ?? task.RESPONSIBLE_ID,
    task.createdBy ?? task.creator?.id ?? task.CREATED_BY,
    ...idList(task.accomplices ?? task.ACCOMPLICES),
    ...idList(task.auditors ?? task.AUDITORS),
  ];
  return [...new Set(ids.map(validUserId).filter(Boolean))];
}

/** Упоминание в комментарии приходит разметкой [USER=id]: оно адресует и не участника. */
export function mentionedUserIds(text: string): string[] {
  return [...new Set([...text.matchAll(/\[USER=(\d+)\]/giu)].map((match) => match[1]))];
}

// Перегруз спринта касается всей команды, поэтому адресатов у него нет и его видят все.
export function isNoticeFor(notice: Notice, userId: string) {
  return notice.type === 'sprint_overload' || Boolean(notice.userIds?.includes(userId));
}

export function personalNoticeFilter(userId: string) {
  return { $or: [{ userIds: userId }, { type: 'sprint_overload' }] };
}

export function isImportantNotice(notice: Notice) {
  if (
    notice.type === 'task_added' ||
    notice.type === 'task_deleted' ||
    notice.type === 'sprint_overload'
  )
    return true;
  if (notice.type === 'comment_added')
    return !isNoisySprintComment(notice.message) && /(^|\s)@|\[USER=/iu.test(notice.message);
  return notice.type === 'task_updated';
}

/** Fallback для уже загруженной истории: свежие изменения одной задачи читаем одной карточкой. */
export function groupNotices(items: Notice[]) {
  const result: Notice[] = [];
  const groups = new Map<string, Notice>();
  for (const item of items) {
    if (item.type !== 'task_updated' || !item.taskId || item.groupKey) {
      result.push(item);
      continue;
    }
    const at = Date.parse(item.createdAt || item.created_at || '') || 0;
    const key = notificationGroupKey(item.taskId, at);
    const existing = groups.get(key);
    if (!existing) {
      const grouped = {
        ...item,
        count: item.count || 1,
        firstAt: item.createdAt || item.created_at,
        lastAt: item.createdAt || item.created_at,
      };
      groups.set(key, grouped);
      result.push(grouped);
      continue;
    }
    existing.count = (existing.count || 1) + (item.count || 1);
    const itemAt = Date.parse(item.createdAt || item.created_at || '') || 0;
    const existingAt = Date.parse(existing.lastAt || '') || 0;
    if (itemAt >= existingAt) {
      existing.lastAt = item.createdAt || item.created_at;
      existing.message = item.message;
      existing.title = item.title;
    } else {
      existing.firstAt = item.createdAt || item.created_at;
    }
  }
  return result;
}
