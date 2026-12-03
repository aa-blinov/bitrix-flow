'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { GripVertical } from 'lucide-react';
import LoadingState from '@/components/LoadingState';
import { Avatar } from '@/components/monos/Avatar';
import { Badge } from '@/components/monos/Badge';
import { Button } from '@/components/monos/Button';
import { DateField } from '@/components/monos/DateField';
import { Modal } from '@/components/monos/Modal';
import { Notice } from '@/components/monos/Notice';
import { Progress } from '@/components/monos/Progress';
import { SelectField } from '@/components/monos/SelectField';
import { TextArea } from '@/components/monos/TextArea';
import { TextField } from '@/components/monos/TextField';
import { useConfirm } from '@/components/monos/confirm-dialog';
import { useTaskToasts } from '@/components/monos/toast';
import { mapBxPriority } from '@/lib/bitrix24';
import { dateFormat, t } from '@/lib/i18n';
import { mapBitrixTaskStatus } from '@/lib/task-status';
import type { BxTask } from '@/types/bitrix';
import {
  SIZE_HOURS,
  SPRINT_CAPACITY_HOURS,
  SPRINT_SIZES,
  nextSprintDates,
  sprintStats,
  type Sprint,
  type SprintBoard,
  type SprintSize,
  type SprintStats,
  type SprintTask,
} from '@/lib/sprint-shared';
import { PRIORITY_LABELS } from '@/types/bitrix';
import { useKanbanStore } from '@/store/kanban';
import { useTaskModal } from './shared';

const DAY = dateFormat({ day: 'numeric', month: 'short' });
const portalDay = (value: string) => DAY.format(new Date(`${value.slice(0, 10)}T12:00:00`));
const range = (sprint: Sprint) =>
  sprint.dateStart && sprint.dateEnd
    ? `${portalDay(sprint.dateStart)} – ${portalDay(sprint.dateEnd)}`
    : '';
const statusLabel = () => ({
  active: t('Идёт'),
  planned: t('Запланирован'),
  completed: t('Завершён'),
});
const taskStatus = (value: string) => mapBitrixTaskStatus(String(value));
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

function Capacity({ stats }: { stats: SprintStats }) {
  const unassigned = stats.people.find((person) => person.id === 'unassigned');
  return (
    <section
      aria-label={t('Ёмкость спринта')}
      className="space-y-2 rounded-ui border border-line bg-surface p-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-bold text-ink">{t('Ёмкость по людям')}</h3>
        <span className="text-xs text-ink-soft">
          {t('Лимит: {0} ч на человека', SPRINT_CAPACITY_HOURS)}
        </span>
      </div>
      {stats.people.length ? (
        <ul aria-label={t('Ёмкость по людям')} className="flex flex-wrap gap-2">
          {stats.people.map((person) =>
            person.id === 'unassigned' ? null : (
              <li
                key={person.id}
                className={`rounded-ui border px-2 py-1 text-xs ${
                  person.overloaded
                    ? 'border-danger/40 bg-danger/10 text-danger-text'
                    : 'border-line text-ink'
                }`}
              >
                <span className="font-medium">{person.name}</span>: {hours(person.hours)} /{' '}
                {hours(SPRINT_CAPACITY_HOURS)}, {t('готово {0} ч', person.doneHours)}
                {person.overloaded && (
                  <span className="ml-1 font-bold">
                    {t('Перегрузка: {0} ч при лимите {1} ч', person.hours, SPRINT_CAPACITY_HOURS)}
                  </span>
                )}
              </li>
            ),
          )}
        </ul>
      ) : null}
      {unassigned && (
        <p role="status" className="rounded-ui bg-warning/10 px-2 py-1 text-xs text-warning-text">
          {t(
            'Без исполнителя: задач {0}, часов {1}. Ёмкость проверить нельзя.',
            unassigned.tasks,
            unassigned.hours,
          )}
        </p>
      )}
      {stats.unsized > 0 && (
        <p className="text-xs text-ink-soft">{t('Без размера: {0}', stats.unsized)}</p>
      )}
    </section>
  );
}

function SprintTaskCard({
  task,
  place,
  sprints,
  users,
  activeSprintId,
  busy,
  dragging,
  onOpen,
  onSize,
  onAssignee,
  onMove,
  onStatus,
  onDragStart,
  onDragEnd,
}: {
  task: SprintTask;
  place: string;
  sprints: Sprint[];
  users: Array<{ id: string; name: string }>;
  activeSprintId?: string;
  busy: boolean;
  dragging: boolean;
  onOpen: () => void;
  onSize: (size: SprintSize | '') => void;
  onAssignee: (userId: string) => void;
  onMove: (to: string) => void;
  onStatus: (status: string) => void;
  onDragStart: (event: React.DragEvent, taskId: string) => void;
  onDragEnd: () => void;
}) {
  const priorityValue = mapBxPriority(task.priority);
  const priority = PRIORITY_LABELS[priorityValue];
  const targets = [
    { value: 'backlog', label: t('Бэклог') },
    ...sprints
      .filter((sprint) => sprint.status !== 'completed')
      .map((sprint) => ({ value: sprint.id, label: sprint.name })),
  ];
  return (
    <article
      data-task-id={task.id}
      draggable={!busy}
      onDragStart={(event) => onDragStart(event, task.id)}
      onDragEnd={onDragEnd}
      className={`space-y-2 rounded-ui border border-line bg-surface p-3 shadow-rest ${
        dragging ? 'opacity-40' : ''
      }`}
    >
      <div className="flex items-start gap-2">
        <GripVertical
          size={14}
          strokeWidth={1.7}
          className="mt-0.5 shrink-0 text-ink-faint"
          aria-hidden
        />
        <button
          type="button"
          onClick={onOpen}
          className={`min-w-0 flex-1 text-left text-sm font-medium leading-snug text-ink hover:underline ${
            task.done ? 'line-through' : ''
          }`}
        >
          {task.title}
        </button>
        {task.size && (
          <Badge tone="neutral" className="shrink-0">
            {task.size} · {hours(SIZE_HOURS[task.size])}
          </Badge>
        )}
      </div>
      {task.description && (
        <p className="line-clamp-1 text-xs text-ink-soft" title={task.description}>
          {task.description}
        </p>
      )}
      <p className="truncate text-xs font-medium text-ink-soft" title={task.projectName}>
        {task.projectName || t('Без проекта')}
      </p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-soft">
        <span className="inline-flex min-w-0 items-center gap-1">
          {task.responsibleName ? (
            <>
              <Avatar name={task.responsibleName} size="xs" />
              <span className="max-w-40 truncate">{task.responsibleName}</span>
            </>
          ) : (
            <span className="text-warning-text">{t('Не назначен')}</span>
          )}
        </span>
        {priorityValue !== 'medium' && priority && (
          <span className={priority.color}>{priority.label}</span>
        )}
        <span>{task.deadline ? portalDay(task.deadline) : t('Без срока')}</span>
        {task.estimateHours > 0 && <span>{t('Оценка Битрикс: {0} ч', task.estimateHours)}</span>}
      </div>
      <div className="flex flex-wrap gap-2">
        <SelectField
          size="sm"
          className="w-24"
          aria-label={t('Размер задачи {0}', task.title)}
          value={task.size || ''}
          disabled={busy}
          options={[
            { value: '', label: t('Без размера') },
            ...SPRINT_SIZES.map((size) => ({
              value: size,
              label: `${size} · ${SIZE_HOURS[size]} ${t('ч')}`,
            })),
          ]}
          onChange={(event) => onSize(event.target.value as SprintSize | '')}
        />
        <SelectField
          size="sm"
          className="min-w-40 flex-1"
          aria-label={t('Исполнитель задачи {0}', task.title)}
          value={task.responsibleId}
          disabled={busy}
          options={[
            { value: '', label: t('Не назначен') },
            ...users.map((user) => ({ value: user.id, label: user.name })),
          ]}
          onChange={(event) => onAssignee(event.target.value)}
        />
        {activeSprintId === place && (
          <SelectField
            size="sm"
            className="min-w-36 flex-1"
            aria-label={t('Статус задачи {0}', task.title)}
            value={taskStatus(task.status)}
            disabled={busy}
            options={taskStatusOptions()}
            onChange={(event) => onStatus(event.target.value)}
          />
        )}
        <SelectField
          size="sm"
          className="min-w-36 flex-1"
          aria-label={t('Куда перенести {0}', task.title)}
          value={place}
          disabled={busy}
          options={targets}
          onChange={(event) => onMove(event.target.value)}
        />
      </div>
    </article>
  );
}

/** Недельные спринты на тегах Битрикса: активная доска, план, история и бэклог. */
export default function ProjectSprints() {
  const toasts = useTaskToasts();
  const confirm = useConfirm();
  const tasksVersion = useKanbanStore((state) => state.tasksVersion);
  const users = useKanbanStore((state) => state.users);
  const currentUser = useKanbanStore((state) => state.currentUser);
  const [board, setBoard] = useState<SprintBoard | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<Sprint | null>(null);
  const [createError, setCreateError] = useState('');
  const [projectFilter, setProjectFilter] = useState('all');
  const [backlogLimit, setBacklogLimit] = useState(50);
  const [name, setName] = useState('');
  const [goal, setGoal] = useState('');
  const [responsibleId, setResponsibleId] = useState('');
  const [dateStart, setDateStart] = useState('');
  const [dateEnd, setDateEnd] = useState('');
  const [completing, setCompleting] = useState<Sprint | null>(null);
  const [destinations, setDestinations] = useState<Record<string, string>>({});
  const { open, modal } = useTaskModal();
  const request = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    try {
      const response = await fetch('/api/sprints', { signal: controller.signal });
      if (!response.ok) throw new Error(`HTTP_${response.status}`);
      const data = (await response.json()) as SprintBoard;
      if (!controller.signal.aborted) {
        setBoard(data);
        setFailed(false);
      }
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
    return () => request.current?.abort();
  }, [load, tasksVersion]);

  async function act(body: Record<string, unknown>) {
    setBusy(true);
    try {
      const response = await fetch('/api/sprints', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.message || data?.error || `HTTP_${response.status}`);
      useKanbanStore.getState().bumpTasksVersion();
      return true;
    } catch (error) {
      toasts.failed(t('Не удалось выполнить действие.'), error);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const allTasks = board
    ? [...board.backlog, ...board.sprints.flatMap((sprint) => sprint.tasks)]
    : [];
  const findTask = (taskId: string) => allTasks.find((task) => task.id === taskId);
  const active = board?.sprints.find((sprint) => sprint.status === 'active');
  const planned = (board?.sprints || [])
    .filter((sprint) => sprint.status === 'planned')
    .sort((a, b) => (a.dateStart || '').localeCompare(b.dateStart || ''));
  const completed = (board?.sprints || [])
    .filter((sprint) => sprint.status === 'completed')
    .sort((a, b) => (b.dateEnd || '').localeCompare(a.dateEnd || ''));
  const targets = (board?.sprints || []).filter((sprint) => sprint.status !== 'completed');
  const projectOptions = [
    ...allTasks.reduce((map, task) => {
      if (task.projectId) map.set(task.projectId, task.projectName || t('Без проекта'));
      return map;
    }, new Map<string, string>()),
  ]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label, 'ru'));
  const matchesProject = (task: SprintTask) =>
    projectFilter === 'all' || task.projectId === projectFilter;
  const backlogTasks = (board?.backlog || []).filter(matchesProject);
  const visibleBacklogTasks = backlogTasks.slice(0, backlogLimit);
  const backlogStats = sprintStats(backlogTasks);

  async function moveTask(task: SprintTask, to: string) {
    if (!board || to === (task.sprintId || 'backlog')) return;
    const target = board.sprints.find((sprint) => sprint.id === to);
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
    const destination = to === 'backlog' ? t('Бэклог') : target?.name || to;
    if (await act({ action: 'moveTask', taskId: task.id, to })) {
      toasts.saved(t('Задача «{0}» перенесена в «{1}»', task.title, destination));
    }
  }

  async function setSize(task: SprintTask, size: SprintSize | '') {
    if (!board || (task.size || '') === size) return;
    const sprint = board.sprints.find((item) => item.id === task.sprintId);
    if (sprint && size && task.responsibleId) {
      const person = sprint.stats.people.find((item) => item.id === task.responsibleId);
      const projected = (person?.hours || 0) - task.sizeHours + SIZE_HOURS[size];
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
    if (await act({ action: 'setSize', taskId: task.id, size })) {
      toasts.saved(
        size
          ? t('Размер задачи «{0}»: {1}, {2}', task.title, size, hours(SIZE_HOURS[size]))
          : t('У задачи «{0}» убран размер', task.title),
      );
    }
  }

  async function changeAssignee(task: SprintTask, responsibleId: string) {
    if (!board || (task.responsibleId || '') === responsibleId) return;
    const sprint = board.sprints.find((item) => item.id === task.sprintId);
    if (sprint && responsibleId) {
      const person = sprint.stats.people.find((item) => item.id === responsibleId);
      const projected = (person?.hours || 0) + task.sizeHours;
      if (projected > SPRINT_CAPACITY_HOURS) {
        const agreed = await confirm({
          title: t('Перегрузка: {0}', users.find((user) => user.id === responsibleId)?.name || ''),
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
    if (await act({ action: 'setAssignee', taskId: task.id, responsibleId })) {
      const name = users.find((user) => user.id === responsibleId)?.name || t('Не назначен');
      toasts.saved(t('Исполнитель задачи «{0}»: {1}', task.title, name));
    }
  }

  async function moveStatus(task: SprintTask, status: string) {
    const currentStatus = taskStatus(task.status);
    if (!active || task.sprintId !== active.id || currentStatus === status) return;
    const remembered: BxTask = {
      id: task.id,
      projectId: task.projectId,
      title: task.title,
      description: task.description,
      status: currentStatus,
      priority: mapBxPriority(task.priority),
      assigneeId: task.responsibleId,
      assigneeName: task.responsibleName,
      createdDate: '',
      updatedDate: '',
      dueDate: task.deadline || undefined,
      estimate: task.estimateHours,
      actualTime: 0,
      comments: [],
      timeEntries: [],
      subtasks: [],
      stageId: task.stageId,
    };
    setBusy(true);
    try {
      // updateTaskField ищет задачу в сторе и сам выбирает разрешённое действие Битрикса.
      useKanbanStore.getState().rememberTask(remembered);
      await useKanbanStore.getState().updateTaskField(task.id, 'status', status, currentStatus);
      useKanbanStore.getState().bumpTasksVersion();
      toasts.saved(t('Задача «{0}» перенесена в «{1}»', task.title, taskStatusLabel(status)));
    } catch (error) {
      toasts.failed(t('Не удалось выполнить действие.'), error);
    } finally {
      setBusy(false);
    }
  }

  function openCreate() {
    const dates = nextSprintDates(board?.sprints || []);
    setEditing(null);
    setName('');
    setGoal('');
    setResponsibleId(currentUser.id || '');
    setDateStart(dates.dateStart.slice(0, 16));
    setDateEnd(dates.dateEnd.slice(0, 16));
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
    setCreateError('');
    setCreateOpen(true);
  }

  async function saveSprint() {
    if (!name.trim()) {
      setCreateError(t('Введите название спринта.'));
      return;
    }
    if (!dateStart || !dateEnd || dateEnd < dateStart) {
      setCreateError(t('Дата окончания не может быть раньше даты начала.'));
      return;
    }
    const saved = await act({
      action: editing ? 'updateSprint' : 'createSprint',
      ...(editing ? { sprintId: editing.id } : {}),
      name: name.trim(),
      goal: goal.trim(),
      responsibleId,
      dateStart,
      dateEnd,
    });
    if (saved) {
      setCreateOpen(false);
      toasts.saved(editing ? t('Спринт обновлён') : t('Спринт создан'));
    }
  }

  function openComplete(sprint: Sprint) {
    setDestinations(
      Object.fromEntries(
        sprint.tasks.filter((task) => !task.done).map((task) => [task.id, 'backlog']),
      ),
    );
    setCompleting(sprint);
  }

  async function completeSprint() {
    if (!completing) return;
    const moves = completing.tasks
      .filter((task) => !task.done)
      .map((task) => ({ taskId: task.id, to: destinations[task.id] || 'backlog' }));
    const overloaded: string[] = [];
    for (const sprint of planned) {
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
        title: t('Перегрузка при завершении спринта'),
        description: `${t(
          'После завершения спринта будет перегрузка. Всё равно завершить?',
        )} ${overloaded.join('; ')}`,
        confirmLabel: t('Всё равно завершить'),
      });
      if (!agreed) return;
    }
    if (await act({ action: 'completeSprint', sprintId: completing.id, moves })) {
      setCompleting(null);
      toasts.saved(t('Спринт завершён'));
    }
  }

  function dragStart(event: React.DragEvent, taskId: string) {
    setDragId(taskId);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', taskId);
  }

  function drop(event: React.DragEvent, key: string, action: () => void) {
    event.preventDefault();
    setOver(null);
    const taskId = event.dataTransfer.getData('text/plain') || dragId;
    setDragId(null);
    const task = taskId ? findTask(taskId) : null;
    if (task) void action();
  }

  const taskCard = (task: SprintTask, place: string) => (
    <SprintTaskCard
      key={task.id}
      task={task}
      place={place}
      sprints={targets}
      users={users}
      activeSprintId={active?.id}
      busy={busy}
      dragging={dragId === task.id}
      onOpen={() => void open(task.id)}
      onSize={(size) => void setSize(task, size)}
      onAssignee={(responsibleId) => void changeAssignee(task, responsibleId)}
      onMove={(to) => void moveTask(task, to)}
      onStatus={(status) => void moveStatus(task, status)}
      onDragStart={dragStart}
      onDragEnd={() => {
        setDragId(null);
        setOver(null);
      }}
    />
  );

  const dropProps = (key: string, enabled: boolean) => ({
    onDragOver: (event: React.DragEvent) => {
      if (!enabled || !dragId) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      setOver(key);
    },
    onDragLeave: () => setOver((current) => (current === key ? null : current)),
    onDrop: (event: React.DragEvent) => event.preventDefault(),
  });

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3 px-4 py-3 lg:px-6">
        <SelectField
          className="w-56"
          aria-label={t('Проект')}
          value={projectFilter}
          disabled={!board}
          options={[{ value: 'all', label: t('Все проекты') }, ...projectOptions]}
          onChange={(event) => {
            setProjectFilter(event.target.value);
            setBacklogLimit(50);
          }}
        />
        <Button size="sm" className="ml-auto" disabled={busy || !board} onClick={openCreate}>
          {t('Новый спринт')}
        </Button>
      </div>
      <div className="mx-auto max-w-7xl space-y-4 px-4 pb-8 lg:px-6">
        <p className="text-xs text-ink-soft">
          {t('XL не предлагается: разбейте задачу на несколько меньших.')}
        </p>
        {failed ? (
          <Notice tone="danger">
            {t('Не удалось загрузить спринты.')}{' '}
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
            {active ? (
              <section
                aria-label={active.name}
                {...dropProps(`sprint:${active.id}`, true)}
                onDrop={(event) =>
                  drop(event, `sprint:${active.id}`, () => {
                    const task = dragId ? findTask(dragId) : null;
                    if (task && task.sprintId !== active.id) void moveTask(task, active.id);
                  })
                }
                className={`space-y-3 rounded-ui border p-3 ${
                  over === `sprint:${active.id}`
                    ? 'border-accent bg-accent/5'
                    : 'border-line bg-surface'
                }`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-bold text-ink">{active.name}</h2>
                  <Badge tone="accent">{statusLabel().active}</Badge>
                  <span className="text-xs text-ink-soft">{range(active)}</span>
                  {active.ownerName && (
                    <span className="text-xs text-ink-soft">
                      {t('Ответственный: {0}', active.ownerName)}
                    </span>
                  )}
                  <div className="ml-auto flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="quiet"
                      disabled={busy}
                      onClick={() => openEdit(active)}
                    >
                      {t('Изменить спринт')}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy}
                      onClick={() => openComplete(active)}
                    >
                      {t('Завершить')}
                    </Button>
                  </div>
                </div>
                {active.goal && <p className="text-sm text-ink-soft">{active.goal}</p>}
                <Progress
                  value={
                    active.stats.plannedHours
                      ? (active.stats.doneHours / active.stats.plannedHours) * 100
                      : 0
                  }
                  label={t('Прогресс {0}', active.name)}
                  size="sm"
                />
                <p className="text-xs text-ink-soft">
                  {t(
                    'Готово задач {0} из {1}, часов {2} из {3}',
                    active.stats.done,
                    active.stats.tasks,
                    active.stats.doneHours,
                    active.stats.plannedHours,
                  )}
                </p>
                <Capacity stats={active.stats} />
                <div className="flex gap-3 overflow-x-auto pb-2">
                  {boardStatusColumns(active.tasks).map((column) => {
                    const key = `status:${column.value}`;
                    const tasks = active.tasks.filter(
                      (task) => matchesProject(task) && taskStatus(task.status) === column.value,
                    );
                    return (
                      <section
                        key={column.value}
                        aria-label={column.label}
                        data-sprint-status={column.value}
                        {...dropProps(key, true)}
                        onDrop={(event) =>
                          drop(event, key, () => {
                            const task = dragId ? findTask(dragId) : null;
                            if (task && task.sprintId === active.id)
                              void moveStatus(task, column.value);
                          })
                        }
                        className={`min-h-40 w-72 shrink-0 space-y-2 rounded-ui border p-2 ${
                          over === key ? 'border-accent bg-accent/5' : 'border-line bg-canvas'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 px-1">
                          <h3 className="truncate text-sm font-bold text-ink">{column.label}</h3>
                          <span className="text-xs text-ink-faint">{tasks.length}</span>
                        </div>
                        {tasks.length ? (
                          tasks.map((task) => taskCard(task, active.id))
                        ) : (
                          <p className="px-1 py-3 text-xs text-ink-faint">
                            {t('Перетащите задачу сюда')}
                          </p>
                        )}
                      </section>
                    );
                  })}
                </div>
              </section>
            ) : (
              <Notice>
                {t(
                  'Активного спринта нет. Создайте и запустите спринт, чтобы собрать план недели.',
                )}
              </Notice>
            )}

            {planned.length > 0 && (
              <section aria-label={t('Запланированные спринты')} className="space-y-3">
                <h2 className="text-lg font-bold text-ink">{t('Запланированные спринты')}</h2>
                {planned.map((sprint) => (
                  <section
                    key={sprint.id}
                    aria-label={sprint.name}
                    {...dropProps(`sprint:${sprint.id}`, true)}
                    onDrop={(event) =>
                      drop(event, `sprint:${sprint.id}`, () => {
                        const task = dragId ? findTask(dragId) : null;
                        if (task && task.sprintId !== sprint.id) void moveTask(task, sprint.id);
                      })
                    }
                    className={`space-y-3 rounded-ui border bg-surface p-3 ${
                      over === `sprint:${sprint.id}` ? 'border-accent bg-accent/5' : 'border-line'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-bold text-ink">{sprint.name}</h3>
                      <Badge tone="neutral">{statusLabel().planned}</Badge>
                      <span className="text-xs text-ink-soft">{range(sprint)}</span>
                      {sprint.ownerName && (
                        <span className="text-xs text-ink-soft">
                          {t('Ответственный: {0}', sprint.ownerName)}
                        </span>
                      )}
                      <div className="ml-auto flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant="quiet"
                          disabled={busy}
                          onClick={() => openEdit(sprint)}
                        >
                          {t('Изменить спринт')}
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={busy || Boolean(active)}
                          title={active ? t('Сначала завершите текущий спринт') : undefined}
                          onClick={() =>
                            void act({ action: 'startSprint', sprintId: sprint.id }).then(
                              (ok) => ok && toasts.saved(t('Спринт запущен')),
                            )
                          }
                        >
                          {t('Запустить')}
                        </Button>
                      </div>
                    </div>
                    {sprint.goal && <p className="text-sm text-ink-soft">{sprint.goal}</p>}
                    <p className="text-xs text-ink-soft">
                      {t('Задач: {0}, часов: {1}', sprint.stats.tasks, sprint.stats.plannedHours)}
                    </p>
                    <Capacity stats={sprint.stats} />
                    {sprint.tasks.some(matchesProject) ? (
                      <div className="grid gap-2 lg:grid-cols-2">
                        {sprint.tasks
                          .filter(matchesProject)
                          .map((task) => taskCard(task, sprint.id))}
                      </div>
                    ) : (
                      <p className="text-sm text-ink-soft">
                        {t('В спринте пока нет задач. Перенесите их из бэклога.')}
                      </p>
                    )}
                  </section>
                ))}
              </section>
            )}

            <section
              aria-label={t('Бэклог')}
              {...dropProps('backlog', true)}
              onDrop={(event) =>
                drop(event, 'backlog', () => {
                  const task = dragId ? findTask(dragId) : null;
                  if (task?.sprintId) void moveTask(task, 'backlog');
                })
              }
              className={`space-y-3 rounded-ui border bg-surface p-3 ${
                over === 'backlog' ? 'border-accent bg-accent/5' : 'border-line'
              }`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-bold text-ink">{t('Бэклог')}</h2>
                <span className="text-xs text-ink-soft">
                  {t('Задач: {0}, часов: {1}', backlogStats.tasks, backlogStats.plannedHours)}
                  {backlogStats.unsized ? ` · ${t('Без размера: {0}', backlogStats.unsized)}` : ''}
                </span>
              </div>
              {visibleBacklogTasks.length ? (
                <div className="grid gap-2 lg:grid-cols-2">
                  {visibleBacklogTasks.map((task) => taskCard(task, 'backlog'))}
                </div>
              ) : (
                <p className="text-sm text-ink-soft">{t('Бэклог пуст.')}</p>
              )}
              {backlogTasks.length > visibleBacklogTasks.length && (
                <Button variant="secondary" onClick={() => setBacklogLimit((limit) => limit + 50)}>
                  {t('Показать ещё')}
                </Button>
              )}
            </section>

            {completed.length > 0 && (
              <section aria-label={t('История спринтов')} className="space-y-2">
                <h2 className="text-lg font-bold text-ink">{t('История спринтов')}</h2>
                {completed.map((sprint) => (
                  <details key={sprint.id} className="rounded-ui border border-line bg-surface p-3">
                    <summary className="cursor-pointer text-sm font-medium text-ink">
                      {sprint.name} · {range(sprint)} ·{' '}
                      {t('Задач: {0}, часов: {1}', sprint.stats.tasks, sprint.stats.plannedHours)}
                    </summary>
                    {sprint.goal && <p className="mt-2 text-sm text-ink-soft">{sprint.goal}</p>}
                    <ul className="mt-2 space-y-1 text-sm text-ink-soft">
                      {sprint.tasks.filter(matchesProject).map((task) => (
                        <li key={task.id}>
                          <button
                            type="button"
                            onClick={() => void open(task.id)}
                            className="text-left hover:underline"
                          >
                            {task.title}
                          </button>
                          {task.size ? ` · ${task.size} · ${hours(SIZE_HOURS[task.size])}` : ''}
                        </li>
                      ))}
                    </ul>
                  </details>
                ))}
              </section>
            )}
          </>
        )}
      </div>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={editing ? t('Изменить спринт') : t('Новый спринт')}
        description={t('Спринт живёт в Битрикс24 обычной задачей с служебным тегом.')}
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
            placeholder={t('Например, спринт 12')}
          />
          <TextArea
            label={t('Цель спринта')}
            value={goal}
            onChange={(event) => setGoal(event.target.value)}
            placeholder={t('Что должно измениться к концу недели')}
          />
          <SelectField
            label={t('Ответственный')}
            variant="boxed"
            value={responsibleId}
            onChange={(event) => setResponsibleId(event.target.value)}
            options={users.map((user) => ({ value: user.id, label: user.name }))}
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
        description={t(
          'Выберите, куда перейти незавершённым задачам. Завершённые останутся в истории.',
        )}
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCompleting(null)}>
              {t('Отмена')}
            </Button>
            <Button disabled={busy} onClick={() => void completeSprint()}>
              {t('Завершить спринт')}
            </Button>
          </>
        }
      >
        {completing && (
          <div className="space-y-4">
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
                    disabled={!planned.length}
                    onClick={() =>
                      setDestinations(
                        Object.fromEntries(
                          completing.tasks
                            .filter((task) => !task.done)
                            .map((task) => [task.id, planned[0].id]),
                        ),
                      )
                    }
                  >
                    {t('Все в следующий спринт')}
                  </Button>
                </div>
                <ul className="space-y-2">
                  {completing.tasks
                    .filter((task) => !task.done)
                    .map((task) => (
                      <li
                        key={task.id}
                        className="flex flex-wrap items-center gap-3 rounded-ui border border-line p-2"
                      >
                        <span className="min-w-0 flex-1 text-sm text-ink">{task.title}</span>
                        <SelectField
                          size="sm"
                          className="w-52"
                          aria-label={t('Куда перенести {0} после завершения', task.title)}
                          value={destinations[task.id] || 'backlog'}
                          options={[
                            { value: 'backlog', label: t('Бэклог') },
                            ...planned.map((sprint) => ({ value: sprint.id, label: sprint.name })),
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
            ) : (
              <p className="text-sm text-ink-soft">{t('Незавершённых задач нет.')}</p>
            )}
          </div>
        )}
      </Modal>
      {modal}
    </div>
  );
}
