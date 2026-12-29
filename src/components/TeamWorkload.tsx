'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NO_PROJECT_ID, NO_PROJECT_NAME } from '@/lib/no-project';
import { useRouter } from 'next/navigation';
import {
  ChevronLeft,
  ChevronRight,
  CalendarOff,
  ClipboardList,
  Clock3,
  Download,
  TriangleAlert,
} from 'lucide-react';
import { downloadCsv } from '@/lib/csv';
import { cn, pluralRu } from '@/lib/utils';
import { Bx24User } from '@/types/bitrix';
import { useKanbanStore } from '@/store/kanban';
import LazyTaskModal from '@/components/LazyTaskModal';
import PageHeader from '@/components/PageHeader';
import DataTimestamp from '@/components/DataTimestamp';
import LoadingState from '@/components/LoadingState';
import { Button } from '@/components/monos/Button';
import RefreshButton from '@/components/RefreshButton';
import { useScrollFade } from '@/hooks/useScrollFade';
import { Card } from '@/components/monos/Card';
import { IconButton } from '@/components/monos/IconButton';
import { Modal } from '@/components/monos/Modal';
import { SelectField } from '@/components/monos/SelectField';
import { toolbarControl, toolbarSelect } from '@/components/monos/toolbar';
import { dateFormat, numberFormat, t } from '@/lib/i18n';
import { FONT } from '@/components/monos/scale';

type WorkloadBucket = { userId: string; count: number; hours: number };
type WorkloadSummary = {
  days: Array<WorkloadBucket & { day: string }>;
  noDeadline: WorkloadBucket[];
  overdue: WorkloadBucket[];
};

const EMPTY_BUCKET: WorkloadBucket = { userId: '', count: 0, hours: 0 };
const DAY_NAMES = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const DAY_FORMATTER = dateFormat({ day: 'numeric', month: 'short' });
const WEEK_FORMATTER = dateFormat({ day: 'numeric', month: 'long' });

function startOfWeek(date: Date) {
  const result = new Date(date);
  const day = result.getDay() || 7;
  result.setHours(0, 0, 0, 0);
  result.setDate(result.getDate() - day + 1);
  return result;
}

function addDays(date: Date, days: number) {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

function calendarDayKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

const HOURS_FORMAT = numberFormat({ maximumFractionDigits: 1 });

// Меньше 0,1 ч идут минутами, как в PM-отчёте: 2-3 минуты выглядели «0 ч».
function formatHours(hours: number) {
  if (hours > 0 && hours < 0.1) {
    const minutes = Math.round(hours * 60);
    return minutes < 1 ? t('<1 мин') : t('{0} мин', minutes);
  }
  return hours % 1 === 0 ? t('{0} ч', hours) : t('{0} ч', HOURS_FORMAT.format(hours));
}

const taskLabel = (count: number) => pluralRu(count, [t('задача'), t('задачи'), t('задач')]);

// Пустая ячейка — фон, а не карточка: десятки рамок с «—» забивали сетку, и
// дни с задачами не выделялись.
const FILLED_CELL = 'border-line bg-surface-2/50 hover:border-line-strong';
const OVERDUE_CELL =
  'border-danger-text/40 bg-danger/10 text-danger-text hover:border-danger-text/70';

function UserAvatar({ user }: { user: Bx24User }) {
  const [imageFailed, setImageFailed] = useState(false);
  const initials = user.name
    .split(' ')
    .filter(Boolean)
    .map((part) => part[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  if (user.icon && !imageFailed) {
    return (
      <img
        src={user.icon}
        alt=""
        className="size-7 shrink-0 rounded-full object-cover"
        onError={() => setImageFailed(true)}
      />
    );
  }
  return (
    <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent/10 text-xs font-bold text-accent-text">
      {initials || '—'}
    </span>
  );
}

function WorkloadValue({
  count,
  hours,
  actualHours,
}: {
  count: number;
  hours: number;
  actualHours?: number;
}) {
  // Часы в ячейке уже посчитаны без двойного учёта родителя и подзадач (src/lib/workload.ts).
  if (count === 0 && actualHours === undefined) return <span className="text-ink-faint">—</span>;
  return (
    <span className="flex flex-col items-center gap-0.5 leading-tight">
      {count > 0 && (
        <>
          <span>
            {count} {taskLabel(count)}
          </span>
          {/* Явный цвет вместо opacity: в ячейке с просрочкой текст наследует
              сигнальный, и приглушение опускало контраст ниже 4.5:1. */}
          <span className="text-xs text-ink-soft">
            {t('План')} {formatHours(hours)}
          </span>
        </>
      )}
      {actualHours !== undefined && (
        <span className="text-xs text-ink-soft">
          {t('Факт')} {formatHours(actualHours)}
        </span>
      )}
    </span>
  );
}

export default function TeamWorkload() {
  const allTasks = useKanbanStore((state) => state.allTasks);
  const users = useKanbanStore((state) => state.users);
  const projects = useKanbanStore((state) => state.projects);
  const loadAllTasks = useKanbanStore((state) => state.loadAllTasks);
  const loadProjects = useKanbanStore((state) => state.loadProjects);
  const loadTaskById = useKanbanStore((state) => state.loadTaskById);
  const setSelectedTask = useKanbanStore((state) => state.setSelectedTask);
  const router = useRouter();
  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date()));
  const [timeRows, setTimeRows] = useState<Array<{ userId: string; day: string; seconds: number }>>(
    [],
  );
  const [timeDetails, setTimeDetails] = useState<
    Array<{ userId: string; day: string; seconds: number; taskId: string }>
  >([]);
  const [selectedActual, setSelectedActual] = useState<{ userId: string; day: string } | null>(
    null,
  );
  // Карточка открывается поверх отчёта: переход на другую страницу терял неделю и проект.
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  const openTask = openTaskId ? allTasks.find((item) => item.id === openTaskId) : undefined;
  const [timeTitles, setTimeTitles] = useState<Record<string, string>>({});
  const [timeError, setTimeError] = useState<string | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState('all');
  const [timeRefreshing, setTimeRefreshing] = useState(false);
  // Граница свежести факта: показываем у кнопки, чтобы «0 ч» читался как «нет данных».
  const [timeUpdatedAt, setTimeUpdatedAt] = useState('');
  const [summary, setSummary] = useState<WorkloadSummary | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  useEffect(() => {
    if (allTasks.length === 0) void loadAllTasks();
    if (projects.length === 0) void loadProjects();
  }, [allTasks.length, loadAllTasks, loadProjects, projects.length]);

  const weekStartKey = calendarDayKey(weekStart);
  const weekEndKey = calendarDayKey(addDays(weekStart, 6));

  // Опрос и смена недели шлют запросы внахлёст: поздний ответ за прошлую неделю не должен
  // затереть факт выбранной.
  const timeRequest = useRef<{ id: number; controller: AbortController } | null>(null);
  const timeKey = `${weekStartKey}|${selectedProjectId}`;
  const currentTimeKey = useRef(timeKey);
  currentTimeKey.current = timeKey;

  const loadActualTime = useCallback(async () => {
    const id = (timeRequest.current?.id || 0) + 1;
    timeRequest.current?.controller.abort();
    const controller = new AbortController();
    timeRequest.current = { id, controller };
    try {
      const response = await fetch(
        `/api/workload/time?start=${weekStartKey}&project=${encodeURIComponent(selectedProjectId)}`,
        {
          cache: 'no-store',
          signal: controller.signal,
        },
      );
      const payload = await response.json();
      if (timeRequest.current?.id !== id) return;
      if (!response.ok) throw new Error(payload.error || `HTTP_${response.status}`);
      setTimeRows(payload.data?.rows || []);
      setTimeUpdatedAt(payload.data?.updatedAt || '');
      setTimeDetails(payload.data?.details || []);
      setTimeTitles(payload.titles || {});
      setTimeRefreshing(Boolean(payload.refreshing));
      setTimeError(null);
    } catch (error) {
      if (timeRequest.current?.id !== id) return;
      console.error('[workload-time] failed to load actual time', error);
      setTimeError(t('Не удалось загрузить факт времени'));
    }
  }, [weekStartKey, selectedProjectId]);

  useEffect(() => {
    setTimeRows([]);
    setTimeDetails([]);
    setTimeTitles({});
    setSelectedActual(null);
    void loadActualTime();
    return () => {
      if (timeRequest.current) timeRequest.current.id += 1;
      timeRequest.current?.controller.abort();
    };
  }, [loadActualTime]);

  // Счётчики ячеек приходят с сервера по всему зеркалу задач — теми же
  // фильтрами, что применит /all-tasks при клике.
  useEffect(() => {
    let cancelled = false;
    setSummary(null);
    setSummaryError(null);
    const params = new URLSearchParams({ start: weekStartKey, projectId: selectedProjectId });
    void fetch(`/api/workload/summary?${params.toString()}`, { cache: 'no-store' })
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || `HTTP_${response.status}`);
        if (!cancelled) setSummary(payload);
      })
      .catch(() => {
        if (!cancelled) setSummaryError(t('Не удалось загрузить нагрузку'));
      });
    return () => {
      cancelled = true;
    };
  }, [selectedProjectId, weekStartKey]);

  const fade = useScrollFade<HTMLDivElement>([Boolean(summary)]);
  const refreshActualTime = useCallback(async () => {
    const key = timeKey;
    const request = timeRequest.current;
    if (request) request.id += 1;
    setTimeRefreshing(true);
    try {
      const response = await fetch('/api/workload/time', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ start: weekStartKey, end: weekEndKey }),
      });
      if (key !== currentTimeKey.current) return;
      if (!response.ok) throw new Error('refresh failed');
    } catch (reason) {
      if (key === currentTimeKey.current) setTimeRefreshing(false);
      throw reason;
    }
  }, [weekStartKey, weekEndKey, timeKey]);

  useEffect(() => {
    if (!timeRefreshing) return;
    const timer = window.setInterval(() => void loadActualTime(), 5000);
    return () => window.clearInterval(timer);
  }, [timeRefreshing, loadActualTime]);

  const actualHoursFor = (userId: string, day: string) => {
    const row = timeRows.find((item) => String(item.userId) === String(userId) && item.day === day);
    return row ? row.seconds / 3600 : undefined;
  };
  // Несколько списаний на одну задачу за день сводим в строку: перечень задач, а не журнал.
  const selectedEntries = (() => {
    if (!selectedActual) return [];
    const byTask = new Map<string, { taskId: string; seconds: number }>();
    for (const entry of timeDetails) {
      if (
        String(entry.userId) !== String(selectedActual.userId) ||
        entry.day !== selectedActual.day
      )
        continue;
      const known = byTask.get(entry.taskId);
      if (known) known.seconds += entry.seconds;
      else byTask.set(entry.taskId, { taskId: entry.taskId, seconds: entry.seconds });
    }
    // Номер задачи добивает порядок: списания приходят из портала в разном порядке, и задачи
    // с равным временем менялись местами при опросе во время пересчёта.
    return [...byTask.values()].sort(
      (left, right) =>
        right.seconds - left.seconds ||
        left.taskId.localeCompare(right.taskId, undefined, { numeric: true }),
    );
  })();

  const todayKey = calendarDayKey(new Date());
  const days = useMemo(
    () => Array.from({ length: 7 }, (_, index) => addDays(weekStart, index)),
    [weekStart],
  );
  const weekKeys = useMemo(() => new Set(days.map(calendarDayKey)), [days]);
  // Bitrix user.get identifies company staff as USER_TYPE=employee. Extranet
  // users must not influence an internal workload plan.
  const employees = useMemo(
    () => users.filter((user) => user.userType !== 'extranet' && user.userType !== 'email'),
    [users],
  );
  const dayBuckets = useMemo(() => {
    const map = new Map<string, WorkloadBucket>();
    for (const row of summary?.days || []) map.set(`${row.userId}|${row.day}`, row);
    return map;
  }, [summary]);
  const noDeadlineBuckets = useMemo(
    () => new Map((summary?.noDeadline || []).map((row) => [row.userId, row])),
    [summary],
  );
  const overdueBuckets = useMemo(
    () => new Map((summary?.overdue || []).map((row) => [row.userId, row])),
    [summary],
  );
  const bucketFor = (assigneeId: string, key: string | null) =>
    (key ? dayBuckets.get(`${assigneeId}|${key}`) : noDeadlineBuckets.get(assigneeId)) ||
    EMPTY_BUCKET;
  const assignees = useMemo(() => {
    const ids = new Set<string>(
      [...dayBuckets.values(), ...noDeadlineBuckets.values(), ...overdueBuckets.values()].map(
        (row) => row.userId,
      ),
    );
    const known = employees
      .filter((user) => ids.has(user.id))
      .sort((left, right) => left.name.localeCompare(right.name, 'ru'));
    return ids.has('unassigned')
      ? [...known, { id: 'unassigned', name: t('Без исполнителя') } as Bx24User]
      : known;
  }, [dayBuckets, employees, noDeadlineBuckets, overdueBuckets]);

  const openTaskList = (assigneeId: string, workload: string) => {
    const params = new URLSearchParams({ from: 'workload', workload });
    if (assigneeId) params.set('assignee', assigneeId);
    // Календарь отфильтрован по проекту — список должен открыться так же,
    // иначе число задач по клику не совпадёт с числом в ячейке.
    if (selectedProjectId !== 'all') params.set('project', selectedProjectId);
    router.push(`/all-tasks?${params.toString()}`);
  };

  // Сводка суммирует только тех исполнителей, кто попал в таблицу: extranet
  // не влияет на внутренний план, иначе карточки не сходятся со строками.
  const visibleIds = useMemo(() => new Set(assignees.map((user) => user.id)), [assignees]);
  const sumOf = (rows: WorkloadBucket[]) => {
    const visible = rows.filter((row) => visibleIds.has(row.userId));
    return {
      count: visible.reduce((total, row) => total + row.count, 0),
      hours: visible.reduce((total, row) => total + row.hours, 0),
    };
  };
  const weekTotals = sumOf(summary?.days || []);
  const noDeadlineCount = sumOf(summary?.noDeadline || []).count;
  const overdueCount = sumOf(summary?.overdue || []).count;

  const projectOptions = useMemo(
    () => [
      { value: 'all', label: t('Все проекты') },
      { value: NO_PROJECT_ID, label: t(NO_PROJECT_NAME) },
      ...projects
        .filter((project) => !project.isArchived)
        .sort((left, right) => left.name.localeCompare(right.name, 'ru'))
        .map((project) => ({ value: project.id, label: project.name })),
    ],
    [projects],
  );

  // Длинный формат: строка на исполнителя и срок. В таком виде файл удобно сводить в Excel.
  const exportCsv = () => {
    const rows: unknown[][] = [[t('Сотрудник'), t('Срок'), t('Задач'), t('План, ч')]];
    for (const user of assignees) {
      for (const day of days) {
        const key = calendarDayKey(day);
        const bucket = bucketFor(user.id, key);
        if (bucket.count) rows.push([user.name, key, bucket.count, bucket.hours]);
      }
      const noDeadline = bucketFor(user.id, null);
      if (noDeadline.count)
        rows.push([user.name, t('Без срока'), noDeadline.count, noDeadline.hours]);
      const overdue = overdueBuckets.get(user.id);
      if (overdue?.count) rows.push([user.name, t('Просрочено'), overdue.count, overdue.hours]);
    }
    downloadCsv(`workload-${calendarDayKey(days[0])}.csv`, rows);
  };

  return (
    <div className="min-h-dvh bg-canvas pb-12">
      <PageHeader
        title={t('Нагрузка команды')}
        description={t('План по срокам: количество задач и часы на каждого исполнителя')}
        actions={
          <Button
            variant="secondary"
            size="sm"
            onClick={exportCsv}
            disabled={!summary || !assignees.length}
            title={t('Выгрузить в CSV нагрузку на выбранной неделе')}
            className="max-sm:[&>span]:hidden"
            icon={<Download size={14} strokeWidth={1.7} />}
          >
            <span className="hidden sm:inline">CSV</span>
          </Button>
        }
      />

      <div className="space-y-4 p-4 lg:p-6">
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <Card className="flex items-center gap-3">
            <ClipboardList className="size-5 shrink-0 text-accent-text" strokeWidth={1.7} />
            <div>
              <p className={FONT.metric}>{weekTotals.count}</p>
              <p className="text-sm text-ink-soft">
                {taskLabel(weekTotals.count)} {t('со сроком на этой неделе')}
              </p>
            </div>
          </Card>
          <Card className="flex items-center gap-3">
            <Clock3 className="size-5 shrink-0 text-accent-text" strokeWidth={1.7} />
            <div>
              <p className={FONT.metric}>{formatHours(weekTotals.hours)}</p>
              <p className="text-sm text-ink-soft">{t('план на этой неделе')}</p>
            </div>
          </Card>
          <Card
            interactive={noDeadlineCount > 0}
            onClick={() => noDeadlineCount > 0 && openTaskList('', 'no_deadline')}
            className="flex items-center gap-3"
          >
            <CalendarOff className="size-5 shrink-0 text-ink-faint" strokeWidth={1.7} />
            <div>
              <p className={FONT.metric}>{noDeadlineCount}</p>
              <p className="text-sm text-ink-soft">
                {taskLabel(noDeadlineCount)} {t('без срока')}
              </p>
            </div>
          </Card>
          <Card
            interactive={overdueCount > 0}
            onClick={() => overdueCount > 0 && openTaskList('', 'overdue')}
            className="flex items-center gap-3"
          >
            <TriangleAlert
              className={cn(
                'size-5 shrink-0',
                overdueCount ? 'text-danger-text' : 'text-ink-faint',
              )}
              strokeWidth={1.7}
            />
            <div>
              <p className={cn(FONT.metric, overdueCount > 0 && 'text-danger-text')}>
                {overdueCount}
              </p>
              <p className="text-sm text-ink-soft">
                {pluralRu(overdueCount, [
                  t('просроченная задача'),
                  t('просроченные задачи'),
                  t('просроченных задач'),
                ])}
              </p>
            </div>
          </Card>
        </div>

        <Card padding="none" className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
            <div>
              <h2 className="font-bold">{t('Календарь нагрузки')}</h2>
              <p className="text-sm text-ink-soft">
                {t('План по срокам и списания времени')}
                {timeUpdatedAt ? (
                  <>
                    {' - '}
                    <DataTimestamp at={timeUpdatedAt} />
                  </>
                ) : null}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <SelectField
                value={selectedProjectId}
                onChange={(event) => setSelectedProjectId(event.target.value)}
                options={projectOptions}
                variant="boxed"
                size="sm"
                className={`${toolbarSelect} min-w-0 flex-1 sm:w-52 sm:flex-none [&_button]:h-full`}
                aria-label={t('Проект')}
              />
              <RefreshButton
                label={t('Обновить факт')}
                title={t('Забрать свежие списания из Битрикса')}
                doneText={t('Обновление запущено')}
                busy={timeRefreshing}
                onRefresh={refreshActualTime}
                className={`${toolbarControl} shrink-0`}
              />
              <div className="flex w-full shrink-0 items-center gap-2 sm:w-auto">
                <IconButton
                  label={t('Предыдущая неделя')}
                  variant="outline"
                  size="md"
                  onClick={() => setWeekStart((current) => addDays(current, -7))}
                >
                  <ChevronLeft className="size-4" strokeWidth={1.7} />
                </IconButton>
                <Button
                  variant="secondary"
                  size="sm"
                  className={`${toolbarControl} max-sm:flex-1`}
                  onClick={() => setWeekStart(startOfWeek(new Date()))}
                >
                  {t('Сегодня')}
                </Button>
                <IconButton
                  label={t('Следующая неделя')}
                  variant="outline"
                  size="md"
                  onClick={() => setWeekStart((current) => addDays(current, 7))}
                >
                  <ChevronRight className="size-4" strokeWidth={1.7} />
                </IconButton>
              </div>
            </div>
          </div>

          {/* Ошибка факта раньше записывалась в состояние и терялась: ячейки
              просто оставались без «Факт», как будто никто ничего не списывал. */}
          {timeError && (
            <p role="alert" className="border-b border-line px-4 py-2 text-sm text-danger-text">
              {timeError}
              {t('. Нажмите «Обновить факт», чтобы повторить.')}
            </p>
          )}
          {summaryError ? (
            <p className="p-6 text-sm text-danger-text">{summaryError}</p>
          ) : !summary ? (
            <LoadingState />
          ) : (
            <div ref={fade.ref} className={`overflow-x-auto ${fade.className}`}>
              {/* На телефоне сетка уже: дня хватает и на 90px, а «итоги» прячем в
                  скролл, иначе календарь тянет экран минимум на 1090px. */}
              <div className="max-sm:min-w-[720px] min-w-[1090px]">
                <div className="grid grid-cols-[minmax(210px,1.5fr)_repeat(7,minmax(90px,1fr))_minmax(115px,1fr)_minmax(115px,1fr)] border-b border-line bg-surface-2 text-sm">
                  <div className="z-[2] border-r border-line bg-surface-2 px-4 py-3 font-medium sm:sticky sm:left-0">
                    {t('Исполнитель')}
                  </div>
                  {days.map((day, index) => (
                    <div
                      key={calendarDayKey(day)}
                      aria-current={calendarDayKey(day) === todayKey ? 'date' : undefined}
                      className="relative border-l border-line px-2 py-3 text-center"
                    >
                      <p className="font-medium">{t(DAY_NAMES[index])}</p>
                      <p className="text-xs text-ink-faint">{DAY_FORMATTER.format(day)}</p>
                      {/* Сегодняшний день отмечен чертой чернил — так же, как
                          набор отмечает выбранную вкладку. */}
                      {calendarDayKey(day) === todayKey ? (
                        <span
                          className="absolute inset-x-0 bottom-0 h-0.5 bg-ink"
                          aria-hidden="true"
                        />
                      ) : null}
                    </div>
                  ))}
                  {/* Итоги видны на широком экране: на телефоне семь дней и так
                      не влезают, а итоги дня дублирует модалка списаний. */}
                  <div className="max-sm:hidden border-l border-line px-2 py-3 text-center font-medium">
                    {t('Без срока')}
                  </div>
                  <div className="max-sm:hidden border-l border-line px-2 py-3 text-center font-medium">
                    {t('Просрочено')}
                  </div>
                </div>
                {assignees.map((assignee) => {
                  const memberPlannedHours = (summary?.days || [])
                    .filter((row) => row.userId === assignee.id)
                    .reduce((sum, row) => sum + row.hours, 0);
                  const memberActualHours = timeRows
                    .filter(
                      (row) => String(row.userId) === String(assignee.id) && weekKeys.has(row.day),
                    )
                    .reduce((sum, row) => sum + row.seconds / 3600, 0);
                  return (
                    <div
                      key={assignee.id}
                      className="grid max-sm:grid-cols-[minmax(150px,1.5fr)_repeat(7,minmax(64px,1fr))] grid-cols-[minmax(210px,1.5fr)_repeat(7,minmax(90px,1fr))_minmax(115px,1fr)_minmax(115px,1fr)] border-b border-line last:border-b-0"
                    >
                      {/* Имя стоит на месте при прокрутке дней: иначе в узком окне не видно, чья строка. */}
                      <div className="z-[2] flex min-w-0 items-center gap-2 border-r border-line bg-surface px-4 py-3 sm:sticky sm:left-0">
                        <UserAvatar user={assignee} />
                        <div className="min-w-0">
                          {/* Имя переносится на вторую строку: обрезка в узкой липкой колонке
                              прятала фамилию, а именно по ней строку и ищут при прокрутке дней. */}
                          <span className="block text-sm leading-snug font-medium">
                            {assignee.name}
                          </span>
                          {/* На телефоне колонка 150px: строка в одну линию вылезала поверх
                              ячейки понедельника, поэтому там она переносится. */}
                          <span className="block text-xs text-ink-faint tabular-nums sm:whitespace-nowrap">
                            {t('План')} {formatHours(memberPlannedHours)} {t('- факт')}{' '}
                            {formatHours(memberActualHours)}
                          </span>
                        </div>
                      </div>
                      {days.map((day) => {
                        const key = calendarDayKey(day);
                        const bucket = bucketFor(assignee.id, key);
                        const actual = actualHoursFor(assignee.id, key);
                        const filled = bucket.count > 0 || actual !== undefined;
                        if (!filled)
                          return (
                            <div
                              key={key}
                              aria-hidden="true"
                              className="m-1 min-h-16 rounded-ui border border-transparent px-1 py-2 text-center text-ink-faint"
                            >
                              <WorkloadValue count={0} hours={0} />
                            </div>
                          );
                        return (
                          <button
                            key={key}
                            type="button"
                            onClick={() => {
                              if (actual !== undefined)
                                setSelectedActual({ userId: assignee.id, day: key });
                              else if (bucket.count) openTaskList(assignee.id, key);
                            }}
                            className={`m-1 min-h-16 rounded-ui border px-1 py-2 text-center transition-colors duration-fast ${FILLED_CELL}`}
                          >
                            <WorkloadValue
                              count={bucket.count}
                              hours={bucket.hours}
                              actualHours={actual}
                            />
                          </button>
                        );
                      })}
                      {(() => {
                        const bucket = bucketFor(assignee.id, null);
                        return bucket.count ? (
                          <button
                            type="button"
                            className={`m-1 min-h-16 max-sm:hidden rounded-ui border px-1 py-2 text-center transition-colors duration-fast ${FILLED_CELL}`}
                            onClick={() => openTaskList(assignee.id, 'no_deadline')}
                          >
                            <WorkloadValue count={bucket.count} hours={bucket.hours} />
                          </button>
                        ) : (
                          <div
                            aria-hidden="true"
                            className="m-1 min-h-16 max-sm:hidden rounded-ui border border-transparent px-1 py-2 text-center text-ink-faint"
                          >
                            <WorkloadValue count={0} hours={0} />
                          </div>
                        );
                      })()}
                      {(() => {
                        const bucket = overdueBuckets.get(assignee.id) || EMPTY_BUCKET;
                        return bucket.count ? (
                          <button
                            type="button"
                            onClick={() => openTaskList(assignee.id, 'overdue')}
                            className={`m-1 min-h-16 max-sm:hidden rounded-ui border px-1 py-2 text-center transition-colors duration-fast ${OVERDUE_CELL}`}
                          >
                            <WorkloadValue count={bucket.count} hours={bucket.hours} />
                          </button>
                        ) : (
                          <div
                            aria-hidden="true"
                            className="m-1 min-h-16 max-sm:hidden rounded-ui border border-transparent px-1 py-2 text-center text-ink-faint"
                          >
                            <WorkloadValue count={0} hours={0} />
                          </div>
                        );
                      })()}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </Card>
      </div>

      <Modal
        open={Boolean(selectedActual)}
        onClose={() => setSelectedActual(null)}
        title={t('Списания времени')}
        description={
          selectedActual
            ? t(
                '{0}, {1}',
                assignees.find((user) => user.id === selectedActual.userId)?.name || 'Сотрудник',
                DAY_FORMATTER.format(new Date(`${selectedActual.day}T12:00:00`)),
              )
            : ''
        }
        size="md"
      >
        <div className="max-h-72 space-y-2 overflow-y-auto">
          {selectedEntries.map((entry, index) => {
            const title =
              allTasks.find((item) => item.id === entry.taskId)?.title || timeTitles[entry.taskId];
            return (
              <button
                key={`${entry.taskId}-${index}`}
                type="button"
                className="w-full rounded-ui border border-line-control p-3 text-left transition-colors duration-fast hover:bg-surface-2"
                onClick={() => {
                  setSelectedActual(null);
                  setOpenTaskId(entry.taskId);
                  // Общая выборка закрепляет задачу в ограниченном кэше, пока
                  // карточка открыта. Закрытой задачи может в списке не быть.
                  setSelectedTask(entry.taskId);
                  if (!allTasks.some((item) => item.id === entry.taskId))
                    void loadTaskById(entry.taskId);
                }}
              >
                <p className="font-medium">{title || t('Задача #{0}', entry.taskId)}</p>
                <p className="mt-1 text-sm text-ink-soft">
                  {formatHours(entry.seconds / 3600)}
                  {t(', задача #')}
                  {entry.taskId}
                </p>
              </button>
            );
          })}
          {selectedEntries.length === 0 && (
            <p className="text-sm text-ink-soft">{t('Списаний за этот день нет.')}</p>
          )}
        </div>
      </Modal>

      <LazyTaskModal
        task={openTask}
        onClose={() => {
          setOpenTaskId(null);
          setSelectedTask(null);
        }}
      />
    </div>
  );
}
