'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import LoadingState from '@/components/LoadingState';
import BoardHeader from '@/components/BoardHeader';
import { Button } from '@/components/monos/Button';
import { Checkbox } from '@/components/monos/Checkbox';
import { IconButton } from '@/components/monos/IconButton';
import { Modal } from '@/components/monos/Modal';
import { TextField } from '@/components/monos/TextField';
import { dateFormat, t } from '@/lib/i18n';
import { taskMetaText } from '@/components/TaskTypePriority';
import type { CalendarEvent } from '@/lib/project-life';
import { toLocalInputValue } from '@/lib/utils';
import { useProjectTasks, useTaskModal } from './shared';

const MONTH = dateFormat({ month: 'long', year: 'numeric' });
const WEEKDAY = dateFormat({ weekday: 'short' });
const DAY_TITLE = dateFormat({ weekday: 'long', day: 'numeric', month: 'long' });

const dayKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

// Сетка месяца с понедельника: шесть недель покрывают любой месяц.
function monthGrid(month: Date) {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const start = new Date(first);
  start.setDate(1 - ((first.getDay() + 6) % 7));
  return Array.from({ length: 42 }, (_, index) => {
    const day = new Date(start);
    day.setDate(start.getDate() + index);
    return day;
  });
}

type Item =
  | {
      kind: 'task';
      id: string;
      title: string;
      time: string;
      overdue: boolean;
      /** Приоритет и тип: в ячейке дня под них нет места, подсказка по наведению. */
      meta: string;
    }
  | { kind: 'event'; id: string; title: string; time: string };

/** Вид «Календарь»: сроки задач и встречи из календаря группы портала. */
export default function ProjectCalendar({
  projectId,
  toolbar,
  createAction,
}: {
  projectId: string;
  toolbar: ReactNode;
  createAction?: ReactNode;
}) {
  const { tasks, failed, truncated, reload } = useProjectTasks(projectId);
  const { open, modal } = useTaskModal(tasks);
  const [month, setMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [eventsFailed, setEventsFailed] = useState(false);
  const [creating, setCreating] = useState<string | null>(null);
  const eventsRequest = useRef<AbortController | null>(null);

  // Граница просрочки берётся при открытии вида: в рендере Date.now() нечист.
  const [now] = useState(() => Date.now());
  const grid = useMemo(() => monthGrid(month), [month]);
  const monthInitialized = useRef(false);
  const [monthReady, setMonthReady] = useState(false);

  // Если в текущем месяце ничего нет, показываем месяц ближайшего срока задачи:
  // проект февраля-апреля не должен открываться пустым декабрём. Запрос встреч
  // ждёт этого решения, иначе первый месяц успевает сходить в API впустую.
  useEffect(() => {
    if (monthInitialized.current || tasks === null) return;
    monthInitialized.current = true;
    const dueDates = tasks
      .map((task) => (task.dueDate ? new Date(task.dueDate) : null))
      .filter((date): date is Date => Boolean(date && Number.isFinite(date.getTime())));
    if (dueDates.length) {
      const current = new Date(now);
      const hasCurrent = dueDates.some(
        (date) =>
          date.getFullYear() === current.getFullYear() && date.getMonth() === current.getMonth(),
      );
      if (!hasCurrent) {
        const nearest = dueDates.sort(
          (left, right) => Math.abs(left.getTime() - now) - Math.abs(right.getTime() - now),
        )[0];
        setMonth(new Date(nearest.getFullYear(), nearest.getMonth(), 1));
      }
    }
    setMonthReady(true);
  }, [now, tasks]);
  const loadEvents = useCallback(async () => {
    eventsRequest.current?.abort();
    const controller = new AbortController();
    eventsRequest.current = controller;
    const from = dayKey(grid[0]);
    const to = dayKey(grid[grid.length - 1]);
    setEvents([]);
    setEventsFailed(false);
    try {
      const response = await fetch(
        `/api/projects/calendar?projectId=${projectId}&from=${from}&to=${to}`,
        { signal: controller.signal },
      );
      if (!response.ok) throw new Error();
      const data = (await response.json()) as { events?: CalendarEvent[] };
      if (!controller.signal.aborted) setEvents(data.events || []);
    } catch {
      if (!controller.signal.aborted) setEventsFailed(true);
    }
  }, [grid, projectId]);
  useEffect(() => {
    if (!monthReady && !failed) return;
    void loadEvents();
    return () => eventsRequest.current?.abort();
  }, [loadEvents, monthReady, failed]);

  const byDay = useMemo(() => {
    const map = new Map<string, Item[]>();
    const push = (key: string, item: Item) => map.set(key, [...(map.get(key) || []), item]);
    for (const task of tasks || []) {
      if (!task.dueDate) continue;
      const due = new Date(task.dueDate);
      push(dayKey(due), {
        kind: 'task',
        id: task.id,
        title: task.title,
        time: toLocalInputValue(task.dueDate, 'datetime').slice(11, 16),
        overdue: due.getTime() < now,
        meta: taskMetaText(task.tags),
      });
    }
    for (const event of events)
      push(event.from.slice(0, 10), {
        kind: 'event',
        id: event.id,
        title: event.name,
        time: event.allDay ? '' : event.from.slice(11, 16),
      });
    for (const list of map.values()) list.sort((a, b) => a.time.localeCompare(b.time));
    return map;
  }, [tasks, events, now]);

  const today = dayKey(new Date());
  const shift = (delta: number) =>
    setMonth((current) => new Date(current.getFullYear(), current.getMonth() + delta, 1));

  const itemButton = (item: Item) =>
    item.kind === 'task' ? (
      <button
        key={`t${item.id}`}
        type="button"
        title={item.meta || item.title}
        onClick={() => void open(item.id)}
        className={`block w-full truncate rounded-ui px-1 text-left text-xs hover:bg-surface-2 max-sm:flex max-sm:min-h-11 max-sm:items-center max-sm:gap-1 max-sm:px-2 ${
          item.overdue ? 'text-danger-text' : 'text-ink'
        }`}
      >
        {item.time && <span className="shrink-0 text-ink-soft">{item.time}</span>}
        <span className="min-w-0 truncate">{item.title}</span>
      </button>
    ) : (
      <p
        key={`e${item.id}`}
        className="block truncate rounded-ui bg-accent/15 px-1 text-xs text-ink max-sm:flex max-sm:min-h-11 max-sm:items-center max-sm:gap-1 max-sm:px-2"
        title={item.title}
      >
        {item.time && <span className="shrink-0 text-ink-soft">{item.time}</span>}
        <span className="min-w-0 truncate">{item.title}</span>
      </p>
    );

  // Дни с делами для узкого экрана: сетка в семь колонок там нечитаема.
  const agenda = grid.filter(
    (day) => day.getMonth() === month.getMonth() && byDay.has(dayKey(day)),
  );

  // Кнопка «Встреча» ставит сегодняшний день; конкретный день выбирают
  // плюсом в ячейке календаря.
  const meetingDay = () => dayKey(new Date());

  return (
    <div>
      <BoardHeader
        leading={toolbar}
        loading={!tasks && !failed}
        actions={
          <>
            <IconButton
              label={t('Предыдущий месяц')}
              variant="ghost"
              size="sm"
              onClick={() => shift(-1)}
            >
              <ChevronLeft className="size-4" strokeWidth={1.7} />
            </IconButton>
            <h2 className="min-w-36 text-center text-sm font-medium text-ink capitalize">
              {MONTH.format(month)}
            </h2>
            <IconButton
              label={t('Следующий месяц')}
              variant="ghost"
              size="sm"
              onClick={() => shift(1)}
            >
              <ChevronRight className="size-4" strokeWidth={1.7} />
            </IconButton>
            <Button
              variant="secondary"
              size="sm"
              className="max-sm:w-11 max-sm:px-0"
              aria-label={t('Встреча')}
              icon={<Plus className="size-4" strokeWidth={1.7} />}
              onClick={() => setCreating(meetingDay())}
            >
              <span className="max-sm:hidden">{t('Встреча')}</span>
            </Button>
            {createAction}
          </>
        }
      />
      {truncated && (
        <p role="alert" className="px-4 pb-2 text-sm text-danger-text lg:px-6">
          {t('Показаны не все задачи проекта: список обрезан после 500 задач.')}
        </p>
      )}
      {eventsFailed && !failed && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 px-4 pb-2 text-sm text-danger-text lg:px-6"
        >
          <span>{t('Не удалось загрузить встречи проекта.')}</span>
          <Button size="sm" variant="secondary" onClick={() => void loadEvents()}>
            {t('Повторить')}
          </Button>
        </div>
      )}
      {failed ? (
        <div
          role="alert"
          className="flex flex-col items-center gap-2 px-4 py-8 text-center text-sm text-danger-text lg:px-6"
        >
          <p>{t('Не удалось загрузить задачи проекта.')}</p>
          <Button size="sm" variant="secondary" onClick={() => void reload()}>
            {t('Повторить')}
          </Button>
        </div>
      ) : !tasks ? (
        <LoadingState />
      ) : (
        <div className="px-4 pb-6 lg:px-6">
          <div className="grid grid-cols-7 overflow-hidden rounded-ui border border-line max-md:hidden">
            {grid.slice(0, 7).map((day) => (
              <div
                key={`h${day.getDay()}`}
                className="border-b border-line bg-surface px-2 py-1 text-whisper tracking-widest text-ink-faint uppercase"
              >
                {WEEKDAY.format(day)}
              </div>
            ))}
            {grid.map((day) => {
              const key = dayKey(day);
              const items = byDay.get(key) || [];
              const outside = day.getMonth() !== month.getMonth();
              return (
                <div
                  key={key}
                  className={`group min-h-24 border-b border-l border-line p-1 first:border-l-0 [&:nth-child(7n+1)]:border-l-0 ${
                    outside ? 'bg-surface/50' : 'bg-canvas'
                  }`}
                >
                  <div className="mb-0.5 flex items-center justify-between">
                    <span
                      className={`px-1 text-xs ${
                        key === today
                          ? 'rounded-ui bg-ink font-bold text-canvas'
                          : outside
                            ? 'text-ink-faint'
                            : 'text-ink-soft'
                      }`}
                    >
                      {day.getDate()}
                    </span>
                    <button
                      type="button"
                      aria-label={t('Встреча {0}', DAY_TITLE.format(day))}
                      onClick={() => setCreating(key)}
                      className="invisible rounded-ui px-1 text-xs text-ink-soft group-hover:visible hover:bg-surface-2 focus-visible:visible"
                    >
                      +
                    </button>
                  </div>
                  <div className="space-y-0.5">
                    {items.slice(0, 4).map(itemButton)}
                    {items.length > 4 && (
                      <p className="px-1 text-xs text-ink-soft">{t('ещё {0}', items.length - 4)}</p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="space-y-3 md:hidden">
            {agenda.length === 0 && (
              <p className="py-8 text-center text-sm text-ink-soft">
                {t('В этом месяце сроков и встреч нет')}
              </p>
            )}
            {agenda.map((day) => (
              <section
                key={dayKey(day)}
                className="[content-visibility:auto] [contain-intrinsic-size:auto_120px]"
              >
                <h3 className="mb-1 text-xs font-medium text-ink-soft first-letter:uppercase">
                  {DAY_TITLE.format(day)}
                </h3>
                <div className="space-y-1">{(byDay.get(dayKey(day)) || []).map(itemButton)}</div>
              </section>
            ))}
          </div>
        </div>
      )}
      {creating && (
        <EventDialog
          projectId={projectId}
          day={creating}
          onClose={() => setCreating(null)}
          onCreated={(createdDay) => {
            setCreating(null);
            // Встречу могли создать на сегодня, находясь в другом месяце:
            // показываем месяц события, иначе оно останется невидимым.
            const date = new Date(`${createdDay}T00:00:00`);
            if (Number.isFinite(date.getTime()))
              setMonth(new Date(date.getFullYear(), date.getMonth(), 1));
            void loadEvents();
          }}
        />
      )}
      {modal}
    </div>
  );
}

function EventDialog({
  projectId,
  day,
  onClose,
  onCreated,
}: {
  projectId: string;
  day: string;
  onClose: () => void;
  onCreated: (day: string) => void;
}) {
  const [name, setName] = useState('');
  const [date, setDate] = useState(day);
  const [from, setFrom] = useState('11:00');
  const [to, setTo] = useState('12:00');
  const [allDay, setAllDay] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!name.trim() || !date) return;
    if (!allDay && to <= from) {
      setError(t('Встреча должна закончиться позже, чем начнётся.'));
      return;
    }
    setSaving(true);
    setError('');
    try {
      const response = await fetch('/api/projects/calendar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId,
          name: name.trim(),
          from: allDay ? date : `${date}T${from}`,
          to: allDay ? date : `${date}T${to}`,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(
          data.error === 'NO_CALENDAR_SECTION'
            ? t('У проекта в портале нет календаря, куда можно добавить встречу.')
            : data.message || t('Не удалось создать встречу'),
        );
      onCreated(date);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t('Не удалось создать встречу'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t('Встреча в календаре проекта')}
      size="sm"
      footer={
        <Button onClick={() => void save()} disabled={!name.trim() || saving}>
          {t('Создать')}
        </Button>
      }
    >
      <div className="space-y-3">
        <TextField
          label={t('Название')}
          value={name}
          autoFocus
          onChange={(event) => setName(event.target.value)}
        />
        <TextField
          label={t('Дата')}
          type="date"
          value={date}
          onChange={(event) => setDate(event.target.value)}
        />
        <Checkbox checked={allDay} onChange={(event) => setAllDay(event.target.checked)}>
          {t('Весь день')}
        </Checkbox>
        {!allDay && (
          <div className="grid grid-cols-2 gap-3">
            <TextField
              label={t('Начало')}
              type="time"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            />
            <TextField
              label={t('Конец')}
              type="time"
              value={to}
              onChange={(event) => setTo(event.target.value)}
            />
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-danger-text">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
