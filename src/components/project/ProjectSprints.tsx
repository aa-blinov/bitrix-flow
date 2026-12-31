'use client';

import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ChevronDown, CircleCheck, Copy, GripVertical, Plus, RotateCcw } from 'lucide-react';
import BoardHeader, { BoardColumn } from '@/components/BoardHeader';
import PageHeader from '@/components/PageHeader';
import LoadingState from '@/components/LoadingState';
import { Avatar } from '@/components/monos/Avatar';
import { Badge } from '@/components/monos/Badge';
import { Button } from '@/components/monos/Button';
import { Checkbox } from '@/components/monos/Checkbox';
import { Chip } from '@/components/monos/Chip';
import { DateField } from '@/components/monos/DateField';
import { Modal } from '@/components/monos/Modal';
import { Notice } from '@/components/monos/Notice';
import { EmptyState } from '@/components/monos/EmptyState';
import { Progress } from '@/components/monos/Progress';
import TaskFilterBar from '@/components/TaskFilterBar';
import { SearchField } from '@/components/monos/SearchField';
import { SelectField } from '@/components/monos/SelectField';
import { TextArea } from '@/components/monos/TextArea';
import { TextField } from '@/components/monos/TextField';
import { Tabs } from '@/components/monos/Tabs';
import { useConfirm } from '@/components/monos/confirm-dialog';
import { useTaskToasts } from '@/components/monos/toast';
import {
  actionMatches,
  expectedForAction,
  inverseForAction,
  matchesExpected,
} from '@/lib/sprint-actions';
import { mapBxPriority } from '@/lib/bitrix24';
import { bitrixPlainText } from '@/lib/bitrix-markup';
import { dateFormat, t } from '@/lib/i18n';
import { SegmentedControl } from '@/components/monos/SegmentedControl';
import { mapBitrixTaskStatus } from '@/lib/task-status';
import { cn } from '@/lib/utils';
import type { BxTask } from '@/types/bitrix';
import {
  SIZE_HOURS,
  TASK_SIZES,
  TASK_PRIOS,
  TASK_KINDS,
  KIND_LABELS,
  hoursOfSize,
  sprintPace,
  SPRINT_CAPACITY_HOURS,
  SPRINT_BACKLOG_PAGE,
  SPRINT_SIZES,
  nextSprintDates,
  sprintStats,
  sprintCapacityMix,
  withSizeTag,
  withPrioTag,
  withKindTag,
  withSprintTag,
  compareSprintTasks,
  type Sprint,
  type SprintBoard,
  type TaskSize,
  type SizeHours,
  type SprintStats,
  type SprintTask,
} from '@/lib/sprint-shared';
import {
  EMPTY_FILTERS,
  splitValues,
  type FilterField,
  type FilterFieldKey,
  type FilterPreset,
  type FilterValues,
} from '@/lib/task-filters';
import { useKanbanStore } from '@/store/kanban';
import { NO_PROJECT_ID } from '@/lib/no-project';
import { useTaskModal } from './shared';
import { prefetchTaskModal } from '@/components/LazyTaskModal';
import { TaskTypePriority } from '@/components/TaskTypePriority';

const DAY = dateFormat({ day: 'numeric', month: 'short' });
const DAY_LONG = dateFormat({ weekday: 'long', day: 'numeric', month: 'long' });
// Задача спринта в формате общего стора: карточка открывается сразу, без ожидания портала, а
// недостающее (теги, комментарии, часы) она догружает сама.
function toBxTask(task: SprintTask): BxTask {
  // Карточка открывается из зеркала, а общий редактор ожидает штатные теги.
  // Без этого размер, приоритет и тип показывались пустыми, а правка одного
  // поля отправляла в портал неполный список и стирала остальные.
  const tags = withSprintTag(
    withKindTag(withPrioTag(withSizeTag(task.tags || [], task.size), task.prio), task.kind),
    task.sprintId,
  );
  return {
    id: task.id,
    projectId: task.projectId,
    title: task.title,
    description: task.description,
    status: taskStatus(task.status),
    priority: mapBxPriority(task.priority),
    assigneeId: task.responsibleId,
    assigneeName: task.responsibleName,
    creatorId: task.creatorId,
    creatorName: task.creatorName,
    accompliceIds: task.accompliceIds || [],
    auditorIds: task.auditorIds || [],
    createdDate: task.createdDate || '',
    updatedDate: task.updatedDate || '',
    dueDate: task.deadline || undefined,
    estimate: task.estimateHours,
    actualTime: task.actualTime || 0,
    comments: [],
    timeEntries: [],
    subtasks: [],
    stageId: task.stageId,
    tags,
  };
}

const prioOptions = () => [
  { value: '', label: '—' },
  ...TASK_PRIOS.map((value) => ({ value, label: value })),
];
// Размер это тег задачи: выпадашка с пустым значением вместо крестика «убрать».
const sizeOptions = (sizes: readonly TaskSize[], hours: SizeHours = SIZE_HOURS) => [
  { value: '', label: '—' },
  ...sizes.map((size) => ({
    value: size,
    label: size === 'XL' ? 'XL' : `${size} (${hoursOfSize(size, hours)} ${t('ч')})`,
  })),
];
const kindOptions = () => [
  { value: '', label: '—' },
  ...TASK_KINDS.map((value) => ({
    value,
    label: t(KIND_LABELS[value]),
    display: value === 'debt' ? t('Долг') : t(KIND_LABELS[value]),
  })),
];

const portalDay = (value: string) => DAY.format(new Date(`${value.slice(0, 10)}T12:00:00`));
// Границы спринта это моменты времени, а не календарные даты портала: конец недели
// 13.12 23:59 в поясе +05 портал отдаёт как 14.12 01:59, и срез даты показывал
// «7–14» при названии «07.12–13.12». Форматируем в поясе браузера.
const sprintDay = (value: string) => DAY.format(new Date(value));
// В названии задачи из портала встречается BBCode ([USER=83]…[/USER]). В списке
// он выглядел сырой разметкой; показываем текст, который прочитает человек.
const taskTitle = (task: SprintTask) => bitrixPlainText(task.title) || task.title;
const range = (sprint: Sprint) =>
  sprint.dateStart && sprint.dateEnd
    ? `${sprintDay(sprint.dateStart)} – ${sprintDay(sprint.dateEnd)}`
    : '';

const statusLabel = () => ({
  active: t('Идёт'),
  planned: t('Запланирован'),
  completed: t('Завершён'),
});
const taskStatus = (value: string) => mapBitrixTaskStatus(String(value));
// Обратная карта: локальная правка статуса пишет в задачу тот же код, что отдаёт портал.
const RAW_TASK_STATUS: Record<string, string> = {
  new: '1',
  in_progress: '3',
  testing: '4',
  done: '5',
  deferred: '6',
};
const taskStatusLabel = (value: string) => {
  switch (taskStatus(value)) {
    case 'new':
      return t('Новая');
    case 'in_progress':
      return t('В работе');
    case 'testing':
      return t('Ждёт контроля');
    case 'deferred':
      return t('Отложена');
    case 'done':
      return t('Готово');
    default:
      return String(value);
  }
};
const taskStatusOptions = () =>
  (['new', 'in_progress', 'testing', 'deferred', 'done'] as const).map((value) => ({
    value,
    label: taskStatusLabel(value),
  }));
const boardStatusColumns = (tasks: SprintTask[]) => {
  const columns = taskStatusOptions();
  if (!tasks.some((task) => taskStatus(task.status) === 'deferred')) {
    return columns.filter((column) => column.value !== 'deferred');
  }
  return columns;
};
const hours = (value: number) => t('{0} ч', value);
const round = (value: number) => Math.round(value * 100) / 100;

// Пачка меняет несколько задач в одной неделе: каждая следующая правка должна видеть
// предыдущую, иначе две небольшие задачи по отдельности влезают, а вместе дают перегруз.
function projectedSprintPeople(
  board: SprintBoard | null,
  tasks: SprintTask[],
  personIdOf: (task: SprintTask) => string,
  delta: (task: SprintTask) => number,
) {
  if (!board) return [];
  const sprints = new Map(board.sprints.map((sprint) => [sprint.id, sprint]));
  const projected = new Map<
    string,
    { sprint: Sprint; personId: string; personName: string; hours: number }
  >();
  for (const task of tasks) {
    const personId = personIdOf(task);
    const sprint = task.sprintId ? sprints.get(task.sprintId) : undefined;
    if (!sprint || !personId) continue;
    const key = `${sprint.id}:${personId}`;
    const person = sprint.stats.people.find((item) => item.id === personId);
    const entry = projected.get(key) || {
      sprint,
      personId,
      personName: person?.name || personId,
      hours: person?.hours || 0,
    };
    entry.hours += delta(task);
    projected.set(key, entry);
  }
  return [...projected.values()].map((entry) => ({ ...entry, hours: round(entry.hours) }));
}

// Правка одного поля не перечитывает доску: GET тянет зеркало всех задач и перерисовывает
// сотни строк, из-за этого размер и перетаскивание отзывались через секунду. Меняем у себя
// ровно то, что изменили, и пересчитываем статистику только затронутых спринтов.
function patchTasks(
  list: SprintTask[],
  taskId: string,
  patch: Partial<SprintTask>,
  hours: SizeHours,
) {
  const index = list.findIndex((task) => task.id === taskId);
  if (index < 0) return list;
  const next = [...list];
  next[index] = { ...list[index], ...patch };
  if ('size' in patch && patch.sizeHours === undefined)
    next[index].sizeHours = hoursOfSize(next[index].size, hours);
  return next;
}

function withStats(board: SprintBoard, backlog: SprintTask[], sprints: Sprint[]): SprintBoard {
  return {
    ...board,
    backlog,
    backlogStats: backlog === board.backlog ? board.backlogStats : sprintStats(backlog),
    sprints: sprints.map((sprint) => {
      const before = board.sprints.find((item) => item.id === sprint.id);
      return before && before.tasks === sprint.tasks
        ? before
        : { ...sprint, stats: sprintStats(sprint.tasks) };
    }),
  };
}

function patchBoardTask(
  board: SprintBoard,
  taskId: string,
  patch: Partial<SprintTask>,
): SprintBoard {
  const hours = board.sizeHours || SIZE_HOURS;
  const backlog = patchTasks(board.backlog, taskId, patch, hours);
  const sprints = board.sprints.map((sprint) => {
    const tasks = patchTasks(sprint.tasks, taskId, patch, hours);
    return tasks === sprint.tasks ? sprint : { ...sprint, tasks };
  });
  return withStats(board, backlog, sprints);
}

function moveBoardTask(board: SprintBoard, taskId: string, to: string | null): SprintBoard {
  const source = [...board.backlog, ...board.sprints.flatMap((sprint) => sprint.tasks)].find(
    (task) => task.id === taskId,
  );
  if (!source) return board;
  const placed: SprintTask = { ...source, sprintId: to };
  const backlog = board.backlog.some((task) => task.id === taskId)
    ? board.backlog.filter((task) => task.id !== taskId)
    : board.backlog;
  const sprints = board.sprints.map((sprint) => {
    let tasks = sprint.tasks;
    if (tasks.some((task) => task.id === taskId))
      tasks = tasks.filter((task) => task.id !== taskId);
    if (sprint.id === to) tasks = [placed, ...tasks];
    return tasks === sprint.tasks ? sprint : { ...sprint, tasks };
  });
  return withStats(board, to === null ? [placed, ...backlog] : backlog, sprints);
}

// Откат одной задачи не должен перетирать параллельные правки других задач.
function restoreBoardTask(board: SprintBoard, task: SprintTask): SprintBoard {
  const current = [...board.backlog, ...board.sprints.flatMap((sprint) => sprint.tasks)].find(
    (item) => item.id === task.id,
  );
  if (!current) return board;
  const moved =
    current.sprintId === task.sprintId ? board : moveBoardTask(board, task.id, task.sprintId);
  return patchBoardTask(moved, task.id, task);
}

type BacklogSort = 'priority' | 'deadline' | 'unsized' | 'size' | 'title';
const SORT_KEY = 'sprint-backlog-sort';
const SORTS: BacklogSort[] = ['priority', 'deadline', 'unsized', 'size', 'title'];
const byTitle = (a: SprintTask, b: SprintTask) => a.title.localeCompare(b.title, 'ru');
const PRIO_ORDER: Record<string, number> = { P1: 0, P2: 1, P3: 2 };
// Без срока задача уходит в конец: «9» старше любой даты ISO.
const byDeadline = (a: SprintTask, b: SprintTask) =>
  (a.deadline || '9').localeCompare(b.deadline || '9');

// Читаем при создании состояния: поле сортировки рисуется только после загрузки доски,
// то есть уже на клиенте, и расхождения с серверной разметкой нет.
function savedSort(): BacklogSort {
  try {
    const saved = localStorage.getItem(SORT_KEY) as BacklogSort | null;
    return saved && SORTS.includes(saved) ? saved : 'priority';
  } catch {
    return 'priority';
  }
}

function backlogComparator(sort: BacklogSort) {
  switch (sort) {
    case 'deadline':
      return (a: SprintTask, b: SprintTask) => byDeadline(a, b) || byTitle(a, b);
    case 'unsized':
      return (a: SprintTask, b: SprintTask) =>
        Number(Boolean(a.size)) - Number(Boolean(b.size)) || byDeadline(a, b) || byTitle(a, b);
    case 'size':
      return (a: SprintTask, b: SprintTask) =>
        b.sizeHours - a.sizeHours || byDeadline(a, b) || byTitle(a, b);
    case 'title':
      return byTitle;
    default:
      // Приоритет это тег P1..P3: сортируем им, а не стандартным полем портала.
      return (a: SprintTask, b: SprintTask) =>
        (PRIO_ORDER[a.prio || ''] ?? 3) - (PRIO_ORDER[b.prio || ''] ?? 3) ||
        byDeadline(a, b) ||
        byTitle(a, b);
  }
}

function Stat({
  label,
  value,
  hint,
  tone = 'neutral',
  className = '',
  children,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: 'neutral' | 'warning' | 'success';
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      className={`min-w-0 space-y-1 rounded-ui border border-line bg-surface p-3 max-lg:p-2 ${className}`}
    >
      <p className="text-whisper font-bold uppercase tracking-widest text-ink-faint max-lg:text-[10px]">
        {label}
      </p>
      <p
        className={`text-lg font-bold leading-tight max-lg:text-base ${
          tone === 'warning'
            ? 'text-warning-text'
            : tone === 'success'
              ? 'text-success-text'
              : 'text-ink'
        }`}
      >
        {value}
      </p>
      {children}
      {hint && <p className="text-xs text-ink-soft max-lg:hidden">{hint}</p>}
    </div>
  );
}

// Четыре числа, которые ПМ ищет первым делом: сколько сделано, сколько осталось и успеваем ли.
function SprintSummary({ sprint, userId }: { sprint: Sprint; userId: string }) {
  const narrow = useNarrowScreen();
  const pace = sprintPace(sprint);
  const mine = sprint.stats.people.find((person) => person.id === userId);
  const { done, tasks, doneHours, plannedHours } = sprint.stats;
  const text = {
    ahead: t('Идём впереди графика'),
    on: t('Идём по графику'),
    behind: t('Отстаём от графика'),
  };
  if (narrow)
    return (
      <p className="text-xs text-ink-soft">
        {t('Задачи: {0} из {1}', done, tasks)}
        {' - '}
        {t('Часы: {0} из {1} ч', doneHours, plannedHours)}
        {' - '}
        {t('Осталось: {0} ч', round(Math.max(0, plannedHours - doneHours)))}
        {' - '}
        {t('Темп: {0}', pace && tasks >= 2 ? text[pace.state] : t('Мало данных'))}
      </p>
    );
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-3 gap-2 lg:grid-cols-4">
        <Stat label={t('Задачи')} value={t('{0} из {1}', done, tasks)} hint={t('готово')} />
        <Stat label={t('Часы')} value={t('{0} из {1} ч', doneHours, plannedHours)}>
          <Progress
            value={plannedHours ? (doneHours / plannedHours) * 100 : 0}
            label={t('Прогресс {0}', sprint.name)}
            size="sm"
          />
        </Stat>
        <Stat
          className="max-lg:hidden"
          label={t('Осталось работы')}
          value={`${round(Math.max(0, plannedHours - doneHours))} ${t('ч')}`}
          hint={t('по размерам задач')}
        />
        {tasks < 2 ? (
          <Stat
            label={t('Темп')}
            value={t('Мало данных')}
            hint={t('Задач: {0}, план {1} ч', tasks, plannedHours)}
          />
        ) : pace ? (
          <Stat
            label={t('Темп')}
            value={text[pace.state]}
            tone={
              pace.state === 'behind' ? 'warning' : pace.state === 'ahead' ? 'success' : 'neutral'
            }
            hint={t('готово {0} ч, по графику {1} ч', doneHours, Math.round(pace.expectedHours))}
          />
        ) : (
          <Stat label={t('Темп')} value="—" hint={t('Появится, когда будут размеры и даты')} />
        )}
      </div>
      {mine && (
        <p className="text-xs text-ink-soft">
          {t(
            'У меня: задач {0}, {1} из {2} ч, готово {3} ч',
            mine.tasks,
            mine.hours,
            SPRINT_CAPACITY_HOURS,
            mine.doneHours,
          )}
        </p>
      )}
    </div>
  );
}

// Главный вопрос планирования: влезает ли неделя в ёмкость команды.
function PlanLine({ sprint }: { sprint: Sprint }) {
  const people = sprint.stats.people.filter((person) => person.id !== 'unassigned');
  const capacity = people.length * SPRINT_CAPACITY_HOURS;
  const planned = sprint.stats.plannedHours;
  const over = planned > capacity;
  // Пустая неделя без людей: считать нечего, строка плана только шумит.
  if (!planned && !capacity) return null;
  return (
    <p className={`text-xs ${over ? 'text-warning-text' : 'text-ink-soft'}`}>
      {!capacity
        ? t('План {0} ч: назначьте исполнителя, чтобы посчитать ёмкость', planned)
        : over
          ? t('План {0} ч при ёмкости {1} ч: не влезает', planned, capacity)
          : t('План {0} из {1} ч, свободно {2} ч', planned, capacity, capacity - planned)}
      {sprint.stats.unsized > 0 ? ` - ${t('в неделе {0} без размера', sprint.stats.unsized)}` : ''}
    </p>
  );
}

// Плановая доля техдолга и багов резервируется заранее. Контроль не блокирует перенос:
// критический инцидент может изменить состав недели, но отклонение остаётся видимым.
function SprintMix({ sprint }: { sprint: Sprint }) {
  const people = sprint.stats.people.filter((person) => person.id !== 'unassigned').length;
  const mix = sprintCapacityMix(sprint.stats, people * SPRINT_CAPACITY_HOURS);
  if (!mix) {
    if (!sprint.stats.unclassified) return null;
    return (
      <section
        aria-label={t('Распределение ёмкости 70/30')}
        className="space-y-2 rounded-ui border border-line bg-surface p-3"
      >
        <h3 className="text-sm font-bold text-ink">{t('Распределение ёмкости 70/30')}</h3>
        <p role="status" className="text-xs text-warning-text">
          {t(
            'Задач без типа: {0}, часы: {1} ч',
            sprint.stats.unclassified,
            sprint.stats.unclassifiedHours,
          )}
        </p>
      </section>
    );
  }
  const messages = mix.issues.map((issue) => {
    if (issue === 'unclassified')
      return t('Задач без типа: {0}, часы: {1} ч', mix.unclassified, mix.unclassifiedHours);
    if (issue === 'feature-under')
      return t(
        'Продуктовых задач меньше доли: {0} при цели {1} ч',
        mix.featureHours,
        mix.featureTarget,
      );
    if (issue === 'technical-reserve')
      return t(
        'Резерв техдолга и багов не заполнен: {0} из {1} ч',
        mix.technicalHours,
        mix.technicalTarget,
      );
    if (issue === 'feature-over')
      return t(
        'Продуктовых задач больше доли: {0} при цели {1} ч',
        mix.featureHours,
        mix.featureTarget,
      );
    return t(
      'Технических задач больше резерва: {0} при цели {1} ч',
      mix.technicalHours,
      mix.technicalTarget,
    );
  });
  return (
    <section
      aria-label={t('Распределение ёмкости 70/30')}
      className="rounded-ui border border-line bg-surface px-3 py-2"
    >
      {/* Свёрнуто: полосы и пояснение отодвигали доску недели за первый экран. */}
      <details>
        <summary className="cursor-pointer text-sm">
          <h3 className="inline font-bold text-ink">{t('Распределение ёмкости 70/30')}</h3>{' '}
          <span
            className={`text-xs tabular-nums ${mix.issues.length ? 'text-warning-text' : 'text-ink-soft'}`}
          >
            {t(
              'Продукт {0} из {1} ч, техдолг и баги {2} из {3} ч',
              mix.featureHours,
              mix.featureTarget,
              mix.technicalHours,
              mix.technicalTarget,
            )}
          </span>
        </summary>
        <div className="mt-2 space-y-2">
          <p className="text-xs text-ink-soft">{t('Ёмкость команды: {0} ч', mix.capacityHours)}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                <span className="font-medium text-ink">{t('Продуктовые задачи')}</span>
                <span className="text-ink-soft tabular-nums">
                  {t('{0} из {1} ч', mix.featureHours, mix.featureTarget)}
                </span>
              </div>
              <Progress
                value={mix.featureHours}
                max={mix.featureTarget}
                label={t('Продуктовые задачи: {0} из {1} ч', mix.featureHours, mix.featureTarget)}
                tone={
                  mix.issues.includes('feature-under') || mix.issues.includes('feature-over')
                    ? 'warning'
                    : 'accent'
                }
                size="sm"
              />
            </div>
            <div className="space-y-1">
              <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                <span className="font-medium text-ink">{t('Техдолг и баги')}</span>
                <span className="text-ink-soft tabular-nums">
                  {t('{0} из {1} ч', mix.technicalHours, mix.technicalTarget)}
                </span>
              </div>
              <Progress
                value={mix.technicalHours}
                max={mix.technicalTarget}
                label={t('Техдолг и баги: {0} из {1} ч', mix.technicalHours, mix.technicalTarget)}
                tone={
                  mix.issues.includes('technical-reserve') || mix.issues.includes('technical-over')
                    ? 'warning'
                    : 'neutral'
                }
                size="sm"
              />
            </div>
          </div>
          <p
            role="status"
            className={`text-xs ${mix.issues.length ? 'text-warning-text' : 'text-success-text'}`}
          >
            {messages.length ? messages.join(' - ') : t('Распределение соответствует 70/30')}
          </p>
        </div>
      </details>
    </section>
  );
}

// Сравнение двух недель по объёму и факту: ПМ спрашивает не «сколько задач», а
// «стало ли больше или меньше, и куда ушло время».
function SprintCompare({ sprints }: { sprints: Sprint[] }) {
  const ordered = [...sprints].sort((a, b) => (b.dateEnd || '').localeCompare(a.dateEnd || ''));
  const [leftId, setLeftId] = useState('');
  const [rightId, setRightId] = useState('');
  if (ordered.length < 2) return null;
  const left = ordered.find((sprint) => sprint.id === leftId) || ordered[1];
  const right = ordered.find((sprint) => sprint.id === rightId) || ordered[0];
  const rows = [
    { label: t('Задачи'), left: left.stats.tasks, right: right.stats.tasks },
    { label: t('Готово задач'), left: left.stats.done, right: right.stats.done },
    { label: t('План'), left: left.stats.plannedHours, right: right.stats.plannedHours },
    { label: t('Сделано'), left: left.stats.doneHours, right: right.stats.doneHours },
  ];
  const options = ordered.map((sprint) => ({ value: sprint.id, label: sprint.name }));
  return (
    <details className="rounded-ui border border-line bg-surface p-3">
      <summary className="cursor-pointer text-sm font-medium text-ink">
        {t('Сравнить недели')}
      </summary>
      <div className="mt-3 space-y-3">
        <div className="grid gap-2 sm:grid-cols-2">
          <SelectField
            label={t('Неделя A')}
            variant="boxed"
            value={left.id}
            onChange={(event) => setLeftId(event.target.value)}
            options={options}
          />
          <SelectField
            label={t('Неделя B')}
            variant="boxed"
            value={right.id}
            onChange={(event) => setRightId(event.target.value)}
            options={options}
          />
        </div>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-xs uppercase tracking-widest text-ink-faint">
              <th className="py-1 text-left font-bold">{t('Показатель')}</th>
              <th className="max-w-24 truncate py-1 text-right font-bold" title={left.name}>
                {left.name}
              </th>
              <th className="max-w-24 truncate py-1 text-right font-bold" title={right.name}>
                {right.name}
              </th>
              <th className="py-1 text-right font-bold">{t('Разница')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const delta = row.right - row.left;
              return (
                <tr key={row.label} className="border-t border-line">
                  <td className="py-1 text-ink-soft">{row.label}</td>
                  <td className="py-1 text-right tabular-nums">{round(row.left)}</td>
                  <td className="py-1 text-right tabular-nums">{round(row.right)}</td>
                  <td className="py-1 text-right tabular-nums">
                    {delta > 0 ? '+' : ''}
                    {round(delta)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="text-xs text-ink-soft">
          {t('Часы считаются по размерам задач, у завершённых недель по замороженной карте.')}
        </p>
      </div>
    </details>
  );
}

// Завершённая неделя в истории: сводка в шапке карточки, прогресс и задачи внутри.
// История должна читаться как лента итогов, а не как сырой перечень строк.
function SprintHistoryCard({
  sprint,
  allSprints,
  busy,
  onReopen,
  onCarry,
  onOpen,
}: {
  sprint: Sprint;
  allSprints: Sprint[];
  busy: boolean;
  onReopen: (sprint: Sprint) => void;
  onCarry: (sprint: Sprint, taskIds: string[], targetId: string) => void;
  onOpen: (taskId: string) => void;
}) {
  const carryTargets = allSprints.filter(
    (item) => item.status !== 'completed' && item.id !== sprint.id,
  );
  const carryTasks = sprint.tasks.filter(
    (task) => !task.done && !task.carriedTo && !task.currentDone,
  );
  const [carryTarget, setCarryTarget] = useState('');
  const resolvedTarget = carryTarget || carryTargets[0]?.id || '';
  const canManage = sprint.canManage === true;
  const taskLabel = t('Задачи: {0} из {1}', sprint.stats.done, sprint.stats.tasks);
  const hoursLabel = t(
    'Часы: {0} из {1}',
    round(sprint.stats.doneHours),
    round(sprint.stats.plannedHours),
  );
  const tasksDone = sprint.stats.tasks > 0 && sprint.stats.done >= sprint.stats.tasks;
  const hoursDone =
    sprint.stats.plannedHours > 0 && sprint.stats.doneHours >= sprint.stats.plannedHours;
  return (
    <details className="group rounded-ui border border-line bg-surface p-3">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 [&::-webkit-details-marker]:hidden">
        <ChevronDown
          className="h-4 w-4 shrink-0 text-ink-faint transition-transform group-open:rotate-180"
          aria-hidden="true"
        />
        <span className="min-w-0 flex-1 font-bold text-ink truncate text-sm">{sprint.name}</span>
        <div className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 pl-6 sm:w-auto sm:pl-0">
          <Badge tone="success" dot>
            {statusLabel().completed}
          </Badge>
          {range(sprint) && <span className="text-xs text-ink-soft">{range(sprint)}</span>}
          <span className="text-xs tabular-nums text-ink-faint">{taskLabel}</span>
        </div>
      </summary>
      <div className="mt-3 space-y-3 border-t border-line pt-3">
        <div className="grid gap-2 sm:grid-cols-2">
          <div>
            <p className="mb-1 text-xs text-ink-soft">{taskLabel}</p>
            <Progress
              value={sprint.stats.done}
              max={sprint.stats.tasks}
              label={taskLabel}
              showValue
              size="sm"
              tone={tasksDone ? 'success' : 'accent'}
            />
          </div>
          <div>
            <p className="mb-1 text-xs text-ink-soft">{hoursLabel}</p>
            <Progress
              value={sprint.stats.doneHours}
              max={sprint.stats.plannedHours}
              label={hoursLabel}
              showValue
              size="sm"
              tone={hoursDone ? 'success' : 'accent'}
            />
          </div>
        </div>
        {sprint.goal && (
          <p className="text-sm text-ink-soft">
            <span className="font-bold text-ink">{t('Цель недели')}: </span>
            {sprint.goal}
          </p>
        )}
        {sprint.result && (
          <p className="rounded-ui bg-canvas p-2 text-sm text-ink">
            {t('Итог: {0}', sprint.result)}
          </p>
        )}
        {sprint.tasks.length > 0 && (
          <ul className="max-h-64 space-y-1 overflow-y-auto">
            {sprint.tasks.map((task) => (
              <li key={task.id}>
                <button
                  type="button"
                  onClick={() => onOpen(task.id)}
                  className="flex w-full items-center gap-2 rounded-ui px-2 py-1.5 text-left text-sm hover:bg-surface-2"
                >
                  {task.done ? (
                    <CircleCheck
                      className="h-4 w-4 shrink-0 text-success-text"
                      aria-hidden="true"
                    />
                  ) : (
                    <span
                      className="h-4 w-4 shrink-0 rounded-full border border-line-control"
                      aria-hidden="true"
                    />
                  )}
                  <span className="min-w-0 flex-1">
                    <span
                      className={cn(
                        'block truncate',
                        task.done ? 'text-ink-soft line-through' : 'text-ink',
                      )}
                    >
                      {taskTitle(task)}
                    </span>
                    {task.carriedTo && (
                      <span className="block truncate text-whisper text-ink-soft">
                        {t(
                          'Перенесена в «{0}»',
                          task.carriedTo === 'backlog'
                            ? t('Бэклог')
                            : allSprints.find((item) => item.id === task.carriedTo)?.name ||
                                `#${task.carriedTo}`,
                        )}
                      </span>
                    )}
                  </span>
                  {task.size ? (
                    <Chip size="sm" className="w-20 shrink-0 justify-center">
                      {task.size === 'XL' ? 'XL' : `${task.size} - ${hours(task.sizeHours)}`}
                    </Chip>
                  ) : (
                    // Фиксированные колонки размера и исполнителя: с автошириной
                    // левый край чипа зависел от длины имени в той же строке.
                    <span className="w-20 shrink-0" aria-hidden="true" />
                  )}
                  {task.responsibleName ? (
                    <span className="hidden w-44 shrink-0 truncate text-xs text-ink-faint sm:inline-block">
                      {task.responsibleName}
                    </span>
                  ) : (
                    <span className="hidden w-44 shrink-0 sm:inline-block" aria-hidden="true" />
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-2">
          {carryTasks.length > 0 && carryTargets.length > 0 && (
            <>
              <span className="text-xs text-ink-soft">{t('Куда перенести:')}</span>
              <SelectField
                size="sm"
                className="w-44"
                aria-label={t('Куда перенести незакрытые недели «{0}»', sprint.name)}
                value={resolvedTarget}
                options={carryTargets.map((item) => ({
                  value: item.id,
                  label: item.name,
                }))}
                onChange={(event) => setCarryTarget(event.target.value)}
              />
              <Button
                size="sm"
                variant="secondary"
                disabled={busy || !resolvedTarget}
                onClick={() =>
                  onCarry(
                    sprint,
                    carryTasks.map((task) => task.id),
                    resolvedTarget,
                  )
                }
              >
                {t('Перенести незакрытые ({0})', carryTasks.length)}
              </Button>
            </>
          )}
          <Button
            size="sm"
            variant="quiet"
            disabled={busy || !canManage}
            title={canManage ? undefined : t('Управлять неделей может только администратор')}
            onClick={() => onReopen(sprint)}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            {t('Вернуть из завершённых')}
          </Button>
        </div>
      </div>
    </details>
  );
}

function Capacity({
  stats,
  started = true,
  selectedId,
  onSelect,
  users,
}: {
  stats: SprintStats;
  started?: boolean;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Имя человека из справочника: в зеркале его может не быть, и тогда было «#12». */
  users: Array<{ id: string; name: string }>;
}) {
  // Имя берём из справочника портала: в зеркале фамилия могла остаться старой,
  // и тогда один человек был «Максим Максищев» в строке и «Мясищев» в итоге.
  const nameOf = (person: SprintStats['people'][number]) =>
    users.find((user) => user.id === person.id)?.name || person.name;
  const unassigned = stats.people.find((person) => person.id === 'unassigned');
  const assigned = stats.people.filter((person) => person.id !== 'unassigned');
  const assignedIds = new Set(assigned.map((person) => person.id));
  const outside = users.filter((user) => !assignedIds.has(user.id));
  const overloaded = assigned.filter((person) => person.overloaded).length;
  // Ёмкость по умолчанию свёрнута на любом экране: доска должна начинаться на первом экране.
  const [open, setOpen] = useState(false);
  return (
    <section
      aria-label={t('Ёмкость недели')}
      className="space-y-2 rounded-ui border border-line bg-surface px-3 py-2"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-bold text-ink">
          {open ? t('Ёмкость по людям') : t('Ёмкость')}
        </h3>
        <span className="text-xs text-ink-soft max-sm:hidden">
          {t('Лимит: {0} ч на человека', SPRINT_CAPACITY_HOURS)}
        </span>
        <Button
          size="sm"
          variant="quiet"
          className={overloaded && !open ? 'ml-auto text-warning-text' : 'ml-auto'}
          aria-expanded={open}
          onClick={() => setOpen((current) => !current)}
        >
          {open
            ? t('Свернуть')
            : overloaded
              ? t('Перегруз: {0}', overloaded)
              : assigned.length === 1
                ? t(
                    '{0}: свободно {1} ч',
                    nameOf(assigned[0]),
                    round(Math.max(0, SPRINT_CAPACITY_HOURS - assigned[0].hours)),
                  )
                : t(
                    '{0} чел., свободно {1} ч',
                    assigned.length,
                    round(
                      assigned.reduce(
                        (sum, person) => sum + Math.max(0, SPRINT_CAPACITY_HOURS - person.hours),
                        0,
                      ),
                    ),
                  )}
        </Button>
      </div>
      {unassigned && (
        <p role="status" className="rounded-ui bg-warning/10 px-2 py-1 text-xs text-warning-text">
          {t(
            'Без исполнителя: задач {0}, часов {1}. Ёмкость проверить нельзя.',
            unassigned.tasks,
            unassigned.hours,
          )}
        </p>
      )}
      {open && (
        <div className="space-y-2">
          {stats.people.length ? (
            <ul aria-label={t('Ёмкость по людям')} className="flex flex-wrap gap-2">
              {stats.people.map((person) =>
                person.id === 'unassigned' ? null : (
                  <li key={person.id}>
                    <button
                      type="button"
                      aria-pressed={selectedId === person.id}
                      title={t('Показать только задачи человека')}
                      onClick={() => onSelect(selectedId === person.id ? null : person.id)}
                      className={`rounded-ui border bg-surface px-2.5 py-1.5 text-left text-xs ${
                        person.overloaded
                          ? 'border-danger-text/40 bg-danger/10 text-danger-text'
                          : 'border-line-control text-ink'
                      } ${selectedId === person.id ? 'ring-2 ring-accent' : 'hover:bg-canvas'}`}
                    >
                      <Avatar
                        name={nameOf(person)}
                        size="xs"
                        className="mr-1.5 inline-flex align-middle"
                      />
                      <span className="font-medium">{nameOf(person)}</span>:{' '}
                      <span className="whitespace-nowrap">
                        {hours(person.hours)} / {hours(SPRINT_CAPACITY_HOURS)}
                      </span>
                      {started && (
                        <>
                          ,{' '}
                          <span className="whitespace-nowrap">
                            {t('готово {0} ч', person.doneHours)}
                          </span>
                        </>
                      )}
                      {person.overloaded && (
                        <span className="ml-1 block font-bold sm:inline">
                          {t('Перегрузка: +{0} ч', round(person.hours - SPRINT_CAPACITY_HOURS))}
                        </span>
                      )}
                    </button>
                  </li>
                ),
              )}
            </ul>
          ) : null}
          <p className="text-xs text-ink-faint">
            {t('Ёмкость считается по людям, у которых есть задачи в неделе')}
          </p>
          {outside.length > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer text-ink-soft">
                {t(
                  'Вне недели: {0} чел., до {1} ч у каждого',
                  outside.length,
                  SPRINT_CAPACITY_HOURS,
                )}
              </summary>
              <p className="mt-1 text-ink-faint">
                {outside
                  .slice(0, 12)
                  .map((user) => user.name)
                  .join(', ')}
                {outside.length > 12 ? ` ${t('и ещё {0}', outside.length - 12)}` : ''}
              </p>
            </details>
          )}
          {assigned.length > 0 && (
            <p className="text-xs text-ink-soft">
              {t(
                'Свободно: {0}',
                assigned
                  .map(
                    (person) =>
                      `${nameOf(person)} ${round(Math.max(0, SPRINT_CAPACITY_HOURS - person.hours))} ${t('ч')}`,
                  )
                  .join(', '),
              )}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

type SprintTaskCardProps = {
  task: SprintTask;
  place: string;
  sprints: Sprint[];
  users: Array<{ id: string; name: string }>;
  sizeHours: SizeHours;
  activeSprintId?: string;
  busy: boolean;
  dragging: boolean;
  onOpen: (task: SprintTask) => void;
  onSize: (task: SprintTask, size: TaskSize | '') => void;
  onAssignee: (task: SprintTask, userId: string) => void;
  onDeadline: (task: SprintTask, day: string) => void;
  onMeta: (task: SprintTask, kind: 'prio' | 'type', value: string) => void;
  onProject: (task: SprintTask, projectId: string) => void;
  projects: { id: string; name: string }[];
  onMove: (task: SprintTask, to: string) => void;
  onStatus: (task: SprintTask, status: string) => void;
  onDragStart: (event: React.DragEvent, taskId: string) => void;
  onDragEnd: () => void;
  selected?: boolean;
  onSelect?: (task: SprintTask, checked: boolean) => void;
  /** Строка таблицы бэклога; на телефоне таблица не помещается, там карточка. */
  asRow?: boolean;
  /** На узком экране у селектов нет шапки таблицы: подписываем поля. */
  showFieldLabels?: boolean;
};

const CARD_HANDLERS: Array<keyof SprintTaskCardProps> = [
  'onOpen',
  'onSize',
  'onAssignee',
  'onDeadline',
  'onMeta',
  'onProject',
  'onMove',
  'onStatus',
  'onDragStart',
  'onDragEnd',
  'onSelect',
];

// Своё сравнение: правка одной задачи пересобирает массивы доски, но сами задачи и меню
// переноса не меняются. Без него memo пропускал бы мимо себя каждую правку.
function sameTaskCard(prev: SprintTaskCardProps, next: SprintTaskCardProps) {
  if (
    prev.task !== next.task ||
    prev.place !== next.place ||
    prev.busy !== next.busy ||
    prev.dragging !== next.dragging ||
    prev.selected !== next.selected ||
    prev.activeSprintId !== next.activeSprintId ||
    prev.showFieldLabels !== next.showFieldLabels ||
    prev.users !== next.users ||
    prev.projects !== next.projects
  )
    return false;
  if (CARD_HANDLERS.some((key) => prev[key] !== next[key])) return false;
  if (prev.sprints === next.sprints) return true;
  if (prev.sprints.length !== next.sprints.length) return false;
  return prev.sprints.every((sprint, index) => {
    const other = next.sprints[index];
    return sprint.id === other.id && sprint.status === other.status && sprint.name === other.name;
  });
}

// Карточка мемоизируется: при перетаскивании и переключении размера перерисовывается только
// она одна, а не весь бэклог на пару сотен строк. Поэтому обработчики приходят снаружи
// стабильными функциями, задача передаётся им аргументом, а не замыканием.
// В узком поле карточки помещается «Фамилия И.», а полное имя остаётся в списке и в title.
function shortPersonName(name: string) {
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? `${parts[parts.length - 1]} ${parts[0][0]}.` : name;
}

const SprintTaskCard = memo(function SprintTaskCard({
  task,
  place,
  sprints,
  users,
  sizeHours,
  activeSprintId,
  busy,
  dragging,
  onOpen,
  onSize,
  onAssignee,
  onDeadline,
  onMeta,
  onProject,
  projects,
  onMove,
  onStatus,
  onDragStart,
  onDragEnd,
  selected,
  onSelect,
  asRow = false,
  showFieldLabels = false,
}: SprintTaskCardProps) {
  const targets = [
    { value: 'backlog', label: t('Бэклог') },
    ...sprints
      .filter((sprint) => sprint.status !== 'completed')
      // «Неделя 07.12–13.12» не влезает в узкий селект карточки; даты остаются.
      .map((sprint) => ({ value: sprint.id, label: sprint.name.replace(/^Неделя\s+/i, '') })),
  ];
  if (place === 'backlog' && asRow) {
    // Бэклог это таблица, как «Все задачи»: те же ячейки, границы и шапка.
    const cell = 'border-b border-line px-2 py-1 align-middle text-xs';
    return (
      <tr
        data-task-id={task.id}
        draggable={!busy}
        onDragStart={(event) => onDragStart(event as unknown as React.DragEvent, task.id)}
        onDragEnd={onDragEnd}
        className={`group/row hover:bg-surface ${dragging ? 'opacity-40' : ''}`}
      >
        <td className={`${cell} sticky left-0 z-10 bg-canvas pl-3 group-hover/row:bg-surface`}>
          {onSelect && (
            <Checkbox
              ariaLabel={t('Выбрать задачу {0}', task.title)}
              checked={!!selected}
              disabled={busy}
              onChange={(event) => onSelect(task, event.target.checked)}
            />
          )}
        </td>
        <td
          className={`${cell} sticky left-12 z-10 border-r border-line bg-canvas group-hover/row:bg-surface`}
        >
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => onOpen(task)}
              onPointerEnter={prefetchTaskModal}
              onFocus={prefetchTaskModal}
              className="line-clamp-2 min-w-0 text-left text-sm text-ink hover:underline"
              title={taskTitle(task)}
            >
              {taskTitle(task)}
            </button>
            {task.size && !asRow && (
              <Badge tone={task.size === 'XL' ? 'warning' : 'neutral'} className="shrink-0">
                {task.size === 'XL' ? t('XL: разбейте') : `${task.size} (${hours(task.sizeHours)})`}
              </Badge>
            )}
          </div>
          <p className="truncate text-xs text-ink-soft" title={task.projectName}>
            {task.projectName || t('Без проекта')}
          </p>
          {task.size === 'XL' && (
            <p className="text-xs text-warning-text">
              {t('Слишком большая: разбейте задачу, в неделю она не попадёт.')}
            </p>
          )}
        </td>
        <td className={cell}>
          <SelectField
            size="sm"
            variant="underline"
            aria-label={t('Приоритет задачи {0}', task.title)}
            value={task.prio || ''}
            disabled={busy}
            options={prioOptions()}
            onChange={(event) => onMeta(task, 'prio', event.target.value)}
          />
        </td>
        <td className={cell}>
          <SelectField
            size="sm"
            variant="underline"
            aria-label={t('Тип задачи {0}', task.title)}
            value={task.kind || ''}
            disabled={busy}
            options={kindOptions()}
            onChange={(event) => onMeta(task, 'type', event.target.value)}
          />
        </td>
        <td className={cell}>
          <div className="flex min-w-0 items-center gap-2">
            {!asRow && task.responsibleName && <Avatar name={task.responsibleName} size="xs" />}
            {/* min-w-0: длинное имя иначе растягивало селект поверх колонки «Срок». */}
            <div className="min-w-0 flex-1">
              <SelectField
                size="sm"
                variant="underline"
                aria-label={t('Исполнитель задачи {0}', task.title)}
                title={task.responsibleName}
                value={task.responsibleId}
                disabled={busy}
                options={[
                  { value: '', label: '—' },
                  ...users.map((user) => ({
                    value: user.id,
                    label: user.name,
                    display: shortPersonName(user.name),
                  })),
                ]}
                onChange={(event) => onAssignee(task, event.target.value)}
              />
            </div>
          </div>
        </td>
        <td className={cell}>
          {/* Срок правится прямо в строке: набрать дату или выбрать в календаре. */}
          <DateField
            size="sm"
            aria-label={t('Срок задачи {0}', task.title)}
            value={task.deadline ? task.deadline.slice(0, 10) : ''}
            disabled={busy}
            placeholder={t('Без срока')}
            onChange={(day) => {
              if (day !== (task.deadline ? task.deadline.slice(0, 10) : '')) onDeadline(task, day);
            }}
          />
        </td>
        <td className={cell}>
          {/* Размер это тег задачи, а не настройка экрана: выпадашка читается ровнее
              переключалки и не распирает узкую колонку. Пустое значение снимает размер. */}
          <SelectField
            size="sm"
            variant="underline"
            aria-label={t('Размер задачи {0}', task.title)}
            value={task.size || ''}
            disabled={busy}
            // XL это пометка «слишком большая»: ставить её можно, пока задача в бэклоге.
            options={sizeOptions(TASK_SIZES, sizeHours)}
            onChange={(event) => onSize(task, event.target.value as TaskSize | '')}
          />
        </td>
        <td className={`${cell} pr-6`}>
          <SelectField
            size="sm"
            variant="underline"
            aria-label={t('Неделя задачи {0}', task.title)}
            value={place}
            disabled={busy || task.size === 'XL'}
            title={
              task.size === 'XL' ? t('XL в неделю не попадает: сначала разбейте задачу') : undefined
            }
            options={targets}
            onChange={(event) => onMove(task, event.target.value)}
          />
        </td>
      </tr>
    );
  }
  return (
    <article
      data-task-id={task.id}
      draggable={!busy}
      onDragStart={(event) => onDragStart(event, task.id)}
      onDragEnd={onDragEnd}
      className={`space-y-2 rounded-ui border border-transparent bg-surface p-3 shadow-rest hover:border-line-strong hover:shadow-lift ${
        dragging ? 'opacity-40 rotate-1' : ''
      }`}
    >
      <div className="flex items-start gap-2">
        {onSelect && (
          <Checkbox
            ariaLabel={t('Выбрать задачу {0}', task.title)}
            checked={!!selected}
            disabled={busy}
            onChange={(event) => onSelect(task, event.target.checked)}
          />
        )}
        <GripVertical
          size={14}
          strokeWidth={1.7}
          className="mt-0.5 shrink-0 text-ink-faint"
          aria-hidden
        />
        <button
          type="button"
          onClick={() => onOpen(task)}
          onPointerEnter={prefetchTaskModal}
          onFocus={prefetchTaskModal}
          className={`min-w-0 flex-1 text-left text-sm font-medium leading-snug text-ink hover:underline ${
            task.done ? 'line-through' : ''
          }`}
        >
          {taskTitle(task)}
        </button>
        {task.size && (
          <Badge tone={task.size === 'XL' ? 'warning' : 'neutral'} className="shrink-0">
            {task.size === 'XL' ? t('XL: разбейте') : `${task.size} (${hours(task.sizeHours)})`}
          </Badge>
        )}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-ink-soft">
        <span className="min-w-0 max-w-[60%] truncate" title={task.projectName}>
          {task.projectName || t('Без проекта')}
        </span>
        <TaskTypePriority prio={task.prio} kind={task.kind} />
        <span>{task.deadline ? portalDay(task.deadline) : t('Без срока')}</span>
      </div>
      <div className="grid grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] gap-2">
        <SelectField
          size="sm"
          className="min-w-0"
          label={showFieldLabels ? t('Размер') : undefined}
          aria-label={t('Размер задачи {0}', task.title)}
          value={task.size || ''}
          disabled={busy}
          // XL в спринте нет: это пометка «разбейте», её ставят только в бэклоге.
          // Часы размера уже стоят чипом в заголовке, в узком поле оставляем букву.
          options={sizeOptions(place === 'backlog' ? TASK_SIZES : SPRINT_SIZES, sizeHours).map(
            (option) => ({ ...option, display: option.value || '—' }),
          )}
          onChange={(event) => onSize(task, event.target.value as TaskSize | '')}
        />
        <SelectField
          size="sm"
          className="min-w-0"
          label={showFieldLabels ? t('Исполнитель') : undefined}
          aria-label={t('Исполнитель задачи {0}', task.title)}
          title={task.responsibleName}
          value={task.responsibleId}
          disabled={busy}
          options={[
            { value: '', label: '—' },
            ...users.map((user) => ({
              value: user.id,
              label: user.name,
              display: shortPersonName(user.name),
            })),
          ]}
          onChange={(event) => onAssignee(task, event.target.value)}
        />
        {activeSprintId === place && (
          <SelectField
            size="sm"
            className="min-w-0"
            label={showFieldLabels ? t('Статус') : undefined}
            aria-label={t('Статус задачи {0}', task.title)}
            value={taskStatus(task.status)}
            disabled={busy}
            options={taskStatusOptions()}
            onChange={(event) => onStatus(task, event.target.value)}
          />
        )}
        <SelectField
          size="sm"
          className={activeSprintId === place ? 'min-w-0' : 'col-span-2 min-w-0'}
          label={showFieldLabels ? t('Неделя') : undefined}
          aria-label={t('Неделя задачи {0}', task.title)}
          value={place}
          disabled={busy || task.size === 'XL'}
          title={
            task.size === 'XL' ? t('XL в неделю не попадает: сначала разбейте задачу') : undefined
          }
          options={targets}
          onChange={(event) => onMove(task, event.target.value)}
        />
      </div>
      {task.size === 'XL' && (
        <p className="text-xs text-warning-text">
          {t('Слишком большая: разбейте задачу, в неделю она не попадёт.')}
        </p>
      )}
    </article>
  );
}, sameTaskCard);

// Таблица бэклога с сайдбаром не помещается уже на планшете, поэтому порог выше телефонного.
function useNarrowScreen() {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const query = window.matchMedia('(max-width: 1023px)');
    const apply = () => setNarrow(query.matches);
    apply();
    query.addEventListener('change', apply);
    return () => query.removeEventListener('change', apply);
  }, []);
  return narrow;
}

// Таблица бэклога (min-width 70rem = 1120px) помещается в контент без скролла
// только при окне от 1440px (с сайдбаром 16rem). На планшетах и ноутбуках уже
// рисуем карточки, иначе колонки «Приоритет» и «Тип» сливались в одно слово.
function useBacklogCards() {
  const [cards, setCards] = useState(false);
  useEffect(() => {
    const query = window.matchMedia('(max-width: 1439px)');
    const apply = () => setCards(query.matches);
    apply();
    query.addEventListener('change', apply);
    return () => query.removeEventListener('change', apply);
  }, []);
  return cards;
}

// Первая порция и шаг «Показать ещё» общие с серверным рендером.
const BACKLOG_PAGE = SPRINT_BACKLOG_PAGE;

type SprintTab = 'week' | 'plan' | 'backlog' | 'history';
const sprintTabs = (completedCount = 0): Array<{ id: SprintTab; label: string }> => [
  { id: 'week', label: t('Неделя') },
  { id: 'plan', label: t('Планировать') },
  { id: 'backlog', label: t('Бэклог') },
  // Число завершённых недель в подписи: иначе во вкладку «История» не заглядывают,
  // пока не попробуют угадать, что там вообще что-то есть.
  { id: 'history', label: completedCount ? `${t('История')} (${completedCount})` : t('История') },
];
const sprintTabFromUrl = (value: string | null): SprintTab =>
  value === 'plan' || value === 'backlog' || value === 'history' ? value : 'week';

/** Недельные спринты на тегах Битрикса: активная доска, план, история и бэклог. */
export default function ProjectSprints({
  initialBoard = null,
}: {
  initialBoard?: SprintBoard | null;
}) {
  const toasts = useTaskToasts();
  const searchParams = useSearchParams();
  const urlTab = searchParams.get('tab');
  const urlWeek = searchParams.get('week');
  const tab = sprintTabFromUrl(urlTab);
  const isMobile = useNarrowScreen();
  const backlogCards = useBacklogCards();
  const confirm = useConfirm();
  const tasksVersion = useKanbanStore((state) => state.tasksVersion);
  const users = useKanbanStore((state) => state.users);
  const storeProjects = useKanbanStore((state) => state.projects);
  const projectChoices = useMemo(
    () =>
      storeProjects
        .filter((project) => !project.isArchived)
        .map((project) => ({ id: String(project.id), name: project.name })),
    [storeProjects],
  );
  const currentUser = useKanbanStore((state) => state.currentUser);
  const [board, setBoard] = useState<SprintBoard | null>(initialBoard);
  // Обработчики карточек стабильны (иначе memo не работает), поэтому доску они читают из ref,
  // а не из замыкания рендера. commit держит ref и состояние в одном шаге.
  const boardRef = useRef<SprintBoard | null>(initialBoard);
  const lastInitialBoard = useRef(initialBoard);
  const boardScrollRef = useRef<HTMLDivElement | null>(null);
  // Пейджер статусов недели на телефоне: активный чип по позиции скролла.
  const [sprintStatusIdx, setSprintStatusIdx] = useState(0);
  const [sprintDayView, setSprintDayView] = useState(false);
  const syncSprintStatusIdx = () => {
    const container = boardScrollRef.current;
    if (!container) return;
    const cols = [...container.querySelectorAll<HTMLElement>('[data-sprint-status]')];
    if (!cols.length) return;
    const base = container.getBoundingClientRect().left;
    let best = 0;
    let bestDist = Infinity;
    cols.forEach((el, index) => {
      const dist = Math.abs(el.getBoundingClientRect().left - base);
      if (dist < bestDist) {
        bestDist = dist;
        best = index;
      }
    });
    setSprintStatusIdx(best);
  };
  const scrollToSprintStatus = (status: string) => {
    const container = boardScrollRef.current;
    const column = container?.querySelector<HTMLElement>(
      `[data-sprint-status="${CSS.escape(status)}"]`,
    );
    if (!container || !column) return;
    const target =
      container.scrollLeft +
      (column.getBoundingClientRect().left - container.getBoundingClientRect().left);
    container.scrollTo({ left: Math.max(0, target), behavior: 'smooth' });
  };
  const commit = useCallback((next: SprintBoard | null) => {
    boardRef.current = next;
    setBoard(next);
  }, []);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  // Занят не весь экран, а одна карточка: пока портал пишет теги, остальные задачи живут.
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<Sprint | null>(null);
  const [createError, setCreateError] = useState('');
  const [carrySelected, setCarrySelected] = useState<Set<string>>(() => new Set());
  const [weekFilters, setWeekFilters] = useState<FilterValues>(EMPTY_FILTERS);
  const [backlogFilters, setBacklogFilters] = useState<FilterValues>(EMPTY_FILTERS);
  const [backlogLimit, setBacklogLimit] = useState(BACKLOG_PAGE);
  const [search, setSearch] = useState('');
  const [groupBy, setGroupBy] = useState<'none' | 'project' | 'assignee'>('none');
  const [sort, setSort] = useState<BacklogSort>(savedSort);
  const [selectedRaw, setSelected] = useState<Set<string>>(new Set());
  // Задача могла уйти из бэклога, пока её держали выбранной: пачка не должна трогать чужое.
  const selected = useMemo(() => {
    if (!board) return selectedRaw;
    const ids = new Set(board.backlog.map((task) => task.id));
    return [...selectedRaw].every((id) => ids.has(id))
      ? selectedRaw
      : new Set([...selectedRaw].filter((id) => ids.has(id)));
  }, [board, selectedRaw]);
  const shownId = urlWeek;
  const [name, setName] = useState('');
  const [goal, setGoal] = useState('');
  const [responsibleId, setResponsibleId] = useState('');
  const [dateStart, setDateStart] = useState('');
  const [dateEnd, setDateEnd] = useState('');
  const createRequestId = useRef('');
  const [completing, setCompleting] = useState<Sprint | null>(null);
  const [completionResult, setCompletionResult] = useState('');
  const [completionError, setCompletionError] = useState('');
  const [returnToWeek, setReturnToWeek] = useState(false);
  // Новая задача сразу в неделю: создаём в проекте и переносим в показанный спринт.
  const [addOpen, setAddOpen] = useState(false);
  const [addTitle, setAddTitle] = useState('');
  const [addProject, setAddProject] = useState('');
  const [addAssignee, setAddAssignee] = useState('');
  const [addSize, setAddSize] = useState('S');
  const [adding, setAdding] = useState(false);
  const [destinations, setDestinations] = useState<Record<string, string>>({});
  // Без списка известных задач карточка при первом открытии ждала задачу из портала: отсюда
  // подвисание на первом клике и мгновенное открытие всех следующих (они уже в сторе).
  const knownTasks = useMemo(
    () =>
      board
        ? [...board.backlog, ...board.sprints.flatMap((sprint) => sprint.tasks)].map(toBxTask)
        : [],
    [board],
  );
  const { open, modal } = useTaskModal(knownTasks);
  const request = useRef<AbortController | null>(null);
  const mutationSeq = useRef(0);
  const activeMutations = useRef(0);

  const load = useCallback(
    async (force = false) => {
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      const startedAt = mutationSeq.current;
      const startedDuringMutation = activeMutations.current > 0;
      const isCurrent = () =>
        force ||
        (!startedDuringMutation &&
          startedAt === mutationSeq.current &&
          activeMutations.current === 0);
      // Длинный холодный ACL в /api/sprints раньше держал спиннер минутами:
      // по таймауту показываем ошибку с повтором, а не вечную загрузку.
      let timedOut = false;
      const timer = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, 90_000);
      try {
        const response = await fetch('/api/sprints', { signal: controller.signal });
        if (!response.ok) throw new Error(`HTTP_${response.status}`);
        const data = (await response.json()) as SprintBoard;
        if (!controller.signal.aborted && isCurrent()) {
          commit(data);
          setFailed(false);
        }
      } catch {
        if ((!controller.signal.aborted || timedOut) && isCurrent()) setFailed(true);
      } finally {
        window.clearTimeout(timer);
      }
    },
    [commit],
  );

  // Сервер отдал первые 20 строк. Полный бэклог нужен для поиска, сортировки и «Показать ещё»,
  // но первый экран не должен ждать его гидратацию.
  const ensureFullBacklog = useCallback(() => {
    if (boardRef.current?.backlogPartial) void load();
  }, [load]);

  // Свой bump после действия не должен перечитывать доску: правку мы уже применили локально.
  // Чужие события (карточка задачи, синк, другой экран) по-прежнему приводят к перечитыванию.
  const lastVersion = useRef(tasksVersion);
  const selfBumps = useRef(0);
  const armSkipReload = useCallback(() => {
    selfBumps.current += 1;
    return useKanbanStore.getState().tasksVersion;
  }, []);
  const disarmSkipReload = useCallback((before: number) => {
    if (useKanbanStore.getState().tasksVersion === before)
      selfBumps.current = Math.max(0, selfBumps.current - 1);
  }, []);
  const bumpSelf = useCallback(() => {
    armSkipReload();
    useKanbanStore.getState().bumpTasksVersion();
  }, [armSkipReload]);

  useEffect(() => {
    // Компьютер получает первую доску в HTML. Телефон, мок-режим и ошибка сервера
    // остаются на клиентском fetch, чтобы экран не зависел от одного пути загрузки.
    if (initialBoard) {
      if (lastInitialBoard.current !== initialBoard) {
        lastInitialBoard.current = initialBoard;
        commit(initialBoard);
      }
      return;
    }
    void load();
    return () => request.current?.abort();
  }, [initialBoard, load, commit]);

  useEffect(() => {
    if (tasksVersion === lastVersion.current) return;
    lastVersion.current = tasksVersion;
    if (selfBumps.current > 0) {
      selfBumps.current -= 1;
      return;
    }
    void load();
  }, [tasksVersion, load]);

  type ActOptions = {
    /** Локальная правка: экран меняется сразу, сеть догоняет её и откатывает при ошибке. */
    optimistic?: (current: SprintBoard) => SprintBoard;
    /** Структурное изменение: проще перечитать доску, чем угадывать результат портала. */
    reload?: boolean;
    /** Держать общие кнопки спринта. Карточка задачи блокируется отдельно. */
    lock?: boolean;
    /** Пачка шлёт свой bump один раз в конце, а не после каждой записи. */
    bump?: boolean;
    /** После успеха показать «Отменить» для правки одной задачи. */
    undoable?: boolean;
    /** Текст успешного тоста вместо общего «Изменение сохранено». */
    successMessage?: string;
    /** Не предлагать повторный POST после уже показанного retry. */
    retry?: boolean;
    /** Ошибку разбирает вызывающий сценарий: создание задачи уже могло пройти. */
    quiet?: boolean;
  };

  const seq = useRef(0);
  const taskSeq = useRef(new Map<string, number>());
  const act = useCallback(
    async (
      body: Record<string, unknown>,
      options: ActOptions = {},
    ): Promise<Record<string, unknown> | null> => {
      const run = (seq.current += 1);
      const taskId = typeof body.taskId === 'string' ? body.taskId : '';
      const taskRun = taskId ? (taskSeq.current.get(taskId) || 0) + 1 : 0;
      if (taskId) taskSeq.current.set(taskId, taskRun);
      mutationSeq.current += 1;
      activeMutations.current += 1;
      // GET, начатый до записи или во время неё, не должен принести старый снимок
      // поверх оптимистичной правки. Свой reload после ответа идёт с force.
      request.current?.abort();
      const snapshot = boardRef.current;
      const beforeTask = snapshot
        ? [...snapshot.backlog, ...snapshot.sprints.flatMap((sprint) => sprint.tasks)].find(
            (item) => item.id === taskId,
          )
        : undefined;
      if (options.optimistic && snapshot) commit(options.optimistic(snapshot));
      const afterTask = taskId ? findTask(taskId) : undefined;
      if (options.lock) setBusy(true);
      try {
        const response = await fetch('/api/sprints', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = await response.json().catch(() => null);
        if (!response.ok)
          throw new Error(data?.message || data?.error || `HTTP_${response.status}`);
        if (options.reload) void load(true);
        else if (options.bump !== false) bumpSelf();
        if (options.undoable && beforeTask && afterTask) {
          const inverse = inverseForAction(body, beforeTask);
          if (inverse)
            toasts.undoable(options.successMessage || t('Изменение сохранено'), async () => {
              const current = findTask(taskId);
              const expected = expectedForAction(inverse, afterTask);
              if (!current || !matchesExpected(current, expected)) {
                await load();
                toasts.failed(t('Задача изменилась, доска обновлена.'));
                return;
              }
              await act(inverse, { reload: true, retry: false });
            });
        }
        return (data || {}) as Record<string, unknown>;
      } catch (error) {
        // Задачу откатываем по её собственной версии: параллельная правка другой
        // задачи не должна оставлять эту визуально изменённой.
        if (snapshot && taskId) {
          if (taskSeq.current.get(taskId) === taskRun) {
            const previous = [
              ...snapshot.backlog,
              ...snapshot.sprints.flatMap((sprint) => sprint.tasks),
            ].find((item) => item.id === taskId);
            if (previous && boardRef.current) commit(restoreBoardTask(boardRef.current, previous));
          }
        } else if (snapshot && run === seq.current) commit(snapshot);
        // Потерянный ответ не доказывает откат: сервер мог применить запись.
        void load(true);
        const canRetry = Boolean(taskId && beforeTask && options.retry !== false);
        const retry = async () => {
          await load();
          const current = findTask(taskId);
          if (current && actionMatches(current, body)) {
            toasts.saved(t('Изменение уже применено'));
            return;
          }
          if (
            !current ||
            !beforeTask ||
            !matchesExpected(current, expectedForAction(body, beforeTask))
          ) {
            toasts.failed(t('Задача изменилась, доска обновлена.'));
            return;
          }
          await act(body, { ...options, retry: false });
        };
        if (!options.quiet)
          toasts.failed(
            t('Не удалось выполнить действие.'),
            error,
            canRetry ? { label: t('Повторить'), onClick: retry } : undefined,
          );
        return null;
      } finally {
        activeMutations.current = Math.max(0, activeMutations.current - 1);
        if (options.lock) setBusy(false);
      }
    },
    [bumpSelf, commit, load, toasts],
  );

  const withPending = useCallback(async (taskId: string, run: () => Promise<void>) => {
    setPending((current) => new Set(current).add(taskId));
    try {
      await run();
    } finally {
      setPending((current) => {
        if (!current.has(taskId)) return current;
        const next = new Set(current);
        next.delete(taskId);
        return next;
      });
    }
  }, []);

  const allTasks = board
    ? [...board.backlog, ...board.sprints.flatMap((sprint) => sprint.tasks)]
    : [];
  // Часы размеров приходят вместе с доской: админ меняет их в настройках.
  const sizeHours = board?.sizeHours || SIZE_HOURS;
  const active = board?.sprints.find((sprint) => sprint.status === 'active');
  const planned = (board?.sprints || [])
    .filter((sprint) => sprint.status === 'planned')
    .sort((a, b) => (a.dateStart || '').localeCompare(b.dateStart || ''));
  const completed = (board?.sprints || [])
    .filter((sprint) => sprint.status === 'completed')
    .sort((a, b) => (b.dateEnd || '').localeCompare(a.dateEnd || ''));
  // Переключаемся между текущей неделей и запланированными заранее.
  const liveSprints = [...(active ? [active] : []), ...planned];
  const shown = liveSprints.find((sprint) => sprint.id === shownId) || liveSprints[0] || null;
  // Сервер уже посчитал право. Ответственный недели больше не управляет её жизненным циклом.
  const canManage = shown?.canManage === true;
  // На телефоне первая колонка «Новая» часто пустая, а работа стоит в «Готово»
  // за краем экрана. Показываем первую колонку, где реально есть задачи.
  useEffect(() => {
    if (!shown || !window.matchMedia('(max-width: 639px)').matches) return;
    const container = boardScrollRef.current;
    if (!container) return;
    const columns = [...container.querySelectorAll<HTMLElement>('[data-sprint-status]')];
    const target = columns.find((column) => column.querySelector('[data-task-id]')) || columns[0];
    if (target) container.scrollLeft = target.offsetLeft - container.offsetLeft - 8;
  }, [shown?.id, shown?.tasks.length, tab]);
  const targets = (board?.sprints || []).filter((sprint) => sprint.status !== 'completed');
  // Самая поздняя неделя: с неё удобно взять цель и ответственного, а не писать заново.
  const previousSprint = [...(board?.sprints || [])].sort((a, b) =>
    (b.dateEnd || '').localeCompare(a.dateEnd || ''),
  )[0];
  // Хвосты берём из последней начатой недели: запланированная следующая ещё пустая,
  // а переносить из неё в себя бессмысленно.
  const carrySource = [...(board?.sprints || [])]
    .filter((sprint) => sprint.status !== 'planned')
    .sort((a, b) => (b.dateEnd || '').localeCompare(a.dateEnd || ''))[0];
  // Уже перенесённые в другую неделю хвосты не предлагаем второй раз.
  const carryTasks = carrySource?.tasks.filter((task) => !task.done && !task.carriedTo) || [];
  const carryOverload = useMemo(() => {
    const people = new Map<string, { name: string; hours: number }>();
    for (const task of carryTasks) {
      if (!carrySelected.has(task.id)) continue;
      const key = task.responsibleId || 'unassigned';
      const current = people.get(key) || {
        name: task.responsibleName || t('Не назначен'),
        hours: 0,
      };
      current.hours += task.sizeHours;
      people.set(key, current);
    }
    return [...people.values()].filter((person) => person.hours > SPRINT_CAPACITY_HOURS);
  }, [carryTasks, carrySelected]);
  const selectTab = useCallback((next: string) => {
    const value = sprintTabFromUrl(next);
    if (value !== 'backlog') setReturnToWeek(false);
    const params = new URLSearchParams(window.location.search);
    if (value === 'week') params.delete('tab');
    else params.set('tab', value);
    const query = params.toString();
    window.history.pushState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
  }, []);
  const selectWeek = useCallback((id: string) => {
    const params = new URLSearchParams(window.location.search);
    params.set('week', id);
    const query = params.toString();
    window.history.pushState(null, '', `${window.location.pathname}?${query}`);
  }, []);

  const projectOptions = [
    ...allTasks.reduce((map, task) => {
      if (task.projectId) map.set(task.projectId, task.projectName || t('Без проекта'));
      return map;
    }, new Map<string, string>()),
  ]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label, 'ru'));
  const setWeekFilter = (key: FilterFieldKey, value: string) => {
    setWeekFilters((current) => ({ ...current, [key]: value }));
  };
  const setBacklogFilter = (key: FilterFieldKey, value: string) => {
    ensureFullBacklog();
    setBacklogFilters((current) => ({ ...current, [key]: value }));
    setBacklogLimit(BACKLOG_PAGE);
  };
  const chosen = (values: FilterValues, key: FilterFieldKey) => splitValues(values[key], 'all');
  // Плашка человека в ёмкости и фильтр «Исполнитель» это одно условие.
  const assigneeChoice = chosen(weekFilters, 'assignee');
  const personFilter =
    assigneeChoice.length === 1 && assigneeChoice[0] !== 'none' ? assigneeChoice[0] : null;
  const setPersonFilter = (id: string | null) => setWeekFilter('assignee', id || 'all');
  const filterFields: FilterField[] = [
    {
      key: 'assignee',
      label: t('Исполнитель'),
      empty: 'all',
      multi: true,
      options: [
        { value: 'none', label: t('Не назначен') },
        ...users.map((user) => ({ value: user.id, label: user.name })),
      ],
    },
    {
      key: 'project',
      label: t('Проект'),
      empty: 'all',
      multi: true,
      options: projectOptions,
    },
    {
      key: 'size',
      label: t('Размер'),
      empty: 'all',
      multi: true,
      options: [
        { value: 'none', label: t('Без размера') },
        ...TASK_SIZES.map((size) => ({ value: size, label: size })),
      ],
    },
    {
      key: 'prio',
      label: t('Приоритет'),
      empty: 'all',
      multi: true,
      options: [
        ...TASK_PRIOS.map((value) => ({ value, label: value })),
        { value: 'none', label: t('Без приоритета') },
      ],
    },
    {
      key: 'deadline',
      label: t('Срок'),
      empty: 'all',
      options: [
        { value: 'has', label: t('Есть срок') },
        { value: 'none', label: t('Без срока') },
      ],
    },
  ];
  const filterPresets: FilterPreset[] = [
    { id: 'mine', label: t('Мои'), values: { assignee: currentUser.id || 'all' } },
    { id: 'unassigned', label: t('Без исполнителя'), values: { assignee: 'none' } },
    { id: 'unsized', label: t('Без размера'), values: { size: 'none' } },
    // На телефоне четыре пресета и фильтр занимают три ряда и съедают первый
    // экран; «Без срока» там доступен полем «Срок» в фильтре.
    ...(isMobile
      ? []
      : [{ id: 'no-deadline', label: t('Без срока'), values: { deadline: 'none' } }]),
  ];
  const presetFor = (values: FilterValues) =>
    filterPresets.find((preset) => {
      const changed = (Object.keys(values) as FilterFieldKey[]).filter(
        (key) => values[key] !== EMPTY_FILTERS[key],
      );
      return (
        changed.length === Object.keys(preset.values).length &&
        changed.every((key) => preset.values[key] === values[key])
      );
    })?.id;
  const weekPreset = presetFor(weekFilters);
  const backlogPreset = presetFor(backlogFilters);
  const matches = (task: SprintTask, values: FilterValues) => {
    const pick = (key: FilterFieldKey, value: string) => {
      const selected = chosen(values, key);
      return selected.length === 0 || selected.includes(value);
    };
    const deadline = values.deadline;
    return (
      pick('project', task.projectId) &&
      pick('assignee', task.responsibleId || 'none') &&
      pick('size', task.size || 'none') &&
      pick('prio', task.prio || 'none') &&
      (deadline === 'all' || (deadline === 'has') === Boolean(task.deadline))
    );
  };
  const matchesWeek = (task: SprintTask) => matches(task, weekFilters);
  // Локальный перенос кладёт задачу в начало недели; без сортировки она прыгала бы на своё
  // место при следующей перечитке доски.
  const weekTasks = shown?.tasks.filter(matchesWeek).sort(compareSprintTasks) || [];
  // Вид «По дням» на телефоне: задачи недели секциями по сроку. Просроченные
  // впереди, без срока последним разделом.
  const sprintDayGroups = (() => {
    const dayKey = (value: string | null) => {
      if (!value) return 'none';
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return 'none';
      const month = String(date.getMonth() + 1).padStart(2, '0');
      const day = String(date.getDate()).padStart(2, '0');
      return `${date.getFullYear()}-${month}-${day}`;
    };
    const startKey = dayKey(shown?.dateStart || null);
    const byKey = new Map<string, SprintTask[]>();
    for (const task of weekTasks) {
      const key = dayKey(task.deadline);
      const group = key === 'none' || key >= startKey ? key : 'overdue';
      byKey.set(group, [...(byKey.get(group) || []), task]);
    }
    const labelFor = (key: string) => {
      if (key === 'overdue') return t('Просрочено');
      if (key === 'none') return t('Без срока');
      const formatted = DAY_LONG.format(new Date(`${key}T12:00:00`));
      return formatted.charAt(0).toUpperCase() + formatted.slice(1);
    };
    return [...byKey.entries()]
      .map(([key, tasks]) => ({ key, label: labelFor(key), tasks }))
      .sort((a, b) => {
        const rank = (key: string) => (key === 'overdue' ? 0 : key === 'none' ? 2 : 1);
        return rank(a.key) - rank(b.key) || a.key.localeCompare(b.key);
      });
  })();
  const matchesBacklog = (task: SprintTask) => matches(task, backlogFilters);
  const backlogTasks = (board?.backlog || []).filter(matchesBacklog);
  const query = search.trim().toLowerCase();
  const listedBacklog = backlogTasks
    .filter(
      (task) =>
        !query ||
        task.title.toLowerCase().includes(query) ||
        task.projectName.toLowerCase().includes(query),
    )
    .sort(backlogComparator(sort));
  const visibleBacklogTasks = listedBacklog.slice(0, backlogLimit);
  const allVisibleSelected =
    visibleBacklogTasks.length > 0 && visibleBacklogTasks.every((task) => selected.has(task.id));
  // Группы идут по имени, а порядок внутри группы остаётся сортировкой бэклога.
  const backlogGroups: Array<{ key: string; label: string; tasks: SprintTask[] }> =
    groupBy === 'none'
      ? [{ key: '', label: '', tasks: visibleBacklogTasks }]
      : [
          ...visibleBacklogTasks
            .reduce((map, task) => {
              const key = groupBy === 'project' ? task.projectId : task.responsibleId;
              const label =
                (groupBy === 'project' ? task.projectName : task.responsibleName) ||
                (groupBy === 'project' ? t('Без проекта') : t('Не назначен'));
              const group = map.get(key) || { key, label, tasks: [] };
              group.tasks.push(task);
              return map.set(key, group);
            }, new Map<string, { key: string; label: string; tasks: SprintTask[] }>())
            .values(),
        ].sort((a, b) => a.label.localeCompare(b.label, 'ru'));
  const hasFilters = (Object.keys(backlogFilters) as FilterFieldKey[]).some(
    (key) => backlogFilters[key] !== EMPTY_FILTERS[key],
  );
  const backlogStats =
    board?.backlogPartial && !hasFilters && !query ? board.backlogStats : sprintStats(backlogTasks);

  const moveTask = useCallback(
    async (task: SprintTask, to: string) => {
      const board = boardRef.current;
      if (!board || to === (task.sprintId || 'backlog')) return;
      const target = board.sprints.find((sprint) => sprint.id === to);
      if (target && task.size === 'XL') {
        toasts.failed(t('XL в неделю не попадает: разбейте задачу или поставьте размер меньше.'));
        return;
      }
      if (target && task.responsibleId) {
        const person = target.stats.people.find((item) => item.id === task.responsibleId);
        const projected = (person?.hours || 0) + task.sizeHours;
        if (projected > SPRINT_CAPACITY_HOURS) {
          const agreed = await confirm({
            title: t('Перегрузка: {0}', task.responsibleName || t('Не назначен')),
            description: t(
              'После переноса у человека будет {0} ч при лимите {1} ч. Всё равно перенести задачу?',
              projected,
              SPRINT_CAPACITY_HOURS,
            ),
            confirmLabel: t('Всё равно перенести'),
          });
          if (!agreed) return;
        }
      }
      // Без размера задача весит 0 ч: ёмкость человека её не видит, и перегруз
      // проскочит молча. Не запрещаем, но говорим об этом до переноса.
      if (target && !task.size) {
        const agreed = await confirm({
          title: t('У задачи нет размера'),
          description: t(
            'Ёмкость человека не учтёт «{0}», пока не выбран размер. Всё равно перенести?',
            task.title,
          ),
          confirmLabel: t('Всё равно перенести'),
        });
        if (!agreed) return;
      }
      const destination = to === 'backlog' ? t('Бэклог') : target?.name || to;
      await withPending(task.id, async () => {
        await act(
          { action: 'moveTask', taskId: task.id, to },
          {
            optimistic: (current) => moveBoardTask(current, task.id, to === 'backlog' ? null : to),
            undoable: true,
            successMessage: t('Задача «{0}» перенесена в «{1}»', task.title, destination),
          },
        );
      });
    },
    [act, confirm, toasts, withPending],
  );

  const setSize = useCallback(
    async (task: SprintTask, size: TaskSize | '') => {
      const board = boardRef.current;
      if (!board || (task.size || '') === size) return;
      if (size === 'XL' && task.sprintId) {
        toasts.failed(t('XL нельзя поставить задаче из недели: верните её в бэклог и разбейте.'));
        return;
      }
      const sprint = board.sprints.find((item) => item.id === task.sprintId);
      if (sprint && size && task.responsibleId) {
        const person = sprint.stats.people.find((item) => item.id === task.responsibleId);
        const projected = (person?.hours || 0) - task.sizeHours + hoursOfSize(size, sizeHours);
        if (projected > SPRINT_CAPACITY_HOURS) {
          const agreed = await confirm({
            title: t('Перегрузка: {0}', task.responsibleName || t('Не назначен')),
            description: t(
              'После изменения размера у человека будет {0} ч при лимите {1} ч. Всё равно сохранить?',
              projected,
              SPRINT_CAPACITY_HOURS,
            ),
            confirmLabel: t('Всё равно сохранить'),
          });
          if (!agreed) return;
        }
      }
      await withPending(task.id, async () => {
        await act(
          { action: 'setSize', taskId: task.id, size },
          {
            optimistic: (current) => patchBoardTask(current, task.id, { size: size || null }),
            undoable: true,
            successMessage: size
              ? size === 'XL'
                ? t(
                    'Задача «{0}» помечена XL: в спринт не попадёт, пока её не разобьют',
                    task.title,
                  )
                : t('Размер задачи «{0}»: {1}, {2}', task.title, size, hours(sizeHours[size]))
              : t('У задачи «{0}» убран размер', task.title),
          },
        );
      });
    },
    [act, confirm, toasts, withPending],
  );

  // Пачка идёт по одной записи и по порядку: каждая перечитывает теги своей задачи.
  // Доску не перечитываем вовсе: каждая запись уже применила свою правку локально.
  // При сбое остаются выбранными только не дошедшие задачи.
  function chooseSort(value: BacklogSort) {
    ensureFullBacklog();
    setSort(value);
    try {
      localStorage.setItem(SORT_KEY, value);
    } catch {
      // Без хранилища сортировка просто не запоминается.
    }
  }

  async function runBulk(
    ids: string[],
    body: (taskId: string) => Record<string, unknown>,
    optimistic: (current: SprintBoard, taskId: string) => SprintBoard,
    done: (count: number) => string,
  ) {
    if (busy || !ids.length) return false;
    setBusy(true);
    try {
      const beforeTasks = new Map(
        ids
          .map((taskId) => [taskId, findTask(taskId)] as const)
          .filter((entry): entry is readonly [string, SprintTask] => Boolean(entry[1])),
      );
      const finished: string[] = [];
      for (const taskId of ids) {
        const ok = await act(body(taskId), {
          optimistic: (current) => optimistic(current, taskId),
          bump: false,
        });
        if (!ok) break;
        finished.push(taskId);
      }
      bumpSelf();
      setSelected((current) => new Set([...current].filter((id) => !finished.includes(id))));
      if (finished.length === ids.length)
        toasts.undoable(done(finished.length), async () => {
          const inverses = finished
            .map((taskId) => {
              const before = beforeTasks.get(taskId);
              const after = findTask(taskId);
              return before && after
                ? { taskId, before, after, body: inverseForAction(body(taskId), before) }
                : null;
            })
            .filter((item): item is NonNullable<typeof item> => Boolean(item?.body));
          if (
            inverses.length !== finished.length ||
            inverses.some((item) => {
              const current = findTask(item.taskId);
              return (
                !current || !matchesExpected(current, expectedForAction(item.body!, item.after))
              );
            })
          ) {
            await load();
            toasts.failed(t('Задачи изменились, доска обновлена.'));
            return;
          }
          for (const item of inverses) await act(item.body!, { bump: false, retry: false });
          bumpSelf();
          await load();
        });
      else
        toasts.failed(
          t('Готово {0} из {1}, остальные остались выбранными.', finished.length, ids.length),
        );
      return finished.length === ids.length;
    } finally {
      setBusy(false);
    }
  }

  async function setSizeBulk(size: TaskSize | '') {
    const picked = [...selected].map(findTask).filter((task): task is SprintTask => Boolean(task));
    if (size === 'XL' && picked.some((task) => task.sprintId)) {
      toasts.failed(t('XL нельзя поставить задаче из недели: верните её в бэклог и разбейте.'));
      return false;
    }
    const changed = picked.filter((task) => (task.size || '') !== size);
    const overloaded = projectedSprintPeople(
      boardRef.current,
      changed,
      (task) => task.responsibleId,
      (task) => hoursOfSize(size || null, sizeHours) - task.sizeHours,
    ).filter((person) => person.hours > SPRINT_CAPACITY_HOURS);
    if (overloaded.length) {
      const details = overloaded
        .map(
          (person) =>
            `${person.sprint.name}: ${users.find((user) => user.id === person.personId)?.name || person.personName} (${person.hours} ${t('ч')})`,
        )
        .join(', ');
      const agreed = await confirm({
        title: t('Перегрузка спринта'),
        description: t('Перегрузка: {0}. Лимит {1} ч на человека.', details, SPRINT_CAPACITY_HOURS),
        confirmLabel: t('Всё равно сохранить'),
      });
      if (!agreed) return false;
    }
    return runBulk(
      picked.map((task) => task.id),
      (taskId) => ({ action: 'setSize', taskId, size }),
      (current, taskId) => patchBoardTask(current, taskId, { size: size || null }),
      (count) => t('Размер задач ({0}): {1}', count, size || t('убран')),
    );
  }

  async function moveBulk(to: string) {
    const target = board?.sprints.find((sprint) => sprint.id === to);
    const picked = [...selected].map(findTask).filter((task): task is SprintTask => Boolean(task));
    if (!target || !picked.length) return false;
    const oversized = picked.filter((task) => task.size === 'XL');
    if (oversized.length) {
      toasts.failed(
        t(
          'XL в неделю не попадает, снимите выбор: {0}',
          oversized.map((task) => `«${task.title}»`).join(', '),
        ),
      );
      return false;
    }
    // Один вопрос на всю пачку, а не по диалогу на задачу: десять подтверждений подряд
    // никто не читает. Проверка та же, что у одиночного переноса.
    const hoursBy = new Map(target.stats.people.map((person) => [person.id, person.hours]));
    for (const task of picked)
      if (task.responsibleId)
        hoursBy.set(task.responsibleId, (hoursBy.get(task.responsibleId) || 0) + task.sizeHours);
    const overloaded = [...hoursBy.entries()].filter(([, value]) => value > SPRINT_CAPACITY_HOURS);
    const unsized = picked.filter((task) => !task.size).length;
    if (overloaded.length || unsized) {
      const names = overloaded
        .map(
          ([id, value]) =>
            `${users.find((user) => user.id === id)?.name || id} (${value} ${t('ч')})`,
        )
        .join(', ');
      const agreed = await confirm({
        title: t('Перенести {0} в «{1}»?', picked.length, target.name),
        description: [
          overloaded.length
            ? t('Перегрузка: {0}. Лимит {1} ч на человека.', names, SPRINT_CAPACITY_HOURS)
            : '',
          unsized ? t('Без размера: {0}, ёмкость их не учтёт.', unsized) : '',
        ]
          .filter(Boolean)
          .join(' '),
        confirmLabel: t('Всё равно перенести'),
      });
      if (!agreed) return false;
    }
    return runBulk(
      picked.map((task) => task.id),
      (taskId) => ({ action: 'moveTask', taskId, to }),
      (current, taskId) => moveBoardTask(current, taskId, to === 'backlog' ? null : to),
      (count) => t('Перенесено задач: {0}, в «{1}»', count, target.name),
    );
  }

  async function assignBulk(responsibleId: string) {
    const picked = [...selected].map(findTask).filter((task): task is SprintTask => Boolean(task));
    const changed = picked.filter((task) => responsibleId && task.responsibleId !== responsibleId);
    const overloaded = projectedSprintPeople(
      boardRef.current,
      changed,
      () => responsibleId,
      (task) => task.sizeHours,
    ).filter((person) => person.hours > SPRINT_CAPACITY_HOURS);
    if (overloaded.length) {
      const details = overloaded
        .map(
          (person) =>
            `${person.sprint.name}: ${users.find((user) => user.id === responsibleId)?.name || person.personName} (${person.hours} ${t('ч')})`,
        )
        .join(', ');
      const agreed = await confirm({
        title: t('Перегрузка при назначении'),
        description: t(
          'После назначения будет перегрузка: {0}. Лимит {1} ч на человека.',
          details,
          SPRINT_CAPACITY_HOURS,
        ),
        confirmLabel: t('Всё равно назначить'),
      });
      if (!agreed) return false;
    }
    return runBulk(
      picked.map((task) => task.id),
      (taskId) => ({ action: 'setAssignee', taskId, responsibleId }),
      (current, taskId) =>
        patchBoardTask(current, taskId, {
          responsibleId,
          responsibleName: users.find((user) => user.id === responsibleId)?.name || '',
        }),
      (count) => t('Исполнитель назначен задачам: {0}', count),
    );
  }

  const changeAssignee = useCallback(
    async (task: SprintTask, responsibleId: string) => {
      const board = boardRef.current;
      if (!board || (task.responsibleId || '') === responsibleId) return;
      const sprint = board.sprints.find((item) => item.id === task.sprintId);
      if (sprint && responsibleId) {
        const person = sprint.stats.people.find((item) => item.id === responsibleId);
        const projected = (person?.hours || 0) + task.sizeHours;
        if (projected > SPRINT_CAPACITY_HOURS) {
          const agreed = await confirm({
            title: t(
              'Перегрузка: {0}',
              users.find((user) => user.id === responsibleId)?.name || '',
            ),
            description: t(
              'После назначения у человека будет {0} ч при лимите {1} ч. Всё равно назначить?',
              projected,
              SPRINT_CAPACITY_HOURS,
            ),
            confirmLabel: t('Всё равно назначить'),
          });
          if (!agreed) return;
        }
      }
      const name = users.find((user) => user.id === responsibleId)?.name || t('Не назначен');
      await withPending(task.id, async () => {
        await act(
          { action: 'setAssignee', taskId: task.id, responsibleId },
          {
            optimistic: (current) =>
              patchBoardTask(current, task.id, { responsibleId, responsibleName: name }),
            undoable: true,
            successMessage: t('Исполнитель задачи «{0}»: {1}', task.title, name),
          },
        );
      });
    },
    [act, confirm, toasts, users, withPending],
  );

  const changeDeadline = useCallback(
    async (task: SprintTask, day: string) => {
      await withPending(task.id, async () => {
        await act(
          { action: 'setDeadline', taskId: task.id, deadline: day },
          {
            optimistic: (current) => patchBoardTask(current, task.id, { deadline: day || null }),
            undoable: true,
            successMessage: day
              ? t('Срок задачи «{0}»: {1}', task.title, portalDay(day))
              : t('Срок задачи «{0}» снят', task.title),
          },
        );
      });
    },
    [act, toasts, withPending],
  );

  const changeMeta = useCallback(
    async (task: SprintTask, kind: 'prio' | 'type', value: string) => {
      if ((kind === 'prio' ? task.prio : task.kind) === (value || null)) return;
      const patch: Partial<SprintTask> =
        kind === 'prio'
          ? { prio: (value || null) as SprintTask['prio'] }
          : { kind: (value || null) as SprintTask['kind'] };
      await withPending(task.id, async () => {
        await act(
          { action: 'setMeta', taskId: task.id, kind, value },
          {
            optimistic: (current) => patchBoardTask(current, task.id, patch),
            undoable: true,
          },
        );
      });
    },
    [act, withPending],
  );

  async function changeProject(task: SprintTask, projectId: string) {
    if ((task.projectId === '0' ? '' : task.projectId) === projectId) return;
    const remembered = toBxTask(task);
    const project = projectChoices.find((item) => item.id === projectId);
    // Переезд в другой проект это два запроса портала (группа и стадия): поле переключаем
    // сразу, иначе строка висела со старым проектом пару секунд.
    const snapshot = boardRef.current;
    if (snapshot)
      commit(
        patchBoardTask(snapshot, task.id, {
          projectId: projectId || '0',
          projectName: project?.name || '',
        }),
      );
    await withPending(task.id, async () => {
      // Перенос идёт через стор: он знает порядок запросов Битрикса (группа и стадия отдельно).
      useKanbanStore.getState().rememberTask(remembered);
      // Стор сам объявит синк: своё событие не должно тянуть всю доску из зеркала.
      const before = armSkipReload();
      try {
        await useKanbanStore.getState().moveTaskToProject(task.id, projectId || NO_PROJECT_ID);
        toasts.saved(t('Проект задачи «{0}» изменён', task.title));
      } catch (error) {
        if (snapshot) commit(snapshot);
        toasts.failed(t('Не удалось выполнить действие.'), error);
      } finally {
        disarmSkipReload(before);
      }
    });
  }

  async function stopActive(sprint: Sprint) {
    const agreed = await confirm({
      title: t('Остановить «{0}»?', sprint.name),
      description: t(
        'Спринт вернётся в запланированные, задачи останутся в нём. Потом его можно запустить снова.',
      ),
      confirmLabel: t('Остановить'),
    });
    if (!agreed) return;
    if (
      await act(
        { action: 'stopSprint', sprintId: sprint.id },
        {
          lock: true,
          optimistic: (current) => ({
            ...current,
            sprints: current.sprints.map((item) =>
              item.id === sprint.id ? { ...item, status: 'planned' } : item,
            ),
          }),
        },
      )
    )
      toasts.saved(t('Неделя остановлена'));
  }

  async function reopenCompleted(sprint: Sprint) {
    const carriedBack = sprint.tasks.filter((task) => task.carriedTo).map((task) => task.title);
    const baseDescription = t(
      'Спринт станет запланированным, архивный состав вернётся в него. Удалённые или недоступные задачи останутся в истории.',
    );
    const agreed = await confirm({
      title: t('Вернуть «{0}» из завершённых?', sprint.name),
      description: carriedBack.length
        ? `${baseDescription} ${t(
            'Вместе с неделей из других недель вернётся задач: {0}: {1}',
            carriedBack.length,
            `${carriedBack.slice(0, 5).join(', ')}${carriedBack.length > 5 ? '…' : ''}`,
          )}`
        : baseDescription,
      confirmLabel: t('Вернуть'),
    });
    if (!agreed) return;
    const result = await act(
      { action: 'reopenSprint', sprintId: sprint.id },
      {
        lock: true,
        optimistic: (current) => ({
          ...current,
          sprints: current.sprints.map((item) =>
            item.id === sprint.id ? { ...item, status: 'planned' } : item,
          ),
        }),
      },
    );
    if (!result) return;
    const failed = Array.isArray(result.restoreFailed) ? result.restoreFailed.map(String) : [];
    if (failed.length)
      toasts.failed(
        t('Спринт возвращён, но не все задачи восстановлены'),
        new Error(t('Не удалось вернуть задачи: {0}', failed.join(', '))),
      );
    else toasts.saved(t('Спринт возвращён'));
  }

  async function carryCompleted(sprint: Sprint, taskIds: string[], targetId: string) {
    const target = boardRef.current?.sprints.find((item) => item.id === targetId);
    if (!target || !taskIds.length) return;
    const agreed = await confirm({
      title: t('Перенести незакрытые из «{0}»?', sprint.name),
      description: t(
        'Задач: {0}. Они переедут в «{1}», а в истории старой недели появится пометка о переносе.',
        taskIds.length,
        target.name,
      ),
      confirmLabel: t('Перенести'),
    });
    if (!agreed) return;
    setBusy(true);
    const failed: string[] = [];
    let moved = 0;
    try {
      for (const taskId of taskIds) {
        try {
          const response = await fetch('/api/sprints', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'moveTask', taskId, to: targetId }),
          });
          if (!response.ok) throw new Error(`HTTP_${response.status}`);
          moved += 1;
        } catch {
          failed.push(taskId);
        }
      }
    } finally {
      setBusy(false);
    }
    await load(true);
    if (moved) toasts.saved(t('Перенесено задач: {0}', moved));
    if (failed.length)
      toasts.failed(
        t('Не удалось перенести задач: {0}', failed.length),
        new Error(failed.join(', ')),
      );
  }

  const moveStatus = useCallback(
    async (task: SprintTask, status: string) => {
      const currentStatus = taskStatus(task.status);
      // Статус меняется только в активном спринте, и это должен быть спринт самой задачи:
      // активных спринтов бывает несколько.
      const sprint = boardRef.current?.sprints.find((item) => item.id === task.sprintId);
      if (!sprint || sprint.status !== 'active' || currentStatus === status) return;
      const remembered = toBxTask(task);
      // Карточка переезжает в колонку сразу: портал выбирает метод по текущему статусу
      // (start / complete / pause), и ответ идёт дольше, чем человек готов ждать после броска.
      const snapshot = boardRef.current;
      if (snapshot)
        commit(
          patchBoardTask(snapshot, task.id, {
            status: RAW_TASK_STATUS[status] || status,
            done: status === 'done',
          }),
        );
      await withPending(task.id, async () => {
        const before = armSkipReload();
        try {
          // updateTaskField ищет задачу в сторе и сам выбирает разрешённое действие Битрикса.
          useKanbanStore.getState().rememberTask(remembered);
          await useKanbanStore.getState().updateTaskField(task.id, 'status', status, currentStatus);
          toasts.saved(t('Задача «{0}» перенесена в «{1}»', task.title, taskStatusLabel(status)));
        } catch (error) {
          if (snapshot) commit(snapshot);
          toasts.failed(t('Не удалось выполнить действие.'), error);
        } finally {
          disarmSkipReload(before);
        }
      });
    },
    [armSkipReload, commit, disarmSkipReload, toasts, withPending],
  );

  function openAdd() {
    if (!shown) return;
    setAddTitle('');
    setAddProject(shown.tasks[0]?.projectId || projectChoices[0]?.id || '');
    setAddAssignee(currentUser.id || '');
    // Задача, созданная прямо в неделю, должна сразу занимать часы: без размера
    // она выпадала из ёмкости, как те 193 задачи в бэклоге.
    setAddSize('S');
    setAddOpen(true);
  }

  async function createInSprint() {
    if (!shown || !addTitle.trim() || !addProject || !addSize) return;
    setAdding(true);
    try {
      const id = await useKanbanStore.getState().createTask({
        title: addTitle.trim(),
        projectId: addProject,
        responsibleId: addAssignee || undefined,
        tags: withSizeTag([], (addSize || null) as TaskSize | null),
        skipDiscovery: true,
      });
      if (!id) throw new Error(t('Портал не вернул созданную задачу'));
      // Задача уже создана в бэклоге. Закрываем диалог, чтобы повтор не создал дубликат.
      setAddOpen(false);
      const moved = await act(
        { action: 'moveTask', taskId: id, to: shown.id },
        { lock: true, quiet: true },
      );
      if (!moved) {
        void load();
        toasts.failed(t('Задача создана в бэклоге, но не добавлена в неделю'), undefined, {
          label: t('Повторить перенос'),
          onClick: async () => {
            const retried = await act(
              { action: 'moveTask', taskId: id, to: shown.id },
              { lock: true, retry: false },
            );
            if (retried) toasts.saved(t('Задача добавлена в «{0}»', shown.name));
          },
        });
        return;
      }
      toasts.saved(t('Задача добавлена в «{0}»', shown.name));
      void load();
    } catch (error) {
      void load();
      toasts.failed(t('Не удалось добавить задачу'), error);
    } finally {
      setAdding(false);
    }
  }

  function openCreate() {
    const dates = nextSprintDates(board?.sprints || []);
    setEditing(null);
    // Название обязательно, и пустое поле каждый раз заставляло печатать то, что уже
    // есть в датах: подставляем неделю, правится одним кликом.
    const day = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
    setName(t('Неделя {0}–{1}', day(dates.dateStart), day(dates.dateEnd)));
    setGoal('');
    // Неделю создаёт только администратор и сразу назначает ответственного.
    setResponsibleId(
      board?.canCreateForOthers && previousSprint?.ownerId
        ? previousSprint.ownerId
        : currentUser.id || '',
    );
    setDateStart(dates.dateStart.slice(0, 16));
    setDateEnd(dates.dateEnd.slice(0, 16));
    createRequestId.current = crypto.randomUUID();
    setCarrySelected(new Set(carryTasks.map((task) => task.id)));
    setCreateError('');
    setCreateOpen(true);
  }

  function openEdit(sprint: Sprint) {
    setEditing(sprint);
    setName(sprint.name);
    setGoal(sprint.goal);
    setResponsibleId(sprint.ownerId || currentUser.id || '');
    setDateStart(sprint.dateStart?.slice(0, 16) || '');
    setDateEnd(sprint.dateEnd?.slice(0, 16) || '');
    setCarrySelected(new Set());
    setCreateError('');
    setCreateOpen(true);
  }

  async function saveSprint() {
    if (!name.trim()) {
      setCreateError(t('Введите название недели.'));
      return;
    }
    if (!dateStart || !dateEnd || dateEnd < dateStart) {
      setCreateError(t('Дата окончания не может быть раньше даты начала.'));
      return;
    }
    if (!editing && carryOverload.length) {
      const details = carryOverload
        .map((person) => `${person.name}: ${hours(round(person.hours))}`)
        .join('; ');
      const agreed = await confirm({
        title: t('Перегрузка в новой неделе'),
        description: `${t('После переноса будет перегрузка. Всё равно создать?')} ${details}`,
        confirmLabel: t('Всё равно создать'),
      });
      if (!agreed) return;
    }
    const saved = await act(
      {
        action: editing ? 'updateSprint' : 'createSprint',
        ...(editing ? { sprintId: editing.id } : {}),
        name: name.trim(),
        goal: goal.trim(),
        responsibleId,
        dateStart,
        dateEnd,
        ...(editing
          ? {}
          : {
              requestId: createRequestId.current,
              carryTaskIds: [...carrySelected],
              carryFromSprintId: carrySource?.id || '',
            }),
      },
      editing
        ? {
            lock: true,
            optimistic: (current) => ({
              ...current,
              sprints: current.sprints.map((sprint) =>
                sprint.id === editing.id
                  ? {
                      ...sprint,
                      name: name.trim(),
                      goal: goal.trim(),
                      ownerId: responsibleId,
                      ownerName:
                        users.find((user) => user.id === responsibleId)?.name || sprint.ownerName,
                      dateStart,
                      dateEnd,
                    }
                  : sprint,
              ),
            }),
          }
        : // Новая неделя получает id в портале: его проще перечитать, чем угадать.
          { lock: true, reload: true, quiet: true },
    );
    if (saved) {
      setCreateOpen(false);
      // Новая неделя показываем сразу: он встаёт в конец списка по датам, и без этого
      // человек оставался на прошлой неделе и не понимал, куда делось созданное.
      if (!editing && saved.sprintId) selectWeek(String(saved.sprintId));
      toasts.saved(editing ? t('Спринт обновлён') : t('Спринт создан'));
      if (!editing) {
        const carried = Array.isArray(saved.carried) ? saved.carried.length : 0;
        const failed = Array.isArray(saved.carryFailed) ? saved.carryFailed.length : 0;
        if (carried) toasts.saved(t('Перенесено незавершённых задач: {0}', carried));
        if (failed) toasts.failed(t('Не удалось перенести задач: {0}', failed));
      }
    } else if (!editing) {
      setCreateError(
        t(
          'Создание не подтверждено. Повторите тот же запрос или проверьте доску после перечитывания.',
        ),
      );
    }
  }

  // Незавершённые задачи можно отдать в любой незавершённый спринт, кроме самого
  // завершаемого: активных спринтов бывает несколько.
  const completionTargets = (board?.sprints || []).filter(
    (sprint) => sprint.status !== 'completed' && sprint.id !== completing?.id,
  );

  function openComplete(sprint: Sprint) {
    setDestinations(
      Object.fromEntries(
        sprint.tasks.filter((task) => !task.done).map((task) => [task.id, 'backlog']),
      ),
    );
    setCompletionResult('');
    setCompletionError('');
    setCompleting(sprint);
  }

  async function completeSprint() {
    if (!completing) return;
    const moves = completing.tasks
      .filter((task) => !task.done)
      .map((task) => ({ taskId: task.id, to: destinations[task.id] || 'backlog' }));
    const overloaded: string[] = [];
    // Проверяем перегруз по любому незавершённому спринту, включая параллельный активный.
    for (const sprint of completionTargets) {
      if (!moves.some((move) => move.to === sprint.id)) continue;
      const people = new Map(
        sprint.stats.people.map((person) => [
          person.id,
          { name: person.name, hours: person.hours },
        ]),
      );
      for (const move of moves) {
        if (move.to !== sprint.id) continue;
        const task = completing.tasks.find((item) => item.id === move.taskId);
        if (!task?.responsibleId) continue;
        const person = people.get(task.responsibleId) || {
          name: task.responsibleName || t('Не назначен'),
          hours: 0,
        };
        person.hours += task.sizeHours;
        people.set(task.responsibleId, person);
      }
      for (const person of people.values()) {
        if (person.hours > SPRINT_CAPACITY_HOURS) {
          overloaded.push(
            `${sprint.name}: ${person.name}, ${t(
              'Перегрузка: {0} ч при лимите {1} ч',
              person.hours,
              SPRINT_CAPACITY_HOURS,
            )}`,
          );
        }
      }
    }
    if (overloaded.length) {
      const agreed = await confirm({
        title: t('Перегрузка при завершении недели'),
        description: `${t(
          'После завершения недели будет перегрузка. Всё равно завершить?',
        )} ${overloaded.join('; ')}`,
        confirmLabel: t('Всё равно завершить'),
      });
      if (!agreed) return;
    }
    const result = await act(
      {
        action: 'completeSprint',
        sprintId: completing.id,
        moves,
        summary: completionResult.trim(),
      },
      { lock: true, reload: true },
    );
    if (result) {
      setCompleting(null);
      if (result.commentSaved === false)
        toasts.failed(
          t('Неделя завершена, итог сохранён'),
          new Error(
            t(
              'Комментарий в Битрикс не отправлен. Повторная отправка в этой версии не предусмотрена.',
            ),
          ),
        );
      else toasts.saved(t('Неделя завершена'));
      return;
    }
    // После частичного сбоя локальный откат не доказывает состояние портала.
    // Перечитываем факт и просим повторить только оставшиеся переносы.
    await load();
    const fresh = boardRef.current?.sprints.find((sprint) => sprint.id === completing.id);
    if (!fresh) {
      setCompleting(null);
      return;
    }
    if (fresh.status === 'completed') {
      if (fresh.result) {
        setCompleting(null);
        toasts.saved(t('Неделя завершена'));
      } else {
        setCompleting(fresh);
        setCompletionError(
          t('Неделя завершена, но итог не сохранился. Скопируйте текст и закройте диалог.'),
        );
      }
      return;
    }
    setCompleting(fresh);
    setDestinations((current) =>
      Object.fromEntries(
        fresh.tasks
          .filter((task) => !task.done)
          .map((task) => [task.id, current[task.id] || 'backlog']),
      ),
    );
  }

  const dragStart = useCallback((event: React.DragEvent, taskId: string) => {
    setDragId(taskId);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', taskId);
  }, []);

  function findTask(taskId: string) {
    const board = boardRef.current;
    if (!board) return undefined;
    return [...board.backlog, ...board.sprints.flatMap((sprint) => sprint.tasks)].find(
      (task) => task.id === taskId,
    );
  }

  // Одна точка перетаскивания: id задачи берём у события, а не из замыкания рендера,
  // потому что подсветка цели перерисовывает разметку.
  function drop(event: React.DragEvent, action: (task: SprintTask) => void) {
    event.preventDefault();
    setOver(null);
    const taskId = event.dataTransfer.getData('text/plain') || dragId;
    setDragId(null);
    const task = taskId ? findTask(taskId) : undefined;
    if (task) action(task);
  }
  const endDrag = useCallback(() => {
    setDragId(null);
    setOver(null);
  }, []);

  // Открытие карточки не должно пересоздавать обработчик после каждой правки доски:
  // иначе memo всех строк перестаёт работать. Актуальный open держим в ref.
  const openRef = useRef(open);
  useEffect(() => {
    openRef.current = open;
  }, [open]);
  const openTask = useCallback((task: SprintTask) => void openRef.current(task.id), []);
  const toggleSelect = useCallback((task: SprintTask, checked: boolean) => {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(task.id);
      else next.delete(task.id);
      return next;
    });
  }, []);

  const taskCard = (task: SprintTask, place: string) => (
    <SprintTaskCard
      key={task.id}
      task={task}
      place={place}
      sprints={targets}
      users={users}
      sizeHours={sizeHours}
      activeSprintId={active?.id}
      busy={busy || pending.has(task.id)}
      dragging={dragId === task.id}
      onOpen={openTask}
      onSize={setSize}
      onAssignee={changeAssignee}
      onDeadline={changeDeadline}
      onMeta={changeMeta}
      onProject={changeProject}
      projects={projectChoices}
      onMove={moveTask}
      onStatus={moveStatus}
      onDragStart={dragStart}
      onDragEnd={endDrag}
      asRow={place === 'backlog' && !backlogCards}
      showFieldLabels={!isMobile}
      selected={selected.has(task.id)}
      onSelect={place === 'backlog' ? toggleSelect : undefined}
    />
  );

  // Подсветка цели перетаскивания живёт одной строкой состояния: какой уголок подсветить,
  // знает только он, и перерисовываются лишь обёртки, а карточки остаются мемоизированными.
  const dropProps = (key: string, enabled: boolean) => ({
    onDragOver: (event: React.DragEvent) => {
      // Столбец внутри спринта не должен подсвечивать ещё и обводку спринта: гасим всплытие,
      // иначе over успевает стать сначала колонкой, а потом панелью.
      event.stopPropagation();
      if (!enabled || !dragId) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      if (over !== key) setOver(key);
    },
    // Сброс по dragleave не держим: в Chrome у него нет relatedTarget, и при переходе между
    // карточками подсветка мигала. Живую цель обновляет dragover, а конец переноса гасит over.
    onDrop: (event: React.DragEvent) => event.preventDefault(),
  });

  return (
    <div>
      <PageHeader
        title={t('Спринты')}
        description={t('Общий план команды на неделю')}
        actions={
          <Button
            size="sm"
            className="shrink-0 max-sm:w-11 max-sm:px-0 max-sm:[&>span]:hidden"
            aria-label={t('Новая неделя')}
            icon={<Plus size={14} strokeWidth={1.7} />}
            disabled={busy || !board || !board.canCreateForOthers}
            title={
              board && !board.canCreateForOthers
                ? t('Создавать недели может только администратор')
                : undefined
            }
            onClick={openCreate}
          >
            <span className="max-sm:hidden">{t('Новая неделя')}</span>
          </Button>
        }
      />
      <BoardHeader
        leading={
          <Tabs
            variant="pill"
            items={sprintTabs(completed.length)}
            value={tab}
            onChange={selectTab}
            label={t('Раздел спринтов')}
            className="min-w-0 max-sm:w-full"
          />
        }
      />
      {busy && board && <LoadingState overlay />}
      <div
        className={`px-4 pb-8 pt-4 lg:px-6 ${
          tab === 'plan'
            ? 'space-y-4 xl:grid xl:grid-cols-2 xl:items-start xl:gap-4 xl:space-y-0'
            : 'space-y-4'
        }`}
      >
        {tab !== 'history' && allTasks.some((task) => task.size === 'XL') && (
          <p className="text-xs text-ink-soft xl:col-span-2">
            {t('XL в неделю не попадает: разбейте задачу или поставьте размер меньше.')}
          </p>
        )}
        {failed ? (
          <Notice tone="danger">
            {t('Не удалось загрузить недели.')}{' '}
            <Button
              size="sm"
              variant="text"
              onClick={() => {
                setFailed(false);
                void load();
              }}
            >
              {t('Повторить')}
            </Button>
          </Notice>
        ) : !board ? (
          <LoadingState />
        ) : (
          <>
            {tab === 'plan' && (
              <section
                aria-label={t('Планирование недели')}
                className="min-w-0 space-y-3 rounded-ui border border-line bg-surface p-3 xl:col-start-1 xl:row-start-1"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="min-w-0 flex-1 truncate text-lg font-bold text-ink">
                    {shown?.name || t('Неделя не выбрана')}
                  </h2>
                  {shown && (
                    <Badge tone={shown.status === 'active' ? 'accent' : 'neutral'}>
                      {shown.status === 'active' ? statusLabel().active : statusLabel().planned}
                    </Badge>
                  )}
                </div>
                {liveSprints.length > 1 && (
                  <SelectField
                    size="sm"
                    className="w-full max-w-sm"
                    aria-label={t('Неделя для планирования')}
                    value={shown?.id || ''}
                    options={liveSprints.map((sprint) => ({
                      value: sprint.id,
                      label: sprint.name,
                    }))}
                    onChange={(event) => selectWeek(event.target.value)}
                  />
                )}
                {shown ? (
                  <>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-ink-soft">
                      <span>{range(shown)}</span>
                      {shown.ownerName && <span>{t('Ответственный: {0}', shown.ownerName)}</span>}
                    </div>
                    {shown.goal && <p className="text-sm text-ink-soft">{shown.goal}</p>}
                    <PlanLine sprint={shown} />
                    <SprintMix sprint={shown} />
                    <Capacity
                      stats={shown.stats}
                      started={shown.status === 'active'}
                      selectedId={personFilter}
                      onSelect={setPersonFilter}
                      users={users}
                    />
                    {shown.tasks.length ? (
                      <ul className="max-h-[40dvh] space-y-1 overflow-y-auto border-t border-line pt-2">
                        {shown.tasks.map((task) => (
                          <li key={task.id}>
                            <button
                              type="button"
                              onClick={() => open(task.id)}
                              className="flex w-full flex-col gap-0.5 rounded-ui px-2 py-2 text-left text-sm hover:bg-surface-2 sm:flex-row sm:items-center sm:gap-2 sm:py-1.5"
                            >
                              <span className="min-w-0 flex-1 truncate text-ink">
                                {taskTitle(task)}
                              </span>
                              <span className="flex min-w-0 items-center gap-3 text-xs text-ink-faint sm:contents">
                                {task.size ? (
                                  <span className="shrink-0 sm:w-20 sm:text-center">
                                    {task.size} - {hours(task.sizeHours)}
                                  </span>
                                ) : (
                                  <span
                                    className="hidden sm:block sm:w-20 sm:shrink-0"
                                    aria-hidden="true"
                                  />
                                )}
                                {task.responsibleName ? (
                                  <span className="min-w-0 truncate sm:w-44 sm:shrink-0">
                                    {task.responsibleName}
                                  </span>
                                ) : (
                                  <span
                                    className="hidden sm:block sm:w-44 sm:shrink-0"
                                    aria-hidden="true"
                                  />
                                )}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="border-t border-line pt-2 text-sm text-ink-soft">
                        {t('В неделе пока нет задач. Перенесите их из бэклога.')}
                      </p>
                    )}
                  </>
                ) : (
                  <p className="text-sm text-ink-soft">
                    {t('Создайте неделю, чтобы переносить в неё задачи.')}
                  </p>
                )}
              </section>
            )}
            {tab === 'week' && (
              <>
                {liveSprints.length > 1 && (
                  <Tabs
                    items={liveSprints.map((sprint) => ({
                      id: sprint.id,
                      label: `${sprint.name}${sprint.status === 'active' ? ` - ${t('Идёт')}` : ''} - ${t(
                        '{0} задач, {1} ч',
                        sprint.stats.tasks,
                        sprint.stats.plannedHours,
                      )}`,
                    }))}
                    value={shown?.id || liveSprints[0]?.id}
                    onChange={selectWeek}
                    label={t('Переключение недель')}
                    variant="pill"
                  />
                )}
                <TaskFilterBar
                  fields={filterFields}
                  values={weekFilters}
                  presets={filterPresets}
                  presetVariant="secondary"
                  scrollOnMobile
                  activePreset={weekPreset}
                  onChange={setWeekFilter}
                  onApplyPreset={(preset) => setWeekFilters({ ...EMPTY_FILTERS, ...preset.values })}
                  onReset={() => setWeekFilters(EMPTY_FILTERS)}
                />
                {shown ? (
                  <section
                    id={`sprint-${shown.id}`}
                    aria-label={shown.name}
                    {...dropProps(`sprint:${shown.id}`, true)}
                    onDrop={(event) =>
                      drop(event, (task) => {
                        if (task.sprintId !== shown.id) void moveTask(task, shown.id);
                      })
                    }
                    className={`space-y-3 rounded-ui border p-3 ${
                      over === `sprint:${shown.id}`
                        ? 'border-accent bg-accent/5'
                        : shown.status === 'active'
                          ? 'border-line bg-canvas'
                          : 'border-line bg-surface'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                      <h2 className="text-lg font-bold text-ink">{shown.name}</h2>
                      <Badge
                        tone={shown.status === 'active' ? 'accent' : 'neutral'}
                        className="rounded-full border border-line bg-surface-2 px-2 py-0.5"
                      >
                        {shown.status === 'active' ? statusLabel().active : statusLabel().planned}
                      </Badge>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="text-xs text-ink-soft">{range(shown)}</span>
                        {shown.ownerName && (
                          <span className="text-xs text-ink-soft">
                            {t('Ответственный: {0}', shown.ownerName)}
                          </span>
                        )}
                        {!canManage && (
                          <span className="text-xs text-ink-faint">
                            {t('Управлять неделей может только администратор')}
                          </span>
                        )}
                      </div>
                      {/* На телефоне действия недели сеткой 3 колонки во всю ширину без обрезки. */}
                      <div className="grid w-full grid-cols-3 gap-2 max-sm:[&_button]:px-1 sm:ml-auto sm:flex sm:w-auto sm:flex-wrap">
                        <Button size="sm" variant="secondary" disabled={busy} onClick={openAdd}>
                          <span className="sm:hidden">{t('Добавить')}</span>
                          <span className="hidden sm:inline">{t('Добавить задачу')}</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={busy || !board}
                          onClick={() => {
                            ensureFullBacklog();
                            setReturnToWeek(true);
                            selectTab('backlog');
                          }}
                        >
                          <span className="sm:hidden">{t('Из бэклога')}</span>
                          <span className="hidden sm:inline">{t('Добавить из бэклога')}</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={busy || !canManage}
                          title={
                            !canManage
                              ? t('Управлять неделей может только администратор')
                              : undefined
                          }
                          onClick={() => openEdit(shown)}
                        >
                          <span className="sm:hidden">{t('Изменить')}</span>
                          <span className="hidden sm:inline">{t('Изменить неделю')}</span>
                        </Button>
                        {shown.status === 'active' ? (
                          <>
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={busy || !canManage}
                              title={
                                !canManage
                                  ? t('Управлять неделей может только администратор')
                                  : undefined
                              }
                              onClick={() => void stopActive(shown)}
                            >
                              {t('Стоп')}
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              className="max-sm:order-first"
                              disabled={busy || !canManage}
                              title={
                                !canManage
                                  ? t('Управлять неделей может только администратор')
                                  : undefined
                              }
                              onClick={() => openComplete(shown)}
                            >
                              {t('Завершить')}
                            </Button>
                          </>
                        ) : (
                          <>
                            {active && (
                              <span className="self-center text-xs text-ink-faint max-sm:order-last max-sm:col-span-3">
                                {t('Сначала завершите текущую неделю')}
                              </span>
                            )}
                            <Button
                              size="sm"
                              variant="secondary"
                              className="max-sm:order-first"
                              disabled={busy || !canManage || Boolean(active)}
                              title={
                                !canManage
                                  ? t('Управлять неделей может только администратор')
                                  : active
                                    ? t('Сначала завершите текущую неделю')
                                    : undefined
                              }
                              onClick={() =>
                                void act(
                                  { action: 'startSprint', sprintId: shown.id },
                                  {
                                    lock: true,
                                    optimistic: (current) => ({
                                      ...current,
                                      sprints: current.sprints.map((sprint) =>
                                        sprint.id === shown.id
                                          ? { ...sprint, status: 'active' }
                                          : sprint,
                                      ),
                                    }),
                                  },
                                ).then((ok) => {
                                  if (!ok) return;
                                  selectWeek(shown.id);
                                  toasts.saved(t('Неделя запущена'));
                                })
                              }
                            >
                              {t('Запустить')}
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                    {shown.goal ? (
                      <p className="text-sm text-ink-soft max-sm:line-clamp-2">{shown.goal}</p>
                    ) : canManage ? (
                      <button
                        type="button"
                        onClick={() => openEdit(shown)}
                        className="min-h-8 self-start text-left text-sm text-ink-soft underline decoration-dotted underline-offset-4 hover:text-ink"
                      >
                        {t('Цель не задана - Задать')}
                      </button>
                    ) : (
                      <p className="text-sm text-ink-soft">{t('Цель не задана')}</p>
                    )}
                    <PlanLine sprint={shown} />
                    {shown.status === 'active' ? (
                      <SprintSummary sprint={shown} userId={currentUser.id} />
                    ) : (
                      <p className="text-xs text-ink-soft">
                        {t('Задач: {0}, часов: {1}', shown.stats.tasks, shown.stats.plannedHours)}
                      </p>
                    )}
                    <div className="grid items-start gap-2 empty:hidden xl:grid-cols-2">
                      <SprintMix sprint={shown} />
                      <Capacity
                        stats={shown.stats}
                        started={shown.status === 'active'}
                        selectedId={personFilter}
                        onSelect={setPersonFilter}
                        users={users}
                      />
                    </div>
                    {isMobile && shown.status === 'active' && weekTasks.length > 0 && (
                      <div className="sm:hidden">
                        <SegmentedControl
                          label={t('Вид недели')}
                          size="sm"
                          wrap
                          full
                          value={sprintDayView ? 'days' : 'status'}
                          onChange={(value) => setSprintDayView(value === 'days')}
                          options={[
                            { value: 'status', label: t('По статусам') },
                            { value: 'days', label: t('По дням') },
                          ]}
                        />
                      </div>
                    )}
                    {shown.status === 'active' ? (
                      weekTasks.length ? (
                        <>
                          {sprintDayView ? (
                            <div className="flex flex-col gap-4 pb-2 sm:hidden">
                              {sprintDayGroups.map((group) => (
                                <section key={group.key} aria-label={group.label}>
                                  <div className="flex items-center gap-2 px-1 pt-1 pb-2">
                                    <h3 className="text-sm font-bold text-ink">{group.label}</h3>
                                    <span className="text-xs text-ink-faint">
                                      {group.tasks.length}
                                    </span>
                                  </div>
                                  <div className="space-y-2">
                                    {group.tasks.map((task) => taskCard(task, shown.id))}
                                  </div>
                                </section>
                              ))}
                            </div>
                          ) : (
                            <>
                              <div
                                role="group"
                                aria-label={t('Статусы недели')}
                                className="flex gap-2 overflow-x-auto pb-1 sm:hidden [&::-webkit-scrollbar]:hidden"
                                style={{ scrollbarWidth: 'none' }}
                              >
                                {boardStatusColumns(shown.tasks).map((column, index) => {
                                  const count = weekTasks.filter(
                                    (task) => taskStatus(task.status) === column.value,
                                  ).length;
                                  const active = sprintStatusIdx === index;
                                  return (
                                    <button
                                      key={column.value}
                                      type="button"
                                      aria-pressed={active}
                                      onClick={() => {
                                        setSprintStatusIdx(index);
                                        scrollToSprintStatus(column.value);
                                      }}
                                      className={`min-h-11 shrink-0 rounded-full border px-3.5 text-xs font-semibold whitespace-nowrap transition-colors duration-fast ${
                                        active
                                          ? 'border-ink bg-ink text-canvas'
                                          : 'border-line bg-surface text-ink-soft'
                                      }`}
                                    >
                                      {column.label} - {count}
                                    </button>
                                  );
                                })}
                              </div>
                              <div
                                ref={boardScrollRef}
                                onScroll={syncSprintStatusIdx}
                                className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-2"
                              >
                                {boardStatusColumns(shown.tasks).map((column) => {
                                  const key = `status:${column.value}`;
                                  const tasks = weekTasks.filter(
                                    (task) => taskStatus(task.status) === column.value,
                                  );
                                  return (
                                    <BoardColumn
                                      key={column.value}
                                      aria-label={column.label}
                                      data-sprint-status={column.value}
                                      headingLevel={3}
                                      dragOver={over === key}
                                      {...dropProps(key, true)}
                                      onDrop={(event) =>
                                        drop(event, (task) => {
                                          if (task.sprintId === shown.id)
                                            void moveStatus(task, column.value);
                                          else void moveTask(task, shown.id);
                                        })
                                      }
                                      title={column.label}
                                      count={tasks.length}
                                      className={`min-h-24 snap-start ${isMobile ? 'w-full max-w-none shrink-0' : 'min-w-60 flex-1'}`}
                                    >
                                      {tasks.length ? (
                                        tasks.map((task) => taskCard(task, shown.id))
                                      ) : (
                                        <p className="px-1 py-3 text-xs text-ink-faint">
                                          {t('Перетащите задачу сюда')}
                                        </p>
                                      )}
                                    </BoardColumn>
                                  );
                                })}
                              </div>
                            </>
                          )}
                        </>
                      ) : shown.tasks.length ? (
                        <div className="rounded-ui border border-line bg-surface p-4 text-center">
                          <p className="text-sm text-ink-soft">{t('Нет задач по фильтру')}</p>
                          <Button
                            variant="secondary"
                            size="sm"
                            className="mt-3"
                            onClick={() => setWeekFilters(EMPTY_FILTERS)}
                          >
                            {t('Сбросить фильтры')}
                          </Button>
                        </div>
                      ) : (
                        <p className="text-sm text-ink-soft">
                          {t('В неделе пока нет задач. Перенесите их из бэклога.')}
                        </p>
                      )
                    ) : weekTasks.length ? (
                      <div className="grid gap-2 lg:grid-cols-2">
                        {weekTasks.map((task) => taskCard(task, shown.id))}
                      </div>
                    ) : (
                      <p className="text-sm text-ink-soft">
                        {shown.tasks.length
                          ? t('Нет задач по фильтру')
                          : t('В неделе пока нет задач. Перенесите их из бэклога.')}
                      </p>
                    )}
                  </section>
                ) : (
                  <EmptyState
                    title={t('Активного спринта нет')}
                    description={t('Создайте и запустите спринт, чтобы собрать план недели.')}
                  />
                )}
              </>
            )}

            {(tab === 'backlog' || tab === 'plan') && (
              <div
                className={
                  tab === 'plan' ? 'min-w-0 space-y-3 xl:col-start-2 xl:row-start-1' : 'space-y-4'
                }
              >
                {returnToWeek && shown && (
                  <Notice>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="min-w-0 flex-1">
                        {t('Выберите задачи для «{0}»', shown.name)}
                      </span>
                      <Button size="sm" variant="text" onClick={() => setReturnToWeek(false)}>
                        {t('Отмена')}
                      </Button>
                    </div>
                  </Notice>
                )}
                {shown ? (
                  <section
                    aria-label={t('Текущая неделя')}
                    data-sprint-drop="week"
                    {...dropProps(`sprint:${shown.id}`, true)}
                    onDrop={(event) =>
                      drop(event, (task) => {
                        if (task.sprintId !== shown.id) void moveTask(task, shown.id);
                      })
                    }
                    style={{
                      top: isMobile
                        ? 'var(--page-header-h,0px)'
                        : 'calc(var(--page-header-h,0px) + 3.5rem)',
                    }}
                    className={`${isMobile && selected.size ? 'static' : 'sticky'} z-20 space-y-2 rounded-ui border bg-surface p-3 shadow-rest ${
                      over === `sprint:${shown.id}` ? 'border-accent bg-accent/5' : 'border-line'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-3">
                      <div className="w-full min-w-0 sm:w-auto sm:flex-1">
                        <h2 className="text-base font-bold text-ink">{shown.name}</h2>
                        <p className="text-xs text-ink-soft">
                          {range(shown)} -{' '}
                          {t(
                            '{0} из {1} ч',
                            shown.stats.plannedHours,
                            shown.stats.people.filter((person) => person.id !== 'unassigned')
                              .length * SPRINT_CAPACITY_HOURS,
                          )}
                        </p>
                      </div>
                      <SelectField
                        size="sm"
                        className="w-full max-w-full sm:w-56"
                        aria-label={t('Неделя для бэклога')}
                        value={shown.id}
                        options={liveSprints.map((sprint) => ({
                          value: sprint.id,
                          label: sprint.name,
                        }))}
                        onChange={(event) => selectWeek(event.target.value)}
                      />
                    </div>
                    <p className="text-xs text-ink-soft">
                      {over === `sprint:${shown.id}`
                        ? t('Отпустите, чтобы добавить в неделю')
                        : isMobile
                          ? t('Отметьте задачи и нажмите «В неделю»')
                          : t('Перетащите задачу сюда')}
                    </p>
                  </section>
                ) : (
                  <section className="flex flex-wrap items-center gap-3 rounded-ui border border-line bg-surface p-3">
                    <div className="min-w-0 flex-1">
                      <h2 className="text-base font-bold text-ink">
                        {t('Текущая неделя не выбрана')}
                      </h2>
                      <p className="text-xs text-ink-soft">
                        {board.canCreateForOthers
                          ? t('Создайте неделю, чтобы переносить в неё задачи.')
                          : t('Создавать недели может только администратор')}
                      </p>
                    </div>
                    {board.canCreateForOthers && (
                      <Button size="sm" onClick={openCreate}>
                        {t('Создать неделю')}
                      </Button>
                    )}
                  </section>
                )}
                <TaskFilterBar
                  fields={filterFields}
                  values={backlogFilters}
                  presets={filterPresets}
                  presetVariant="secondary"
                  scrollOnMobile
                  activePreset={backlogPreset}
                  onChange={setBacklogFilter}
                  onApplyPreset={(preset) => {
                    ensureFullBacklog();
                    setBacklogFilters({ ...EMPTY_FILTERS, ...preset.values });
                    setBacklogLimit(BACKLOG_PAGE);
                  }}
                  onReset={() => setBacklogFilters(EMPTY_FILTERS)}
                />
                <section
                  id="sprint-backlog"
                  aria-label={t('Бэклог')}
                  {...dropProps('backlog', true)}
                  onDrop={(event) =>
                    drop(event, (task) => {
                      if (task.sprintId) void moveTask(task, 'backlog');
                    })
                  }
                  className={`space-y-3 rounded-ui border ${
                    over === 'backlog' ? 'border-accent bg-accent/5' : 'border-transparent'
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-bold text-ink">{t('Бэклог')}</h2>
                    {over === 'backlog' && (
                      <span role="status" className="text-xs text-accent-text">
                        {t('Отпустите, чтобы вернуть в бэклог')}
                      </span>
                    )}
                    {backlogTasks.length > 0 && (
                      <Button
                        size="sm"
                        variant="text"
                        className="max-sm:ml-auto"
                        onClick={() =>
                          setSelected((current) => {
                            const next = new Set(current);
                            for (const task of visibleBacklogTasks) {
                              if (allVisibleSelected) next.delete(task.id);
                              else next.add(task.id);
                            }
                            return next;
                          })
                        }
                      >
                        {allVisibleSelected
                          ? t('Снять выбор')
                          : t('Выбрать на странице ({0})', visibleBacklogTasks.length)}
                      </Button>
                    )}
                    <span className="text-xs text-ink-soft max-sm:basis-full">
                      {t('Задач: {0}', backlogStats.tasks)}
                      {backlogStats.unsized > 0 && (
                        <span className="text-warning-text">
                          {' - '}
                          {t('{0} без размера', backlogStats.unsized)}
                        </span>
                      )}
                      {backlogStats.plannedHours > 0 && (
                        <>
                          {' - '}
                          {t(
                            '{0} ч у {1} задач',
                            backlogStats.plannedHours,
                            Math.max(0, backlogStats.tasks - backlogStats.unsized),
                          )}
                        </>
                      )}
                    </span>
                  </div>
                  {selected.size > 0 && (
                    <div
                      data-sprint-bulk
                      className={`sticky z-10 flex flex-wrap items-center gap-2 rounded-ui border border-line bg-surface p-2 shadow-lift ${
                        isMobile
                          ? 'top-[var(--page-header-h,0px)]'
                          : shown
                            ? 'top-[calc(var(--page-header-h,0px)+10rem)]'
                            : 'top-[calc(var(--page-header-h,0px)+3.5rem)]'
                      }`}
                    >
                      <span className="text-sm text-ink">{t('Выбрано: {0}', selected.size)}</span>
                      {shown && (
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={busy}
                          onClick={async () => {
                            if ((await moveBulk(shown.id)) && returnToWeek) {
                              setReturnToWeek(false);
                              selectTab('week');
                            }
                          }}
                        >
                          {t('В текущую неделю')}
                        </Button>
                      )}
                      <SelectField
                        size="sm"
                        className="min-w-0 flex-[1_1_9rem] sm:w-40 sm:flex-none"
                        aria-label={t('Размер выбранных')}
                        value=""
                        placeholder={t('Поставить размер')}
                        disabled={busy}
                        options={TASK_SIZES.map((size) => ({
                          value: size,
                          label:
                            size === 'XL'
                              ? t('XL (разбить)')
                              : `${size} (${sizeHours[size]} ${t('ч')})`,
                        }))}
                        onChange={(event) => void setSizeBulk(event.target.value as TaskSize)}
                      />
                      <SelectField
                        size="sm"
                        className="min-w-0 flex-[1_1_9rem] sm:w-44 sm:flex-none"
                        aria-label={t('Исполнитель выбранных')}
                        value=""
                        placeholder={t('Назначить')}
                        disabled={busy}
                        options={users.map((user) => ({ value: user.id, label: user.name }))}
                        onChange={(event) => void assignBulk(event.target.value)}
                      />
                      {targets.length > 0 && (
                        <SelectField
                          size="sm"
                          className="min-w-0 flex-[1_1_9rem] sm:w-44 sm:flex-none"
                          aria-label={t('Перенести выбранные')}
                          value=""
                          placeholder={t('Перенести в неделю')}
                          disabled={busy}
                          options={targets.map((sprint) => ({
                            value: sprint.id,
                            label: sprint.name,
                          }))}
                          onChange={(event) => void moveBulk(event.target.value)}
                        />
                      )}
                      <Button size="sm" variant="text" onClick={() => setSelected(new Set())}>
                        {t('Сбросить выбор')}
                      </Button>
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <SearchField
                      size="sm"
                      className="min-w-48 flex-1"
                      label={t('Поиск в бэклоге')}
                      placeholder={t('Поиск в бэклоге')}
                      value={search}
                      onChange={(value) => {
                        ensureFullBacklog();
                        setSearch(value);
                        setBacklogLimit(BACKLOG_PAGE);
                      }}
                    />
                    <SelectField
                      size="sm"
                      className="w-48"
                      aria-label={t('Сортировка бэклога')}
                      value={sort}
                      options={[
                        { value: 'priority', label: t('По приоритету') },
                        { value: 'deadline', label: t('По сроку') },
                        { value: 'unsized', label: t('Без размера сначала') },
                        { value: 'size', label: t('Сначала крупные') },
                        { value: 'title', label: t('По названию') },
                      ]}
                      onChange={(event) => chooseSort(event.target.value as BacklogSort)}
                    />
                    <SelectField
                      size="sm"
                      className="w-48"
                      aria-label={t('Группировка бэклога')}
                      value={groupBy}
                      options={[
                        { value: 'none', label: t('Без группировки') },
                        { value: 'project', label: t('По проекту') },
                        { value: 'assignee', label: t('По исполнителю') },
                      ]}
                      onChange={(event) => {
                        ensureFullBacklog();
                        setGroupBy(event.target.value as typeof groupBy);
                      }}
                    />
                  </div>
                  {visibleBacklogTasks.length ? (
                    backlogCards ? (
                      <div className="space-y-2">
                        {backlogGroups.map((group) => (
                          <Fragment key={group.key || 'all'}>
                            {groupBy !== 'none' && (
                              <h3 className="pt-2 text-sm font-medium text-ink">
                                {group.label} - {group.tasks.length}
                              </h3>
                            )}
                            {group.tasks.map((task) => taskCard(task, 'backlog'))}
                          </Fragment>
                        ))}
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full min-w-[70rem] table-fixed border-collapse text-left text-sm text-ink [&_td+td]:border-l [&_td+td]:border-line [&_th+th]:border-l [&_th+th]:border-line">
                          <colgroup>
                            <col className="w-12" />
                            <col />
                            <col className="w-20" />
                            <col className="w-24" />
                            <col className="w-40" />
                            <col className="w-34" />
                            <col className="w-28" />
                            <col className="w-36" />
                          </colgroup>
                          <thead>
                            <tr className="border-b border-line">
                              <th scope="col" className="sticky left-0 z-20 w-12 bg-canvas">
                                <span className="sr-only">{t('Выбор')}</span>
                              </th>
                              <th
                                scope="col"
                                className="sticky left-12 z-20 border-r border-line bg-canvas p-0 text-left"
                              >
                                <button
                                  type="button"
                                  onClick={() => chooseSort('title')}
                                  className="flex h-8 w-full items-center px-2 text-left text-whisper font-bold uppercase tracking-widest text-ink-faint transition-colors duration-fast hover:text-ink"
                                >
                                  {t('Задача')}
                                </button>
                              </th>
                              <th
                                scope="col"
                                className="h-8 px-2 text-left text-whisper font-bold uppercase tracking-widest text-ink-faint"
                              >
                                {t('Приоритет')}
                              </th>
                              <th
                                scope="col"
                                className="h-8 px-2 text-left text-whisper font-bold uppercase tracking-widest text-ink-faint"
                              >
                                {t('Тип')}
                              </th>
                              <th
                                scope="col"
                                className="h-8 px-2 text-left text-whisper font-bold uppercase tracking-widest text-ink-faint"
                              >
                                {t('Исполнитель')}
                              </th>
                              <th scope="col" className="p-0 text-left">
                                <button
                                  type="button"
                                  onClick={() => chooseSort('deadline')}
                                  className="flex h-8 w-full items-center px-2 text-left text-whisper font-bold uppercase tracking-widest text-ink-faint transition-colors duration-fast hover:text-ink"
                                >
                                  {t('Срок')}
                                </button>
                              </th>
                              <th scope="col" className="p-0 text-left">
                                <button
                                  type="button"
                                  onClick={() => chooseSort('size')}
                                  className="flex h-8 w-full items-center px-2 text-left text-whisper font-bold uppercase tracking-widest text-ink-faint transition-colors duration-fast hover:text-ink"
                                >
                                  {t('Размер')}
                                </button>
                              </th>
                              <th
                                scope="col"
                                className="h-8 px-2 text-left text-whisper font-bold uppercase tracking-widest text-ink-faint"
                              >
                                {t('Неделя')}
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {backlogGroups.map((group) => (
                              <Fragment key={group.key || 'all'}>
                                {groupBy !== 'none' && (
                                  <tr className="bg-surface-2">
                                    <td
                                      colSpan={8}
                                      className="border-b border-line py-1 pl-6 pr-2 text-sm font-medium text-ink"
                                    >
                                      {group.label} - {group.tasks.length}
                                    </td>
                                  </tr>
                                )}
                                {group.tasks.map((task) => taskCard(task, 'backlog'))}
                              </Fragment>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )
                  ) : (
                    <p className="text-sm text-ink-soft">
                      {query || hasFilters ? t('Ничего не найдено по фильтру') : t('Бэклог пуст.')}
                    </p>
                  )}
                  {(board?.backlogPartial || listedBacklog.length > visibleBacklogTasks.length) && (
                    <Button
                      variant="secondary"
                      className="max-sm:w-full"
                      onClick={() => {
                        ensureFullBacklog();
                        setBacklogLimit((limit) => limit + BACKLOG_PAGE);
                      }}
                    >
                      {t('Показать ещё')}
                    </Button>
                  )}
                </section>
              </div>
            )}

            {tab === 'history' && (
              <section aria-label={t('История недель')} className="space-y-2">
                <h2 className="text-lg font-bold text-ink">{t('История недель')}</h2>
                {completed.length ? (
                  <>
                    <SprintCompare sprints={completed} />
                    {completed.map((sprint) => (
                      <SprintHistoryCard
                        key={sprint.id}
                        sprint={sprint}
                        allSprints={board?.sprints || []}
                        busy={busy}
                        onReopen={(item) => void reopenCompleted(item)}
                        onCarry={(item, taskIds, targetId) =>
                          void carryCompleted(item, taskIds, targetId)
                        }
                        onOpen={(taskId) => void open(taskId)}
                      />
                    ))}
                  </>
                ) : (
                  <EmptyState title={t('Завершённых недель пока нет')} />
                )}
              </section>
            )}
          </>
        )}
      </div>

      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title={t('Задача в неделю')}
        description={shown ? t('Задача сразу попадёт в «{0}»', shown.name) : ''}
        footer={
          <>
            <Button variant="secondary" onClick={() => setAddOpen(false)}>
              {t('Отмена')}
            </Button>
            <Button
              disabled={adding || !addTitle.trim() || !addProject || !addSize}
              loading={adding}
              onClick={() => void createInSprint()}
            >
              {t('Добавить')}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <TextField
            label={t('Название')}
            value={addTitle}
            onChange={(event) => setAddTitle(event.target.value)}
            placeholder={t('Что нужно сделать')}
            autoFocus
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !adding) void createInSprint();
            }}
          />
          <SelectField
            label={t('Проект')}
            variant="boxed"
            value={addProject}
            onChange={(event) => setAddProject(event.target.value)}
            options={projectChoices.map((project) => ({
              value: project.id,
              label: project.name,
            }))}
            placeholder={t('Выберите проект')}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              label={t('Исполнитель')}
              variant="boxed"
              value={addAssignee}
              onChange={(event) => setAddAssignee(event.target.value)}
              options={[
                { value: '', label: '—' },
                ...users.map((user) => ({ value: user.id, label: user.name })),
              ]}
            />
            <SelectField
              label={t('Размер')}
              variant="boxed"
              value={addSize}
              onChange={(event) => setAddSize(event.target.value)}
              options={sizeOptions(SPRINT_SIZES, sizeHours)}
            />
          </div>
        </div>
      </Modal>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={editing ? t('Изменить неделю') : t('Новая неделя')}
        description={
          editing
            ? t('Название, цель и даты можно менять до завершения недели.')
            : t('Неделя появится в плане. Запустить её можно, когда задачи собраны.')
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              {t('Отмена')}
            </Button>
            <Button disabled={busy} onClick={() => void saveSprint()}>
              {editing ? t('Сохранить') : t('Создать')}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <TextField
            label={t('Название')}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={t('Например, неделя 12')}
            // Имя подставлено по датам: сразу выделено, чтобы переписать одним набором.
            autoFocus
            onFocus={(event) => event.currentTarget.select()}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !busy) void saveSprint();
            }}
          />
          <TextArea
            label={t('Цель недели')}
            value={goal}
            onChange={(event) => setGoal(event.target.value)}
            placeholder={t('Что должно измениться к концу недели')}
          />
          {!editing && previousSprint && (
            <Button
              size="sm"
              variant="secondary"
              className="-mt-2 self-start max-sm:w-full"
              icon={<Copy size={14} strokeWidth={1.7} />}
              onClick={() => {
                setGoal(previousSprint.goal);
                if (board?.canCreateForOthers && previousSprint.ownerId)
                  setResponsibleId(previousSprint.ownerId);
              }}
            >
              {t('Скопировать из «{0}»', previousSprint.name)}
            </Button>
          )}
          <SelectField
            label={t('Ответственный')}
            variant="boxed"
            value={responsibleId}
            onChange={(event) => setResponsibleId(event.target.value)}
            options={users
              .filter((user) => board?.canCreateForOthers || user.id === currentUser.id)
              .map((user) => ({ value: user.id, label: user.name }))}
            placeholder={t('Выберите ответственного')}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <DateField
              label={t('Дата начала')}
              variant="boxed"
              withTime
              value={dateStart}
              onChange={setDateStart}
            />
            <DateField
              label={t('Дата окончания')}
              variant="boxed"
              withTime
              value={dateEnd}
              onChange={setDateEnd}
            />
          </div>
          <p className="text-xs text-ink-soft">
            {t('Обычно это понедельник и воскресенье одной недели.')}
          </p>
          {!editing && carryTasks.length > 0 && (
            <div className="space-y-2 border-t border-line pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium text-ink">
                  {t('Перенести из «{0}»', carrySource?.name || '')}
                </p>
                <div className="flex gap-1">
                  <Button
                    size="sm"
                    variant="quiet"
                    onClick={() => setCarrySelected(new Set(carryTasks.map((task) => task.id)))}
                  >
                    {t('Все')}
                  </Button>
                  <Button size="sm" variant="quiet" onClick={() => setCarrySelected(new Set())}>
                    {t('Ничего')}
                  </Button>
                </div>
              </div>
              <div className="max-h-40 space-y-1 overflow-y-auto">
                {carryTasks.map((task) => (
                  <Checkbox
                    key={task.id}
                    className="w-full justify-start"
                    checked={carrySelected.has(task.id)}
                    onChange={() =>
                      setCarrySelected((current) => {
                        const next = new Set(current);
                        if (next.has(task.id)) next.delete(task.id);
                        else next.add(task.id);
                        return next;
                      })
                    }
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="min-w-0 flex-1 truncate">{task.title}</span>
                      <span className="shrink-0 text-whisper text-ink-soft">
                        {task.size ? `${task.size} - ${hours(task.sizeHours)}` : t('без размера')} -{' '}
                        {task.responsibleName || t('Не назначен')}
                      </span>
                    </span>
                  </Checkbox>
                ))}
              </div>
              {carryOverload.length > 0 && (
                <Notice tone="warning">
                  {t(
                    'Перегрузка: {0}. Лимит {1} ч на человека.',
                    carryOverload
                      .map((person) => `${person.name}: ${hours(round(person.hours))}`)
                      .join('; '),
                    SPRINT_CAPACITY_HOURS,
                  )}
                </Notice>
              )}
              <p className="text-xs text-ink-soft">
                {t('В истории старой недели задачи останутся с пометкой о переносе.')}
              </p>
            </div>
          )}
          {createError && (
            <p role="alert" className="text-sm text-danger-text">
              {createError}
            </p>
          )}
        </div>
      </Modal>

      <Modal
        open={Boolean(completing)}
        onClose={() => setCompleting(null)}
        title={t('Завершить «{0}»?', completing?.name || '')}
        description={
          completing?.tasks.some((task) => !task.done)
            ? t('Выберите, куда перейти незавершённым задачам. Завершённые останутся в истории.')
            : t('Все задачи недели завершены. Неделя уйдёт в историю.')
        }
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCompleting(null)}>
              {t('Отмена')}
            </Button>
            <Button
              disabled={busy || completing?.status !== 'active'}
              onClick={() => void completeSprint()}
            >
              {t('Завершить неделю')}
            </Button>
          </>
        }
      >
        {completing && (
          <div className="space-y-4">
            {completionError && <Notice tone="warning">{completionError}</Notice>}
            <TextArea
              label={t('Итог недели')}
              value={completionResult}
              onChange={(event) => setCompletionResult(event.target.value)}
              placeholder={t('Что сделали, что не сделали и почему')}
              hint={t(
                'Итог сохранится в истории недели и уйдёт комментарием в задачу недели в Битриксе.',
              )}
            />
            <div className="rounded-ui border border-line bg-surface p-3 text-sm">
              <p className="text-ink-soft">
                {completing.goal ? t('Цель: {0}', completing.goal) : t('Цель не задана')}
              </p>
              <div className="mt-1 flex flex-wrap gap-x-2 gap-y-1 text-ink-soft">
                <span className="whitespace-nowrap">
                  {t('Задач: {0} из {1}', completing.stats.done, completing.stats.tasks)}
                </span>
                <span aria-hidden className="text-ink-faint">
                  -
                </span>
                <span className="whitespace-nowrap">
                  {t('план {0} ч', completing.stats.plannedHours)}
                </span>
                <span aria-hidden className="text-ink-faint">
                  -
                </span>
                <span className="whitespace-nowrap">
                  {t('сделано {0} ч', completing.stats.doneHours)}
                </span>
              </div>
              {(() => {
                const people = completing.stats.people.filter(
                  (person) => person.id !== 'unassigned',
                ).length;
                const capacity = people * SPRINT_CAPACITY_HOURS;
                return (
                  <p className="mt-1 text-ink-soft">
                    {t(
                      'Ёмкость {0} ч по людям с задачами, свободно {1} ч',
                      capacity,
                      Math.max(0, capacity - completing.stats.plannedHours),
                    )}
                  </p>
                );
              })()}
            </div>
            {completing.tasks.some((task) => !task.done) ? (
              <>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      setDestinations(
                        Object.fromEntries(
                          completing.tasks
                            .filter((task) => !task.done)
                            .map((task) => [task.id, 'backlog']),
                        ),
                      )
                    }
                  >
                    {t('Все в бэклог')}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!completionTargets.length}
                    onClick={() =>
                      setDestinations(
                        Object.fromEntries(
                          completing.tasks
                            .filter((task) => !task.done)
                            .map((task) => [task.id, completionTargets[0].id]),
                        ),
                      )
                    }
                  >
                    {t('Все в следующую неделю')}
                  </Button>
                </div>
                <ul
                  data-sprint-completion-list
                  className="max-h-[min(28rem,50dvh)] space-y-2 overflow-y-auto pr-1"
                >
                  {completing.tasks
                    .filter((task) => !task.done)
                    .map((task) => (
                      <li
                        key={task.id}
                        className="flex flex-wrap items-center gap-3 rounded-ui border border-line p-2"
                      >
                        <span className="min-w-0 flex-1 text-sm text-ink">{taskTitle(task)}</span>
                        <SelectField
                          size="sm"
                          className="w-52"
                          aria-label={t('Куда перенести {0} после завершения', task.title)}
                          value={destinations[task.id] || 'backlog'}
                          options={[
                            { value: 'backlog', label: t('Бэклог') },
                            ...completionTargets.map((sprint) => ({
                              value: sprint.id,
                              label: sprint.name,
                            })),
                          ]}
                          onChange={(event) =>
                            setDestinations((current) => ({
                              ...current,
                              [task.id]: event.target.value,
                            }))
                          }
                        />
                      </li>
                    ))}
                </ul>
              </>
            ) : null}
          </div>
        )}
      </Modal>
      {modal}
    </div>
  );
}
