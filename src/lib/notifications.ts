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
};

const GROUP_WINDOW_MS = 5 * 60 * 1000;

export function notificationGroupKey(taskId: string, at: number, windowMs = GROUP_WINDOW_MS) {
  return `task:${taskId}:${Math.floor(at / windowMs)}`;
}

export function isNoisySprintComment(message: string) {
  return /^Перенос:\s.+\s→\s.+/u.test(message.trim());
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
