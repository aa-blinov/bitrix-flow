'use client';

import { Bell, CheckCircle2, MessageSquareText, Pencil, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import BitrixText from '@/components/BitrixText';
import { IconButton } from '@/components/monos/IconButton';
import { Popover } from '@/components/monos/Popover';
import { Separator } from '@/components/monos/Separator';
import { Checkbox } from '@/components/monos/Checkbox';
import Link from 'next/link';
import { useSSE } from '@/hooks/useSSE';
import { useKanbanStore } from '@/store/kanban';
import { unreadBadge } from '@/lib/utils';
import { t, dateFormat, relativeFormat } from '@/lib/i18n';
import { groupNotices, isImportantNotice, type Notice } from '@/lib/notifications';

function icon(type: string) {
  if (type === 'comment_added')
    return <MessageSquareText className="size-4 text-info-text" strokeWidth={1.7} />;
  if (type === 'task_added')
    return <CheckCircle2 className="size-4 text-success-text" strokeWidth={1.7} />;
  if (type === 'task_deleted')
    return <Trash2 className="size-4 text-danger-text" strokeWidth={1.7} />;
  return <Pencil className="size-4 text-warning-text" strokeWidth={1.7} />;
}

// Список задач меняют только события о самой задаче. Комментарий задачу не
// меняет, а перезагрузка списка стирала бы комментарии в открытой карточке:
// они лежат в чате Bitrix, в списке их нет.
const TASK_LIST_EVENTS = new Set(['task_added', 'task_updated', 'task_deleted', 'tasks-changed']);

const TIMESTAMP = dateFormat({ dateStyle: 'medium', timeStyle: 'short' });
const RELATIVE = relativeFormat({ numeric: 'auto' });

// Свежие события показываем относительно («5 минут назад»), для старости
// больше недели точность не нужна — возвращаем полную дату.
function relativeTime(iso?: string): string | null {
  if (!iso) return null;
  const time = new Date(iso).getTime();
  if (!Number.isFinite(time)) return null;
  const diff = Math.round((time - Date.now()) / 1000);
  const abs = Math.abs(diff);
  if (abs < 60) return RELATIVE.format(diff, 'second');
  if (abs < 3600) return RELATIVE.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return RELATIVE.format(Math.round(diff / 3600), 'hour');
  if (abs < 7 * 86400) return RELATIVE.format(Math.round(diff / 86400), 'day');
  return TIMESTAMP.format(new Date(time));
}

export default function Notifications({
  placement = 'bottom',
  align,
  className,
}: {
  placement?: 'top' | 'bottom' | 'left' | 'right';
  align?: 'start' | 'end';
  className?: string;
} = {}) {
  const [items, setItems] = useState<Notice[]>([]);
  const itemsRef = useRef<Notice[]>([]);
  const historyRequest = useRef(0);
  const fullHistoryStarted = useRef(false);
  const [open, setOpen] = useState(false);
  const [seenAt, setSeenAt] = useState(0);
  const seenAtRef = useRef(0);
  const [seenReady, setSeenReady] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const selectedProjectId = useKanbanStore((state) => state.selectedProjectId);
  const loadTasks = useKanbanStore((state) => state.loadTasks);
  const memberId = useKanbanStore((state) => state.memberId);

  const [historyFailed, setHistoryFailed] = useState(false);
  const [importantOnly, setImportantOnly] = useState(false);
  const visibleItems = useMemo(
    () => groupNotices(items).filter((item) => !importantOnly || isImportantNotice(item)),
    [items, importantOnly],
  );

  const loadHistory = useCallback(
    async (summary = false) => {
      if (!memberId || !seenReady) return false;
      if (summary && fullHistoryStarted.current) return false;
      if (!summary) fullHistoryStarted.current = true;
      const request = ++historyRequest.current;
      try {
        const response = await fetch(
          `/api/notifications?member_id=${encodeURIComponent(memberId)}&since=${seenAtRef.current}${
            summary ? '&summary=1' : ''
          }`,
          { headers: { 'X-Member-Id': memberId } },
        );
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (request !== historyRequest.current) return false;
        if (!summary) {
          const next = data.notifications || [];
          itemsRef.current = next;
          setItems(next);
        }
        setUnreadCount(Number(data.unread) || 0);
        setHistoryFailed(false);
        return true;
      } catch {
        if (request !== historyRequest.current) return false;
        // Поповер скажет о сбое вместо «изменений нет», а при открытии окно
        // отметит прочитанным только после загрузки.
        setHistoryFailed(true);
        return false;
      }
    },
    [memberId, seenReady],
  );

  useEffect(() => {
    if (!memberId) return;
    fullHistoryStarted.current = false;
    setSeenReady(false);
    try {
      const saved = Number(localStorage.getItem(`bitrix-notifications-seen:${memberId}`));
      const initial = Number.isFinite(saved) && saved > 0 ? saved : Date.now();
      seenAtRef.current = initial;
      setSeenAt(initial);
    } catch {
      const initial = Date.now();
      seenAtRef.current = initial;
      setSeenAt(initial);
    }
    setSeenReady(true);
  }, [memberId]);

  // Счётчик нужен сразу, но полная лента из 50 записей не должна задерживать
  // гидратацию любого экрана. Сначала спрашиваем только unread, список — при открытии.
  useEffect(() => {
    if (!memberId) return;
    const timer = window.setTimeout(() => void loadHistory(true), 1000);
    return () => window.clearTimeout(timer);
  }, [loadHistory, memberId]);

  const markAsSeen = useCallback(() => {
    if (!memberId) return;
    const timestamp = Date.now();
    try {
      localStorage.setItem(`bitrix-notifications-seen:${memberId}`, String(timestamp));
    } catch {}
    seenAtRef.current = timestamp;
    setSeenAt(timestamp);
    setUnreadCount(0);
  }, [memberId]);

  const badge = unreadBadge(unreadCount);

  const onEvent = useCallback(
    (event: Notice) => {
      // Служебные сигналы синка (tasks-changed из events_stream) приходят без
      // title/message: в ленте им не место, но перечитывать список задач нужно.
      // Чужие события задач тоже только обновляют список: в колокольчике лишь личные.
      const isNotice =
        typeof event.title === 'string' && typeof event.message === 'string' && event.forMe;
      if (isNotice) {
        const incomingId = String(event.id || `${event.createdAt || Date.now()}-${event.type}`);
        const existingIndex = itemsRef.current.findIndex((item) => String(item.id) === incomingId);
        const timestamp = new Date(event.createdAt || event.created_at || 0).getTime();
        if (existingIndex >= 0) {
          const previous = itemsRef.current[existingIndex];
          const next = itemsRef.current.map((item, index) =>
            index === existingIndex ? { ...item, ...event, id: incomingId } : item,
          );
          itemsRef.current = next;
          setItems(next);
          const previousAt = new Date(previous.createdAt || previous.created_at || 0).getTime();
          if (
            Number.isFinite(timestamp) &&
            timestamp > seenAtRef.current &&
            previousAt <= seenAtRef.current
          )
            setUnreadCount((count) => count + 1);
        } else {
          const next = [
            { ...event, id: incomingId },
            ...itemsRef.current,
            // Потолок держит память и DOM колокольчика: как страница уведомлений.
          ].slice(0, 200);
          itemsRef.current = next;
          setItems(next);
          if (Number.isFinite(timestamp) && timestamp > seenAtRef.current)
            setUnreadCount((count) => count + 1);
        }
      }
      if (selectedProjectId && TASK_LIST_EVENTS.has(String(event.type))) {
        void loadTasks(selectedProjectId, true);
      }
    },
    [loadTasks, selectedProjectId],
  );

  useSSE(memberId, onEvent);

  return (
    <Popover
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        // Отмечаем прочитанным только после того, как история реально загрузилась:
        // иначе при сбое сети бейдж обнуляется, а список показывает старое.
        if (value) {
          void loadHistory().then((loaded) => {
            if (loaded) markAsSeen();
          });
        }
      }}
      placement={placement}
      align={align}
      className={className}
      // Панель по умолчанию в 288 px с полями: список шириной 320 внутри неё обрезался справа.
      panelClassName="w-80 max-h-none overflow-y-visible p-0"
      trigger={
        // Видимый счётчик входит в имя кнопки: иначе голосом «нажми 2» её не найти, и axe
        // (label-content-name-mismatch) считает это ошибкой.
        <IconButton
          label={unreadCount > 0 ? t('Уведомления: {0}', badge) : t('Уведомления')}
          variant="ghost"
          size="sm"
          className="relative"
        >
          <Bell size={16} strokeWidth={1.7} />
          {unreadCount > 0 ? (
            <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-whisper font-bold text-canvas">
              {badge}
            </span>
          ) : null}
        </IconButton>
      }
    >
      <div>
        <div className="flex items-center justify-between gap-2 px-3 py-2.5">
          <p className="text-xs uppercase tracking-widest text-ink-faint">
            {t('История изменений')}
          </p>
          <Checkbox
            checked={importantOnly}
            onChange={(event) => setImportantOnly(event.currentTarget.checked)}
            ariaLabel={t('Только важные')}
          >
            {t('Только важные')}
          </Checkbox>
        </div>
        <Separator />
        <div className="max-h-[min(24rem,calc(100dvh-14rem))] overflow-y-auto p-1">
          {visibleItems.length ? (
            visibleItems.map((item) => {
              // Проект в событии есть не всегда (883 записи из 3870 без него),
              // а задача есть почти везде: без проекта открываем её в общем
              // списке, иначе уведомление просто не кликалось.
              const href =
                item.type === 'sprint_overload'
                  ? '/sprints'
                  : item.taskId
                    ? item.projectId && item.projectId !== '0'
                      ? `/projects/${item.projectId}?task=${encodeURIComponent(item.taskId)}`
                      : `/all-tasks?task=${encodeURIComponent(item.taskId)}`
                    : null;
              const createdAt = item.created_at || item.createdAt;
              const timestamp = new Date(createdAt || 0).getTime();
              const unread = Number.isFinite(timestamp) && timestamp > seenAt;
              const row = (
                <>
                  <span className="mt-0.5">{icon(item.type)}</span>
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1.5 font-bold text-ink">
                      {unread && (
                        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-info-text" />
                      )}
                      <span className="min-w-0 truncate">{item.title}</span>
                    </p>
                    <p className="line-clamp-2 text-xs text-ink-soft">
                      <BitrixText text={item.message} />
                    </p>
                    {(item.count || 0) > 1 && (
                      <p className="text-xs font-medium text-info-text">
                        {t('{0} изменений', item.count)}
                      </p>
                    )}
                    {createdAt && (
                      <time
                        dateTime={createdAt}
                        className="mt-0.5 block text-[11px] text-ink-faint"
                      >
                        {relativeTime(createdAt)}
                      </time>
                    )}
                  </div>
                </>
              );
              return href ? (
                <Link
                  prefetch={false}
                  key={item.id}
                  href={href}
                  onClick={() => setOpen(false)}
                  className={`flex gap-2 rounded-ui px-2 py-2.5 text-sm transition-colors duration-fast hover:bg-surface ${unread ? 'bg-surface' : ''}`}
                >
                  {row}
                </Link>
              ) : (
                <div
                  key={item.id}
                  className={`flex gap-2 rounded-ui px-2 py-2.5 text-sm ${unread ? 'bg-surface' : ''}`}
                >
                  {row}
                </div>
              );
            })
          ) : (
            <p className="px-3 py-8 text-center text-xs text-ink-faint">
              {historyFailed ? t('Не удалось загрузить уведомления') : t('Изменений пока нет')}
            </p>
          )}
        </div>
        <Separator />
        <Link
          prefetch={false}
          href="/notifications"
          onClick={() => setOpen(false)}
          className="block px-3 py-2.5 text-center text-xs font-bold uppercase tracking-widest text-ink transition-colors duration-fast hover:text-ink-soft"
        >
          {t('Открыть все уведомления')}
        </Link>
      </div>
    </Popover>
  );
}
