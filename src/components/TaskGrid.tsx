'use client';

// These effects synchronize controlled props and persisted grid state with the
// interactive client model; they intentionally update local state after mount.
/* eslint-disable react-hooks/set-state-in-effect */

import { useTaskUrl } from '@/hooks/useTaskUrl';
import {
  Fragment,
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type CSSProperties,
  type AriaAttributes,
  isValidElement,
} from 'react';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import Link from 'next/link';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  CheckCircle2,
  Circle,
  ExternalLink,
  MoreHorizontal,
  Filter,
  GripVertical,
  Folder,
  User,
  CalendarDays,
  CalendarSync,
  Rocket,
  Clock,
  Download,
  Pencil,
  Bookmark,
  CheckCheck,
  ListChecks,
  MessageSquareText,
} from 'lucide-react';
import { BxTask, STATUS_LABELS } from '@/types/bitrix';
import { isDueThisWeek, needsDeadlineAttention } from '@/lib/task-urgency';
import { extractTaskTags } from '@/lib/task-tags';
import { isDiscoveryReservedTag } from '@/lib/discovery-shared';
import { isServiceSystemTag } from '@/lib/service-tasks';
import {
  SPRINT_SIZES,
  TASK_SIZES,
  sizeFromTags,
  isTaskMetaTag,
  prioFromTags,
  kindFromTags,
  TASK_PRIOS,
  TASK_KINDS,
  KIND_LABELS,
  type TaskPrio,
  type TaskKind,
  sprintIdFromTags,
  type TaskSize,
} from '@/lib/sprint-shared';
import { orderTasksAsTree } from '@/lib/task-tree';
import { withUniqueGroupLabels } from '@/lib/group-labels';
import { fetchProjectStages } from '@/lib/bitrix24';
import { downloadCsv } from '@/lib/csv';
import { cn, getBitrixTaskUrl, toLocalInputValue } from '@/lib/utils';
import { formatBitrixDateTime } from '@/lib/bitrix-markup';
import { useKanbanStore } from '@/store/kanban';
import { useShallow } from 'zustand/react/shallow';
import { usePathname, useSearchParams } from 'next/navigation';
import LazyTaskModal from '@/components/LazyTaskModal';
import InlineSelect from '@/components/tasks/InlineSelect';
import TaskQuickEdit from '@/components/tasks/TaskQuickEdit';
import { Badge } from '@/components/monos/Badge';
import { TaskTypePriority } from '@/components/TaskTypePriority';
import { DateField } from '@/components/monos/DateField';
import { Button } from '@/components/monos/Button';
import { Card } from '@/components/monos/Card';
import { Checkbox } from '@/components/monos/Checkbox';
import { Chip } from '@/components/monos/Chip';
import { Drawer } from '@/components/monos/Drawer';
import { IconButton } from '@/components/monos/IconButton';
import { Menu } from '@/components/monos/Menu';
import { Modal } from '@/components/monos/Modal';
import { Popover } from '@/components/monos/Popover';
import { SelectField } from '@/components/monos/SelectField';
import { Separator } from '@/components/monos/Separator';
import { TextField } from '@/components/monos/TextField';
import { toolbarControl, toolbarPanel, toolbarSelect } from '@/components/monos/toolbar';
import { useIsMobile } from '@/hooks/useIsMobile';
import RefreshButton from '@/components/RefreshButton';
import { useScrollFade } from '@/hooks/useScrollFade';
import useProjectStagesList from '@/hooks/useProjectStagesList';
import { useTaskToasts } from '@/components/monos/toast';
import { useConfirm } from '@/components/monos/confirm-dialog';
import { NO_PROJECT_ID, NO_PROJECT_NAME } from '@/lib/no-project';
import TaskFilterBar from '@/components/TaskFilterBar';
import {
  EMPTY_FILTERS,
  decodeFiltersParam,
  encodeFiltersParam,
  initialFilterValues,
  taskFilterFields,
  taskFilterPresets,
  type FilterField,
  type FilterFieldKey,
  type FilterPreset,
  type FilterValues,
} from '@/lib/task-filters';
import LoadingState from '@/components/LoadingState';
import BoardHeader from '@/components/BoardHeader';
import { EmptyState } from '@/components/monos/EmptyState';
import { t } from '@/lib/i18n';
import { pageNumbers as paginationNumbers } from '@/lib/pagination';
import { GRID_LAYOUT_VERSION, upgradeGridColumns, upgradeGridSorts } from '@/lib/task-grid-layout';

// Поле прямо в строке таблицы: тихое до наведения, без заливки и рамки.
const cellFieldClass = '[&_input]:border-transparent [&_input]:hover:border-line';
// То же для списка: набор рисует выбор нативным select, а не кнопкой.

// Таблица задач остаётся нативной: колонки с настраиваемой шириной, строки
// групп и Shift-сортировка не выражаются через data-API набора. Вид —
// наборный: тонкая линия, тихий текст, плотная строка.
function GridCell({
  className,
  colSpan,
  title,
  children,
}: {
  className?: string;
  colSpan?: number;
  title?: string;
  children?: ReactNode;
}) {
  return (
    <td
      colSpan={colSpan}
      title={title}
      className={cn('border-b border-line px-2 py-1 align-middle text-xs', className)}
    >
      {children}
    </td>
  );
}

function GridHead({
  className,
  colSpan,
  style,
  ariaSort,
  children,
}: {
  className?: string;
  colSpan?: number;
  style?: CSSProperties;
  ariaSort?: AriaAttributes['aria-sort'];
  children?: ReactNode;
}) {
  return (
    <th
      scope="col"
      colSpan={colSpan}
      style={style}
      aria-sort={ariaSort}
      className={cn('bg-canvas p-0 text-left', className)}
    >
      {children}
    </th>
  );
}

// Кнопка пагинации по Material 3: круглая, текущая страница на тональной заливке.
function PageButton({
  label,
  current = false,
  className,
  children,
  ...props
}: {
  label?: string;
  current?: boolean;
  className?: string;
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-current={current ? 'page' : undefined}
      className={cn(
        'inline-flex size-10 touch-manipulation items-center justify-center rounded-full text-sm tabular-nums outline-none transition-colors duration-fast [-webkit-tap-highlight-color:transparent] touch:size-12 focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:text-ink-muted',
        current
          ? 'bg-surface-2 font-bold text-ink'
          : 'text-ink-soft hover:bg-surface active:bg-surface-2',
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

export { useTaskUrl } from '@/hooks/useTaskUrl';
const inputDate = (value?: string) => toLocalInputValue(value, 'date');
function dateWithKeptTime(day: string, previous?: string): string | null {
  if (!day) return null;
  const [year, month, date] = day.split('-').map(Number);
  const base = previous ? new Date(previous) : null;
  const result = new Date(
    year,
    month - 1,
    date,
    base ? base.getHours() : 19,
    base ? base.getMinutes() : 0,
  );
  return Number.isNaN(result.getTime()) ? null : result.toISOString();
}
const PAGE_SIZE = 50;
// На телефоне 50 карточек — семь экранов прокрутки до пагинации.
// 20 карточек с тегами и полями давали до 1600 узлов на телефоне. Десять
// держат первый экран лёгким, пагинация остаётся той же.
const MOBILE_PAGE_SIZE = 10;

type SortKey =
  | 'title'
  | 'project'
  | 'stage'
  | 'sprint'
  | 'release'
  | 'assignee'
  | 'creator'
  | 'deadline'
  | 'actual'
  | 'updated'
  | 'description'
  | 'created'
  | 'comments'
  | 'parent'
  | 'storyPoints'
  | 'size'
  | 'prio'
  | 'taskType'
  | 'tags';
type Sort = { key: SortKey; direction: 'asc' | 'desc' };
const DEFAULT_SORTS: Sort[] = [{ key: 'updated', direction: 'desc' }];
// В своих задачах важнее, что пришло недавно: по обновлению новые задачи тонули
// среди старых, которые просто кто-то поправил.
const MY_DEFAULT_SORTS: Sort[] = [{ key: 'created', direction: 'desc' }];
const defaultSortsFor = (scope: string) => (scope === 'my' ? MY_DEFAULT_SORTS : DEFAULT_SORTS);
export type TaskGridPageQuery = {
  page: number;
  query: string;
  limit: number;
  sorts: Sort[];
  /** Все поля фильтра разом: страницы переводят их в параметры одной функцией. */
  filters: FilterValues;
  /** Группировка «Иерархия задач»: сервер дотянет родителей найденных подзадач. */
  hierarchy: boolean;
  /** Серверная группировка: project | stage | assignee | deadline | none. */
  groupBy: string;
};
export type TaskGridGroup = { key: string; label: string; count: number };
export type TaskGridPage = {
  tasks: BxTask[];
  total: number;
  ancestors?: BxTask[];
  groups?: TaskGridGroup[];
};
type ColumnKey = SortKey;
type GroupBy =
  'none' | 'project' | 'client' | 'stage' | 'release' | 'assignee' | 'deadline' | 'hierarchy';
const GROUP_BY_OPTIONS: ReadonlyArray<{ value: GroupBy; label: string }> = [
  {
    value: 'none',
    get label() {
      return t('Без группировки');
    },
  },
  {
    value: 'project',
    get label() {
      return t('По проекту');
    },
  },
  {
    value: 'client',
    get label() {
      return t('По клиенту');
    },
  },
  {
    value: 'stage',
    get label() {
      return t('По фазе');
    },
  },
  {
    value: 'release',
    get label() {
      return t('По релизу');
    },
  },
  {
    value: 'assignee',
    get label() {
      return t('По исполнителю');
    },
  },
  {
    value: 'deadline',
    get label() {
      return t('По сроку');
    },
  },
  {
    value: 'hierarchy',
    get label() {
      return t('Иерархия задач');
    },
  },
];
const isGroupBy = (value: string): value is GroupBy =>
  GROUP_BY_OPTIONS.some((option) => option.value === value);
type SavedView = {
  id: string;
  name: string;
  config: {
    // Плоские поля старых вью приводит к этому виду /api/task-views.
    filters: FilterValues;
    groupBy: GroupBy;
    sorts: Sort[];
    visibleColumns: ColumnKey[];
    columnWidths?: Partial<Record<SortKey, number>>;
  };
};
// Дедлайн сразу за исполнителем: последним он уезжал за правый край на
// обычном ноутбуке, и главный сигнал списка было не видно без прокрутки.
// Приоритет P и тип задачи стоят рядом с дедлайном: это ответ на «что брать»,
// а не служебные поля, которые ищут в «Полях». Bitrix-приоритет остаётся следом.
const DEFAULT_COLUMNS: ColumnKey[] = [
  'title',
  'project',
  'stage',
  'sprint',
  'release',
  'assignee',
  'creator',
  'deadline',
  'prio',
  'taskType',
  'size',
  'actual',
  'created',
];
const EMPTY_TASKS: BxTask[] = [];
// Статус спринта для подсказки: в списке видно имя, а идёт он или ещё план — в title.
function sprintStatusLabel(status?: string) {
  if (status === '3') return t('Идёт');
  if (status === '5') return t('Завершён');
  return status ? t('Запланирован') : '';
}

function normalizeVisibleColumns(columns: unknown): ColumnKey[] {
  if (!Array.isArray(columns)) return DEFAULT_COLUMNS;
  const valid = columns.filter(
    (column): column is ColumnKey => typeof column === 'string' && column in COLUMN_LABELS,
  );
  const unique = [...new Set(valid)];
  return unique.includes('title') ? unique : ['title', ...unique];
}

const COLUMN_LABELS: Record<ColumnKey, string> = {
  get title() {
    return t('Задача');
  },
  get project() {
    return t('Проект');
  },
  get stage() {
    return t('Фаза');
  },
  get sprint() {
    return t('Спринт');
  },
  get release() {
    return t('Релиз');
  },
  get assignee() {
    return t('Исполнитель');
  },
  get creator() {
    return t('Постановщик');
  },
  get deadline() {
    return t('Дедлайн');
  },
  get actual() {
    return t('Факт, ч');
  },
  get description() {
    return t('Описание');
  },
  get created() {
    return t('Создана');
  },
  get updated() {
    return t('Обновлена');
  },
  get comments() {
    return t('Комментарии');
  },
  get parent() {
    return t('Родительская');
  },
  storyPoints: 'Story points',
  get size() {
    return t('Размер');
  },
  get prio() {
    return t('Приоритет');
  },
  get taskType() {
    return t('Тип');
  },
  get tags() {
    return t('Теги');
  },
};
const COLUMN_WIDTHS: Record<SortKey, number> = {
  title: 280,
  project: 140,
  stage: 110,
  sprint: 160,
  release: 160,
  assignee: 150,
  creator: 150,
  deadline: 140,
  actual: 90,
  updated: 160,
  description: 260,
  created: 160,
  comments: 110,
  parent: 130,
  storyPoints: 120,
  size: 120,
  prio: 130,
  taskType: 120,
  tags: 220,
};
// Название без ручной ширины резиновое: забирает свободное место и сжимается до этого
// предела. С фиксированными 280px таблица по умолчанию на 1440 не влезала, и «Факт»
// уезжал за край.
const TITLE_MIN_WIDTH = 200;

// Храним только ширины, которые юзер реально менял: раньше в базу уезжал весь
// словарь, и новые значения по умолчанию до сохранивших раскладку не доходили.
function customColumnWidths(widths: Record<SortKey, number>): Partial<Record<SortKey, number>> {
  return Object.fromEntries(
    (Object.keys(widths) as SortKey[])
      .filter((key) => widths[key] !== COLUMN_WIDTHS[key])
      .map((key) => [key, widths[key]]),
  );
}

function SortableVisibleColumn({
  column,
  onToggle,
}: {
  column: ColumnKey;
  onToggle: (column: ColumnKey, checked: boolean) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: column,
  });
  const style = { transform: CSS.Transform.toString(transform), transition };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`flex items-center rounded-ui ${isDragging ? 'bg-surface-2 opacity-60' : ''}`}
    >
      <button
        type="button"
        className="cursor-grab touch-none px-1 text-ink-faint max-sm:min-h-11 max-sm:px-2 transition-colors duration-fast hover:text-ink active:cursor-grabbing"
        aria-label={t('Изменить порядок поля {0}', COLUMN_LABELS[column])}
        {...attributes}
        {...listeners}
      >
        <GripVertical size={14} strokeWidth={1.7} />
      </button>
      {/* Подпись рядом с галкой, а не внутри неё: у набора галка — поле
          ввода, и текст в children сломал бы разметку. */}
      <label className="flex min-h-8 flex-1 cursor-pointer items-center gap-2 rounded-ui px-1 text-sm text-ink-soft hover:text-ink">
        <Checkbox
          checked
          disabled={column === 'title'}
          onChange={(event) => onToggle(column, event.currentTarget.checked)}
          ariaLabel={COLUMN_LABELS[column]}
        />
        <span className="min-w-0 flex-1 truncate">{COLUMN_LABELS[column]}</span>
      </label>
    </div>
  );
}

const EditableTitle = memo(function EditableTitle({
  task,
  tree,
}: {
  task: BxTask;
  tree?: { depth: number; hasChildren: boolean; expanded: boolean; onToggle: () => void };
}) {
  const updateTaskField = useKanbanStore((state) => state.updateTaskField);
  const undoTaskField = useKanbanStore((state) => state.undoTaskField);
  const toasts = useTaskToasts();
  const { openTask } = useTaskUrl();
  const [title, setTitle] = useState(task.title);
  const [editing, setEditing] = useState(false);
  useEffect(() => setTitle(task.title), [task.title]);
  const commit = () => {
    const next = title.trim();
    if (!next) {
      setTitle(task.title);
      return;
    }
    if (next !== task.title)
      void updateTaskField(task.id, 'title', next)
        .then((undo) => {
          if (undo)
            toasts.undoable(t('Название изменено'), () =>
              undoTaskField(task.id, undo).catch((error) =>
                toasts.failed(t('Не удалось отменить'), error),
              ),
            );
        })
        .catch((error) => {
          setTitle(task.title);
          toasts.failed(t('Название не сохранилось'), error);
        });
  };
  return (
    <div
      className="flex min-w-0"
      style={{ paddingLeft: tree ? `${tree.depth * 20}px` : undefined }}
    >
      {tree?.hasChildren ? (
        <span className="mt-1 shrink-0">
          <IconButton
            variant="ghost"
            size="sm"
            className="size-6"
            label={
              tree.expanded
                ? t('Свернуть подзадачи {0}', task.title)
                : t('Развернуть подзадачи {0}', task.title)
            }
            onClick={tree.onToggle}
          >
            {tree.expanded ? (
              <ChevronDown size={16} strokeWidth={1.7} />
            ) : (
              <ChevronRight size={16} strokeWidth={1.7} />
            )}
          </IconButton>
        </span>
      ) : tree?.depth ? (
        <span className="mt-1 block size-6 shrink-0 border-l border-b border-ink-faint/30" />
      ) : null}
      <div className="min-w-0 flex-1">
        {/* Клик по названию открывает карточку — так ждут все списки задач.
            Переименование прячется за двойным кликом и карандашом: раньше
            название было полем ввода, и открыть задачу можно было только
            иконкой в конце строки. */}
        {editing ? (
          <TextField
            autoFocus
            aria-label={t('Название задачи {0}', task.id)}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            onBlur={() => {
              commit();
              setEditing(false);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
              if (event.key === 'Escape') {
                setTitle(task.title);
                setEditing(false);
              }
            }}
            size="sm"
            variant="underline"
            className={`w-full max-w-full ${cellFieldClass} [&_input]:font-medium`}
          />
        ) : (
          <div className="group/title flex items-center gap-1">
            <button
              type="button"
              onClick={() => openTask(task.id)}
              onDoubleClick={() => setEditing(true)}
              className={`min-w-0 flex-1 truncate rounded-ui px-1 py-1 text-left text-sm font-medium transition-colors duration-fast hover:bg-surface hover:underline max-sm:min-h-11 ${task.status === 'done' ? 'line-through' : ''}`}
              title={task.title}
            >
              {title}
            </button>
            <IconButton
              variant="ghost"
              size="sm"
              label={t('Переименовать задачу {0}', task.id)}
              tooltipText={t('Переименовать')}
              className="opacity-0 transition-opacity duration-fast group-hover/title:opacity-100 focus-visible:opacity-100 max-sm:opacity-100"
              onClick={() => setEditing(true)}
            >
              <Pencil size={14} strokeWidth={1.7} />
            </IconButton>
          </div>
        )}
        <div className="mt-1 flex gap-2 px-1 text-xs text-ink-faint">
          <a
            href={getBitrixTaskUrl(task.id)}
            target="_blank"
            rel="noreferrer"
            className="transition-colors duration-fast hover:text-ink hover:underline"
            onClick={(event) => event.stopPropagation()}
          >
            #{task.id}
          </a>
          {/* Чат обсуждения задачи: из переписки в карточку возвращаются, здесь — прямой путь обратно. */}
          {task.chatId && (
            <Link
              href={`/messenger?dialog=chat${task.chatId}`}
              // Ссылка в каждой строке: предзагрузка тянула страницу чата на все 50 задач сразу.
              prefetch={false}
              className="flex items-center gap-1 transition-colors duration-fast hover:text-ink"
              onClick={(event) => event.stopPropagation()}
              aria-label={t('Чат задачи {0}', String(task.id))}
            >
              <MessageSquareText size={12} strokeWidth={1.7} />
            </Link>
          )}
          {task.parentId && (
            <button
              type="button"
              className="transition-colors duration-fast hover:text-ink hover:underline max-sm:min-h-11"
              onClick={() => openTask(task.parentId!)}
            >
              {t('↳ Подзадача #')}
              {task.parentId}
            </button>
          )}
        </div>
      </div>
    </div>
  );
});

const TaskTags = memo(function TaskTags({ task }: { task: BxTask }) {
  const tags = (
    task.tags?.length ? task.tags : extractTaskTags(task.title, task.description)
  ).filter(
    (tag) => !isServiceSystemTag(tag) && !isTaskMetaTag(tag) && !isDiscoveryReservedTag(tag),
  );
  if (tags.length === 0) return <span className="text-ink-faint">—</span>;

  return (
    <div className="flex flex-wrap gap-1">
      {tags.map((tag) => (
        <Chip key={tag} size="sm" tone="neutral">
          {tag}
        </Chip>
      ))}
    </div>
  );
});

type EditableColumnKey =
  'stage' | 'assignee' | 'deadline' | 'estimate' | 'size' | 'prio' | 'taskType';

const EDITABLE_COLUMNS: EditableColumnKey[] = [
  'stage',
  'assignee',
  'deadline',
  'size',
  'prio',
  'taskType',
];

const FieldControls = memo(function FieldControls({
  task,
  compact = false,
  readOnly = false,
  column,
}: {
  task: BxTask;
  compact?: boolean;
  readOnly?: boolean;
  column?: EditableColumnKey;
}) {
  const fetchedProjectStages = useProjectStagesList(task.projectId);
  const {
    users,
    stages,
    updateTaskField,
    setTaskPrio,
    setTaskSize,
    setTaskKind,
    moveTaskToStage,
    undoTaskField,
    undoTaskStage,
  } = useKanbanStore(
    useShallow((s) => ({
      users: s.users,
      stages: s.stages,
      updateTaskField: s.updateTaskField,
      setTaskPrio: s.setTaskPrio,
      setTaskSize: s.setTaskSize,
      setTaskKind: s.setTaskKind,
      moveTaskToStage: s.moveTaskToStage,
      undoTaskField: s.undoTaskField,
      undoTaskStage: s.undoTaskStage,
    })),
  );
  const toasts = useTaskToasts();
  // Правка уходит без подтверждения: молчим при успехе, но об отказе Битрикса
  // говорим — раньше значение просто прыгало обратно.
  const edit = (
    field: string,
    value: unknown,
    what: string,
    mutation?: () => ReturnType<typeof updateTaskField>,
  ) => {
    void (mutation ? mutation() : updateTaskField(task.id, field, value))
      .then((undo) => {
        if (undo)
          toasts.undoable(t('{0}: изменено', what), () =>
            undoTaskField(task.id, undo).catch((error) =>
              toasts.failed(t('Не удалось отменить'), error),
            ),
          );
      })
      .catch((error) => toasts.failed(t('{0}: не сохранилось', what), error));
  };
  // В таблице приходит одна колонка. Строим только её контрол, а не все пять
  // на каждую из 50 строк. В компактной карточке по-прежнему нужны все.
  const phase = () => {
    const projectStages = fetchedProjectStages.length
      ? fetchedProjectStages.filter(
          (stage) => !stage.entityId || String(stage.entityId) === String(task.projectId),
        )
      : stages.filter(
          (stage) => !stage.entityId || String(stage.entityId) === String(task.projectId),
        );
    const stageOptions = projectStages.length
      ? projectStages
      : [
          {
            id: String(task.stageId || '0'),
            name:
              task.stageId && task.stageId !== '0'
                ? t('Фаза')
                : task.status === 'done'
                  ? t('Завершена')
                  : t('Без фазы'),
          },
        ];
    const currentStage = stageOptions.find((stage) => String(stage.id) === String(task.stageId));
    return (
      <InlineSelect
        label={
          currentStage?.name ||
          (task.stageId && task.stageId !== '0'
            ? t('Фаза')
            : task.status === 'done'
              ? t('Завершена')
              : t('Без фазы'))
        }
        value={String(task.stageId || '0')}
        options={stageOptions.map((stage) => ({ value: String(stage.id), label: stage.name }))}
        onChange={(value) => {
          void moveTaskToStage(task.id, value)
            .then((undo) => {
              if (undo)
                toasts.undoable(t('Фаза изменена'), () =>
                  undoTaskStage(task.id, undo).catch((error) =>
                    toasts.failed(t('Не удалось отменить'), error),
                  ),
                );
            })
            .catch((error) => toasts.failed(t('Фаза не сохранилась'), error));
        }}
        ariaLabel={t('Фаза')}
      />
    );
  };
  const assignee = () => (
    <InlineSelect
      label={task.assigneeName || users.find((user) => user.id === task.assigneeId)?.name || '—'}
      value={task.assigneeId || 'unassigned'}
      options={[
        { value: 'unassigned', label: '—' },
        ...users.map((user) => ({ value: user.id, label: user.name })),
      ]}
      onChange={(value) =>
        edit('assigneeId', value === 'unassigned' ? '' : value, t('Исполнитель'))
      }
      ariaLabel={t('Исполнитель')}
    />
  );
  const deadline = () => (
    <DateField
      aria-label={t('Дедлайн')}
      size="sm"
      variant="underline"
      placeholder={t('Без срока')}
      value={inputDate(task.dueDate)}
      // Дата без времени Битрикс читает как полночь в поясе портала (+05:00) —
      // по Москве это 22:00 прошлого дня. Сохраняем время прежнего дедлайна
      // (или 19:00 по местному, если его не было) и шлём полный ISO.
      onChange={(value) => edit('deadline', dateWithKeptTime(value, task.dueDate), t('Дедлайн'))}
      title={
        task.dueDate
          ? `${needsDeadlineAttention(task) ? `${t('Просрочено')}: ` : ''}${formatBitrixDateTime(task.dueDate)}`
          : undefined
      }
      className={t(
        'w-full min-w-0 {0} {1}',
        cellFieldClass,
        needsDeadlineAttention(task) ? '[&_input]:bg-warning/10 [&_input]:text-ink' : '',
      )}
    />
  );
  const size = () => {
    const current = sizeFromTags(task.tags || []);
    // XL это пометка «разбейте»: в спринт её не пускают, поэтому у задачи спринта её нет.
    const sizes = sprintIdFromTags(task.tags || []) ? SPRINT_SIZES : TASK_SIZES;
    return (
      <InlineSelect
        label={current || '—'}
        value={current || ''}
        options={[
          { value: '', label: '—' },
          ...sizes.map((item) => ({
            value: item,
            // Часы размера настраиваются в настройках, поэтому в списке только имя размера.
            label: item === 'XL' ? t('XL (разбить)') : item,
          })),
        ]}
        onChange={(value) =>
          edit('tags', null, t('Размер'), () =>
            setTaskSize(task.id, (value || null) as TaskSize | null),
          )
        }
        ariaLabel={t('Размер')}
      />
    );
  };
  const prio = () => {
    const current = prioFromTags(task.tags || []);
    return (
      <InlineSelect
        label={current || '—'}
        value={current || ''}
        // Пустое значение как в таблице бэклога: «Без приоритета» в колонке 130px
        // обрезалось до «Без при…», и значение не прочитать.
        options={[
          { value: '', label: '—' },
          ...TASK_PRIOS.map((item) => ({ value: item, label: item })),
        ]}
        onChange={(value) =>
          edit('tags', null, t('Приоритет'), () =>
            setTaskPrio(task.id, (value || null) as TaskPrio | null),
          )
        }
        ariaLabel={t('Приоритет')}
      />
    );
  };
  const taskType = () => {
    const current = kindFromTags(task.tags || []);
    return (
      <InlineSelect
        label={current ? t(KIND_LABELS[current]) : '—'}
        value={current || ''}
        options={[
          { value: '', label: '—' },
          ...TASK_KINDS.map((item) => ({ value: item, label: t(KIND_LABELS[item]) })),
        ]}
        onChange={(value) =>
          edit('tags', null, t('Тип'), () =>
            setTaskKind(task.id, (value || null) as TaskKind | null),
          )
        }
        ariaLabel={t('Тип')}
      />
    );
  };
  const control = (key: EditableColumnKey) => {
    if (key === 'stage') return phase();
    if (key === 'assignee') return assignee();
    if (key === 'deadline') return deadline();
    if (key === 'size') return size();
    if (key === 'prio') return prio();
    if (key === 'taskType') return taskType();
    return null;
  };
  const cell = (key: EditableColumnKey) => (
    <GridCell className={key === 'stage' && readOnly ? 'text-ink-faint' : undefined}>
      {key === 'stage' && readOnly ? STATUS_LABELS[task.status] || '—' : control(key)}
    </GridCell>
  );
  if (column) return cell(column);
  if (compact)
    return (
      <TaskQuickEdit
        task={task}
        showActual
        stageReadOnly={readOnly}
        fields={['title', 'status', 'stage', 'assignee', 'prio', 'size', 'deadline']}
      />
    );
  const cells = EDITABLE_COLUMNS.map((key) => <Fragment key={key}>{cell(key)}</Fragment>);
  return <>{cells}</>;
});

const ProjectField = memo(function ProjectField({
  task,
  readOnly,
}: {
  task: BxTask;
  readOnly: boolean;
}) {
  const { projects, moveTaskToProject, undoTaskProject } = useKanbanStore(
    useShallow((s) => ({
      projects: s.projects,
      moveTaskToProject: s.moveTaskToProject,
      undoTaskProject: s.undoTaskProject,
    })),
  );
  const toasts = useTaskToasts();
  const options = [
    { value: 'none', label: t('Без проекта') },
    ...projects
      .filter((project) => !project.isArchived)
      .map((project) => ({ value: project.id, label: project.name })),
  ];
  const label =
    projects.find((project) => project.id === task.projectId)?.name ??
    (task.projectId && task.projectId !== NO_PROJECT_ID ? '—' : NO_PROJECT_NAME);
  if (readOnly) return <>{label}</>;
  return (
    <InlineSelect
      label={label}
      value={task.projectId || 'none'}
      options={options}
      onChange={(value) => {
        void moveTaskToProject(task.id, value)
          .then((undo) => {
            if (undo)
              toasts.undoable(t('Проект изменён'), () =>
                undoTaskProject(task.id, undo).catch((error) =>
                  toasts.failed(t('Не удалось отменить'), error),
                ),
              );
          })
          .catch((error) => toasts.failed(t('Проект не сохранился'), error));
      }}
      ariaLabel={t('Проект')}
    />
  );
});

const TaskActions = memo(function TaskActions({
  task,
  compact = false,
}: {
  task: BxTask;
  compact?: boolean;
}) {
  const { moveTask } = useKanbanStore(useShallow((s) => ({ moveTask: s.moveTask })));
  const { openTask } = useTaskUrl();
  const taskToasts = useTaskToasts();
  // Пункты меню — данные: набор сам рисует кнопки и разделители.
  const items = [
    {
      label: t('Открыть карточку'),
      icon: <ExternalLink size={14} strokeWidth={1.7} />,
      onSelect: () => openTask(task.id),
    },
    {
      label: task.status === 'done' ? t('Вернуть в работу') : t('Отметить выполненной'),
      icon:
        task.status === 'done' ? (
          <Circle size={14} strokeWidth={1.7} />
        ) : (
          <CheckCircle2 size={14} strokeWidth={1.7} />
        ),
      onSelect: () =>
        void moveTask(task.id, task.status === 'done' ? 'new' : 'done').catch((error) =>
          taskToasts.failed(t('Не удалось выполнить действие.'), error),
        ),
    },
  ];
  return (
    <div className="flex items-center">
      {!compact && (
        <IconButton
          variant="ghost"
          size="md"
          label={t('Открыть карточку {0}', task.title)}
          tooltipText={t('Открыть карточку')}
          onClick={() => openTask(task.id)}
        >
          <ExternalLink size={16} strokeWidth={1.7} />
        </IconButton>
      )}
      <Menu
        label={t('Действия для {0}', task.title)}
        align="end"
        items={items}
        trigger={
          <IconButton variant="ghost" size="md" label={t('Действия для {0}', task.title)}>
            <MoreHorizontal size={16} strokeWidth={1.7} />
          </IconButton>
        }
      />
    </div>
  );
});

function decodeGridFilters(raw: string | null) {
  return raw === 'all' ? { ...EMPTY_FILTERS } : decodeFiltersParam(raw);
}

function gridUrlKey(params: URLSearchParams) {
  return JSON.stringify([
    params.get('filters'),
    params.get('group'),
    params.get('q'),
    params.get('status'),
    params.get('assignee'),
    params.get('project'),
    params.get('releaseId'),
    params.get('workload'),
  ]);
}

export default function TaskGrid({
  tasks: initialTasks = EMPTY_TASKS,
  showProject = false,
  title,
  initialStatus = 'all',
  initialGroupBy = 'none',
  initialAssigneeId = 'all',
  initialProjectId = 'all',
  tagsProjectId,
  filterScope,
  toolbarLeading,
  toolbarAction,
  viewScope,
  layoutScope = 'all',
  onLoadMore,
  hasMore = false,
  totalCount,
  loadPage,
  hideReleaseFilter = false,
  skipDiscoveryOnCreate = false,
}: {
  tasks?: BxTask[];
  showProject?: boolean;
  title?: string | null;
  initialStatus?: string;
  initialGroupBy?: GroupBy;
  initialAssigneeId?: string;
  initialProjectId?: string;
  viewScope?: 'all' | 'my';
  layoutScope?: string;
  onLoadMore?: () => Promise<void>;
  hasMore?: boolean;
  totalCount?: number;
  loadPage?: (query: TaskGridPageQuery, signal?: AbortSignal) => Promise<TaskGridPage>;
  hideReleaseFilter?: boolean;
  skipDiscoveryOnCreate?: boolean;
  // Список тегов на странице проекта должен быть только его: фильтра проекта
  // там нет, поэтому область берём из пропа.
  tagsProjectId?: string;
  /** Экран, за которым закреплён набор фильтров: доска того же проекта делит его. */
  filterScope?: string;
  // Переключатель вида приходит снаружи и живёт в той же строке панели, что и
  // на доске: иначе при смене режима навбар прыгает на другую высоту.
  toolbarLeading?: ReactNode;
  /** Главное действие экрана справа в шапке (например, создание задачи в проекте). */
  toolbarAction?: ReactNode;
}) {
  const selectedTaskId = useKanbanStore((state) => state.selectedTaskId);
  const setPagedTasks = useKanbanStore((state) => state.setPagedTasks);
  const rememberTask = useKanbanStore((state) => state.rememberTask);
  const storedTasks = useKanbanStore((state) => state.allTasks);
  const updateTaskField = useKanbanStore((state) => state.updateTaskField);
  const gridToasts = useTaskToasts();
  const confirm = useConfirm();
  const { openTask, closeTask } = useTaskUrl();
  const createTask = useKanbanStore((state) => state.createTask);
  const projects = useKanbanStore((state) => state.projects);
  const users = useKanbanStore((state) => state.users);
  const stages = useKanbanStore((state) => state.stages);
  const projectById = useMemo(() => Object.fromEntries(projects.map((p) => [p.id, p])), [projects]);
  // С loadPage контент всегда приходит с сервера. Раньше состояние стартовало
  // с initialTasks, поэтому при переключении вида список рисовался дважды:
  // сначала обрезанным набором из стора, через ~300мс — серверной страницей.
  const [serverPage, setServerPage] = useState<TaskGridPage>(() =>
    loadPage
      ? { tasks: [], total: totalCount ?? 0 }
      : { tasks: initialTasks, total: totalCount ?? initialTasks.length },
  );
  const [serverPageReady, setServerPageReady] = useState(!loadPage);
  const [isServerPageLoading, setIsServerPageLoading] = useState(false);
  const [serverPageError, setServerPageError] = useState<string | null>(null);
  const [serverPageRetry, setServerPageRetry] = useState(0);
  const [loadedResultKey, setLoadedResultKey] = useState('');
  const tasksVersion = useKanbanStore((state) => state.tasksVersion);
  const loadPageRef = useRef(loadPage);
  const previousLoadPageRef = useRef(loadPage);
  const [loadPageVersion, setLoadPageVersion] = useState(0);
  useEffect(() => {
    loadPageRef.current = loadPage;
    if (previousLoadPageRef.current === loadPage) return;
    previousLoadPageRef.current = loadPage;
    setLoadPageVersion((version) => version + 1);
  }, [loadPage]);
  // Строки серверной страницы подменяем версией из стора: инлайн-правки
  // (дата, исполнитель, приоритет, оценка) обновляют его оптимистично.
  const storedById = useMemo(
    () => new Map(storedTasks.map((task) => [task.id, task])),
    [storedTasks],
  );
  const tasks = useMemo(
    () =>
      loadPage ? serverPage.tasks.map((task) => storedById.get(task.id) || task) : initialTasks,
    [initialTasks, loadPage, serverPage.tasks, storedById],
  );
  const effectiveTotal = loadPage ? serverPage.total : totalCount;
  // Как на доске: задача, перенесённая в другой проект, уходит из списка, но
  // открытая карточка должна остаться — ищем её и в общем кэше.
  const selectedTask = useMemo(
    () =>
      tasks.find((task) => task.id === selectedTaskId) ||
      storedTasks.find((task) => task.id === selectedTaskId),
    [tasks, storedTasks, selectedTaskId],
  );
  const [page, setPage] = useState(1);
  // Состояние списка живёт и в ссылке (?filters=…&group=…&q=…): отфильтрованный
  // список можно переслать, а значения из ссылки важнее сохранённых.
  const urlParams = useSearchParams();
  const gridPathname = usePathname();
  const filterUrlKey = gridUrlKey(urlParams);
  const lastFilterUrlKeyRef = useRef(filterUrlKey);
  const lastWrittenUrlKeyRef = useRef(filterUrlKey);
  const skipUrlWriteRef = useRef(false);
  const [linkState] = useState(() => {
    const decoded = decodeGridFilters(urlParams.get('filters'));
    const legacyRelease = urlParams.get('releaseId');
    return {
      filters: {
        ...decoded,
        ...(legacyRelease && !decoded.release ? { release: legacyRelease } : {}),
      },
      group: urlParams.get('group') || '',
      query: urlParams.get('q') || '',
    };
  });
  const [query, setQuery] = useState(linkState.query);
  // Фильтры живут в сторе одним объектом: их делит доска того же проекта,
  // поэтому переключение канбан ⇄ список ничего не сбрасывает.
  const filters = useKanbanStore((state) => state.taskFilters);
  const setFilters = useKanbanStore((state) => state.setTaskFilters);
  const setFilter = useKanbanStore((state) => state.setTaskFilter);
  const enterFilterScope = useKanbanStore((state) => state.enterFilterScope);
  const activeFilterScope = useKanbanStore((state) => state.taskFiltersScope);
  useEffect(() => {
    enterFilterScope(filterScope || layoutScope, {
      ...initialFilterValues(initialStatus, initialAssigneeId, initialProjectId),
      ...linkState.filters,
    });
  }, [
    linkState,
    enterFilterScope,
    filterScope,
    layoutScope,
    initialAssigneeId,
    initialProjectId,
    initialStatus,
  ]);
  const statusFilter = filters.status;
  const hideDone = filters.hideDone === 'on';
  const assigneeFilter = filters.assignee;
  const projectFilter = filters.project;
  const releaseFilter = filters.release;
  const isMobile = useIsMobile();
  // На телефоне группировка, сортировка, обновление, CSV и поля живут в
  // нижней шторке фильтров: отдельная кнопка «Ещё» раскрывала их инлайн
  // над списком и съедала первый экран.
  const pageSize = isMobile === false ? PAGE_SIZE : MOBILE_PAGE_SIZE;
  const [groupBy, setGroupBy] = useState<GroupBy>(
    isGroupBy(linkState.group) ? linkState.group : initialGroupBy,
  );
  const [activePreset, setActivePreset] = useState('');
  const currentUserId = useKanbanStore((state) => state.currentUser.id);
  const [draftQuery, setDraftQuery] = useState(linkState.query);
  useEffect(() => {
    if (filterUrlKey === lastFilterUrlKeyRef.current) return;
    lastFilterUrlKeyRef.current = filterUrlKey;
    // Собственная запись URL отражает уже выбранное состояние. Не принимаем её
    // за back/forward, иначе «Без группировки» отскакивает к initialGroupBy.
    if (filterUrlKey === lastWrittenUrlKeyRef.current) return;
    // Следующий эффект не должен затереть back/forward прежним локальным состоянием.
    skipUrlWriteRef.current = true;
    const decoded = decodeGridFilters(urlParams.get('filters'));
    const legacyRelease = urlParams.get('releaseId');
    setFilters({
      ...initialFilterValues(initialStatus, initialAssigneeId, initialProjectId),
      ...decoded,
      ...(legacyRelease && !decoded.release ? { release: legacyRelease } : {}),
    });
    const nextGroup = urlParams.get('group') || '';
    setGroupBy(isGroupBy(nextGroup) ? nextGroup : initialGroupBy);
    const nextQuery = urlParams.get('q') || '';
    setQuery(nextQuery);
    setDraftQuery(nextQuery);
    setActivePreset('');
    setPage(1);
  }, [
    filterUrlKey,
    urlParams,
    initialStatus,
    initialAssigneeId,
    initialProjectId,
    initialGroupBy,
    setFilters,
  ]);
  useEffect(() => {
    if (skipUrlWriteRef.current) {
      skipUrlWriteRef.current = false;
      return;
    }
    // Пишем, только когда фильтры экрана уже подняты: иначе первый проход
    // стирал бы из ссылки то, что ещё не успело примениться.
    if (activeFilterScope !== (filterScope || layoutScope)) return;
    const params = new URLSearchParams(window.location.search);
    const encoded = encodeFiltersParam(filters);
    params.set('filters', encoded || 'all');
    params.set('group', groupBy);
    if (query) params.set('q', query);
    else params.delete('q');
    // Старые одиночные параметры уже вошли в filters: оставь их — и сброшенный
    // фильтр вернулся бы после перезагрузки.
    for (const legacy of ['status', 'assignee', 'project', 'releaseId']) params.delete(legacy);
    lastWrittenUrlKeyRef.current = gridUrlKey(params);
    const next = params.toString();
    if (next !== window.location.search.replace(/^\?/, ''))
      window.history.replaceState(
        window.history.state,
        '',
        next ? `${gridPathname}?${next}` : gridPathname,
      );
  }, [activeFilterScope, filterScope, filters, gridPathname, groupBy, layoutScope, query]);
  // Искать по Enter неудобно: подхватываем ввод сами, с паузой на дописывание.
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(draftQuery), 350);
    return () => window.clearTimeout(timer);
  }, [draftQuery]);
  const [availableTags, setAvailableTags] = useState<
    Array<{ tag: string; label: string; count: number }>
  >([]);
  const [availableReleases, setAvailableReleases] = useState<
    Array<{ id: string; name: string; status: string }>
  >([]);

  // Панель фильтров общая с доской: переключение вида не схлопывает её.
  const showFilters = useKanbanStore((state) => state.filtersPanelOpen);
  const setShowFilters = useKanbanStore((state) => state.setFiltersPanelOpen);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  // Чекбоксы в мобильных карточках видны только в режиме выбора: постоянная
  // колонка галок съедала ширину заголовка без пользы в обычном просмотре.
  const [selectionMode, setSelectionMode] = useState(false);
  const toggleSelectionMode = () => {
    setSelectionMode((current) => {
      if (current) setSelectedIds(new Set());
      return !current;
    });
  };
  const [columnWidths, setColumnWidths] = useState(COLUMN_WIDTHS);
  const [visibleColumns, setVisibleColumns] = useState<ColumnKey[]>(DEFAULT_COLUMNS);
  const [loadedLayoutScope, setLoadedLayoutScope] = useState<string | null>(null);
  const [layoutDirty, setLayoutDirty] = useState(false);
  // Ответ с сохранённой раскладкой может прийти после того, как юзер уже
  // поменял колонки или сортировку: тогда он не должен их перетирать.
  const layoutDirtyRef = useRef(false);
  useEffect(() => {
    layoutDirtyRef.current = layoutDirty;
  }, [layoutDirty]);
  const [sorts, setSortsState] = useState<Sort[]>(() => defaultSortsFor(layoutScope));
  // Сортировка, выбранная руками, запоминается вместе с колонками: после
  // перезагрузки список открывался снова по дате обновления.
  const setSorts = (next: Sort[] | ((current: Sort[]) => Sort[])) => {
    setLayoutDirty(true);
    setSortsState(next);
  };
  const [views, setViews] = useState<SavedView[]>([]);
  const [viewsRequested, setViewsRequested] = useState(true);
  const [activeViewId, setActiveViewId] = useState('');
  const [saveViewOpen, setSaveViewOpen] = useState(false);
  const [viewName, setViewName] = useState('');
  const [addingStageId, setAddingStageId] = useState<string | null>(null);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [collapsedTaskIds, setCollapsedTaskIds] = useState<Set<string>>(new Set());
  // На телефоне поля правятся в раскрывающемся блоке карточки: иначе список
  // превращается в простыню контролов.
  const [editingCardIds, setEditingCardIds] = useState<Set<string>>(new Set());
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const availableColumns = (Object.keys(COLUMN_LABELS) as ColumnKey[]).filter(
    (column) => showProject || column !== 'project',
  );
  const orderedVisibleColumns = visibleColumns.filter((column) =>
    availableColumns.includes(column),
  );
  const hiddenColumns = availableColumns.filter((column) => !visibleColumns.includes(column));
  const reorderColumns = (activeId: string, overId: string) => {
    setLayoutDirty(true);
    setVisibleColumns((columns) => {
      const oldIndex = columns.indexOf(activeId as ColumnKey);
      const newIndex = columns.indexOf(overId as ColumnKey);
      return oldIndex < 0 || newIndex < 0 ? columns : arrayMove(columns, oldIndex, newIndex);
    });
  };
  const toggleColumn = (column: ColumnKey, checked: boolean) => {
    setLayoutDirty(true);
    setVisibleColumns((columns) =>
      checked ? [...columns, column] : columns.filter((item) => item !== column),
    );
  };
  const activeFilterCount = Object.entries(filters).filter(
    ([key, value]) =>
      value !== EMPTY_FILTERS[key as FilterFieldKey] && (key !== 'project' || showProject),
  ).length;
  const orderedTasks = useMemo(() => {
    if (loadPage) {
      if (groupBy !== 'hierarchy') return tasks;
      // Родители приходят отдельно: они не совпадения фильтра, а ветка к ним.
      return orderTasksAsTree(tasks, [...tasks, ...(serverPage.ancestors || [])]);
    }
    const value = (task: BxTask, key: SortKey) => {
      if (key === 'project') return projectById[task.projectId]?.name || '';
      if (key === 'stage') return task.stageId;
      if (key === 'assignee') return task.assigneeName || '';
      if (key === 'creator') return task.creatorName || '';
      // Без спринта задача уходит в конец списка, а не в начало.
      if (key === 'sprint') return task.sprintName || '\uffff';
      if (key === 'release') return task.releaseName || '\uffff';
      if (key === 'deadline') return task.dueDate || '9999-12-31';
      if (key === 'actual') return task.actualTime;
      if (key === 'updated') return task.updatedDate;
      if (key === 'description') return task.description;
      if (key === 'created') return task.createdDate;
      if (key === 'comments') return task.commentsCount ?? task.comments.length;
      if (key === 'parent') return task.parentId || '';
      if (key === 'storyPoints') return task.storyPoints || 0;
      if (key === 'size') return TASK_SIZES.indexOf(sizeFromTags(task.tags || []) as TaskSize);
      if (key === 'prio') return prioFromTags(task.tags || []) || 'Z';
      if (key === 'taskType') return kindFromTags(task.tags || []) || 'z';
      if (key === 'tags')
        return (task.tags?.length ? task.tags : extractTaskTags(task.title, task.description)).join(
          ' ',
        );
      return task.title;
    };
    const needle = query.trim().toLocaleLowerCase('ru');
    const matchingTasks = tasks
      .filter((task) => {
        if (hideDone && task.status === 'done') return false;
        if (statusFilter === 'active') {
          if (task.status === 'done') return false;
        } else if (statusFilter === 'overdue') {
          if (!task.dueDate || task.status === 'done' || new Date(task.dueDate) >= new Date())
            return false;
        } else if (statusFilter === 'attention') {
          if (!needsDeadlineAttention(task)) return false;
        } else if (statusFilter === 'week') {
          if (!isDueThisWeek(task)) return false;
        } else if (statusFilter === 'no_deadline') {
          if (task.dueDate || task.status === 'done') return false;
        } else if (statusFilter !== 'all' && task.status !== statusFilter) return false;
        if (assigneeFilter !== 'all' && task.assigneeId !== assigneeFilter) return false;
        if (showProject && projectFilter !== 'all' && task.projectId !== projectFilter)
          return false;
        if (releaseFilter === 'none' && task.releaseId) return false;
        if (releaseFilter !== 'all' && releaseFilter !== 'none' && task.releaseId !== releaseFilter)
          return false;
        const searchText = `${task.title} ${task.id} ${task.description} ${projectById[task.projectId]?.name || ''} ${task.assigneeName || ''} ${stages.find((stage) => String(stage.id) === String(task.stageId))?.name || ''}`;
        return !needle || searchText.toLocaleLowerCase('ru').includes(needle);
      })
      .sort((left, right) => {
        for (const sort of sorts) {
          const leftValue = value(left, sort.key);
          const rightValue = value(right, sort.key);
          const result =
            typeof leftValue === 'number' && typeof rightValue === 'number'
              ? leftValue - rightValue
              : String(leftValue).localeCompare(String(rightValue), 'ru');
          if (result) return sort.direction === 'asc' ? result : -result;
        }
        return 0;
      });
    if (groupBy !== 'hierarchy') return matchingTasks;
    return orderTasksAsTree(matchingTasks, tasks);
  }, [
    serverPage.ancestors,
    assigneeFilter,
    projectById,
    projectFilter,
    releaseFilter,
    query,
    showProject,
    sorts,
    stages,
    statusFilter,
    hideDone,
    tasks,
    groupBy,
    loadPage,
  ]);
  const loadedPageCount = Math.max(1, Math.ceil(tasks.length / pageSize));
  const pageCount = loadPage
    ? Math.max(1, Math.ceil(serverPage.total / pageSize))
    : Math.max(1, Math.ceil(orderedTasks.length / pageSize));
  const totalPageCount = effectiveTotal
    ? Math.max(1, Math.ceil(effectiveTotal / pageSize))
    : pageCount;
  const pageStart = (page - 1) * pageSize;
  // Подтянутые родители в счёт страницы не идут: это контекст, а не результат.
  const matchedOnPage = loadPage ? tasks.length : orderedTasks.length;
  const pageTasks = loadPage ? orderedTasks : orderedTasks.slice(pageStart, pageStart + pageSize);
  const loadNextPage = async () => {
    if (loadPage) {
      if (page < pageCount) setPage((value) => value + 1);
      return;
    }
    if (page < pageCount) {
      setPage((value) => value + 1);
      return;
    }
    if (hasMore && onLoadMore) {
      await onLoadMore();
      setPage((value) => value + 1);
    }
  };
  const hierarchy = useMemo(() => {
    const pageTaskIds = new Set(pageTasks.map((task) => task.id));
    const pageTaskById = new Map(pageTasks.map((task) => [task.id, task]));
    const childCount = new Map<string, number>();
    const depthById = new Map<string, number>();
    const isVisible = new Map<string, boolean>();
    for (const task of pageTasks) {
      if (task.parentId && pageTaskIds.has(task.parentId)) {
        childCount.set(task.parentId, (childCount.get(task.parentId) || 0) + 1);
      }
      let depth = 0;
      let parentId = task.parentId;
      let visible = true;
      const seen = new Set<string>();
      while (parentId && pageTaskById.has(parentId) && !seen.has(parentId)) {
        seen.add(parentId);
        depth += 1;
        if (collapsedTaskIds.has(parentId)) visible = false;
        parentId = pageTaskById.get(parentId)?.parentId;
      }
      depthById.set(task.id, depth);
      isVisible.set(task.id, visible);
    }
    return { childCount, depthById, isVisible };
  }, [collapsedTaskIds, pageTasks]);
  // Родители, дотянутые ради ветки: под фильтр они не подошли, поэтому в списке
  // показываем их приглушённо — как контекст, а не как найденное.
  const contextTaskIds = useMemo(() => {
    if (groupBy !== 'hierarchy') return new Set<string>();
    const matched = new Set(tasks.map((task) => task.id));
    return new Set(orderedTasks.filter((task) => !matched.has(task.id)).map((task) => task.id));
  }, [groupBy, orderedTasks, tasks]);
  const displayPageTasks =
    groupBy === 'hierarchy'
      ? pageTasks.filter((task) => hierarchy.isVisible.get(task.id))
      : pageTasks;
  // Серверная группировка: сервер отдаёт задачи уже подряд по группам и итоги
  // по всему списку, а не по странице. Клиентский вариант остаётся для гридов
  // без loadPage.
  const serverGroups = serverPage.groups;
  const [stageNames, setStageNames] = useState<Record<string, string>>({});
  // Фазы каждого проекта запрашиваем один раз: иначе фаза, которой нет в
  // ответе (удалённая, «0»), перезапускала загрузку по кругу.
  const requestedStageProjectsRef = useRef(new Set<string>());
  useEffect(() => {
    if (groupBy !== 'stage' || !serverGroups?.length) return;
    const known = new Set(stages.map((stage) => String(stage.id)));
    const projectIds = [
      ...new Set(
        serverGroups
          .map((group) => group.key.split('|'))
          .filter(([, stageId]) => stageId && stageId !== '0' && !known.has(stageId))
          .map(([projectId]) => projectId)
          .filter(
            (projectId) =>
              projectId && projectId !== '0' && !requestedStageProjectsRef.current.has(projectId),
          ),
      ),
    ].slice(0, 20);
    if (!projectIds.length) return;
    projectIds.forEach((id) => requestedStageProjectsRef.current.add(id));
    void Promise.all(projectIds.map((id) => fetchProjectStages(id).catch(() => []))).then(
      (lists) => {
        const next: Record<string, string> = {};
        for (const list of lists) for (const stage of list) next[String(stage.id)] = stage.name;
        setStageNames((current) => ({ ...current, ...next }));
      },
    );
  }, [groupBy, serverGroups, stages]);
  const groupedPageTasks = useMemo(() => {
    if (groupBy === 'none' || groupBy === 'hierarchy')
      return [
        {
          key: '',
          label: '',
          tasks: displayPageTasks,
          count: displayPageTasks.length,
          continued: false,
        },
      ];
    if (loadPage && serverGroups) {
      const byKey = new Map(serverGroups.map((group) => [group.key, group]));
      // Где начинается группа в общем списке — чтобы пометить «продолжение»,
      // если она началась на прошлой странице.
      const startOf = new Map<string, number>();
      let offset = 0;
      for (const group of serverGroups) {
        startOf.set(group.key, offset);
        offset += group.count;
      }
      const stageLabel = (key: string, projectLabel: string) => {
        const stageId = key.split('|')[1] || '';
        const name =
          stages.find((stage) => String(stage.id) === stageId)?.name || stageNames[stageId];
        const stageText = stageId === '0' || !stageId ? t('Без фазы') : name || t('Фаза');
        // У только что созданной задачи в зеркале ещё нет имени проекта: берём его
        // из справочника, иначе заголовок начинался с пустоты и точки.
        const projectName =
          projectLabel || projectById[key.split('|')[0]]?.name || t('Без проекта');
        return showProject ? `${projectName} · ${stageText}` : stageText;
      };
      const result: Array<{
        key: string;
        label: string;
        tasks: BxTask[];
        count: number;
        continued: boolean;
      }> = [];
      for (const task of displayPageTasks) {
        const key = task.groupKey ?? '';
        const last = result[result.length - 1];
        if (last && last.key === key) {
          last.tasks.push(task);
          continue;
        }
        const group = byKey.get(key);
        // Для фаз пустую подпись проекта дорисует stageLabel по id из ключа.
        const label =
          group?.label || (groupBy === 'project' ? projectById[key]?.name || t('Без проекта') : '');
        result.push({
          key,
          label: groupBy === 'stage' ? stageLabel(key, label) : label,
          tasks: [task],
          count: group?.count ?? 1,
          continued: (startOf.get(key) ?? pageStart) < pageStart,
        });
      }
      return withUniqueGroupLabels(result);
    }
    const labels =
      groupBy === 'stage'
        ? Object.fromEntries(stages.map((stage) => [stage.id, stage.name]))
        : groupBy === 'release'
          ? Object.fromEntries(availableReleases.map((release) => [release.id, release.name]))
          : Object.fromEntries(users.map((user) => [user.id, user.name]));
    return Object.entries(
      displayPageTasks.reduce<Record<string, BxTask[]>>((groups, task) => {
        const key =
          groupBy === 'stage'
            ? task.stageId
            : groupBy === 'project'
              ? task.projectId || '0'
              : groupBy === 'client'
                ? task.client || 'none'
                : groupBy === 'release'
                  ? task.releaseId || 'none'
                  : task.assigneeId || '';
        (groups[key] ||= []).push(task);
        return groups;
      }, {}),
    ).map(([key, groupedTasks]) => ({
      key,
      label:
        labels[key] ||
        (groupBy === 'stage'
          ? t('Без фазы')
          : groupBy === 'project'
            ? projectById[key]?.name || t('Без проекта')
            : groupBy === 'client'
              ? key === 'none'
                ? t('Без клиента')
                : key
              : groupBy === 'release'
                ? t('Без релиза')
                : t('Не назначен')),
      tasks: groupedTasks,
      count: groupedTasks.length,
      continued: false,
    }));
  }, [
    displayPageTasks,
    groupBy,
    availableReleases,
    loadPage,
    pageStart,
    serverGroups,
    showProject,
    projectById,
    stageNames,
    stages,
    users,
  ]);
  // Свёрнутые группы: заголовок — кнопка, строки прячутся.
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const panelTaskIds = useMemo(
    () =>
      groupedPageTasks
        .filter((group) => !collapsedGroups.has(group.key))
        .flatMap((group) => group.tasks.map((task) => task.id)),
    [collapsedGroups, groupedPageTasks],
  );
  useEffect(() => {
    if (!selectedTaskId) return;
    const row = document.querySelector<HTMLElement>(`[data-task-id="${selectedTaskId}"]`);
    row?.scrollIntoView({ block: 'nearest' });
  }, [selectedTaskId]);
  const toggleGroup = (key: string) =>
    setCollapsedGroups((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const groupHeader = (group: {
    key: string;
    label: string;
    count: number;
    continued: boolean;
  }) => (
    <button
      type="button"
      onClick={() => toggleGroup(group.key)}
      aria-expanded={!collapsedGroups.has(group.key)}
      className="flex w-full items-center gap-1.5 text-left font-medium text-ink max-sm:min-h-11"
    >
      {collapsedGroups.has(group.key) ? (
        <ChevronRight className="size-4 shrink-0" strokeWidth={1.7} />
      ) : (
        <ChevronDown className="size-4 shrink-0" strokeWidth={1.7} />
      )}
      <span className="truncate">{group.label}</span>
      <span className="shrink-0 font-normal tabular-nums text-ink-faint">{group.count}</span>
      {group.continued && (
        <span className="shrink-0 font-normal text-ink-faint">{t('· продолжение')}</span>
      )}
    </button>
  );
  const tableColumnCount = orderedVisibleColumns.length + 2;
  // Data arrives in PAGE_SIZE-sized chunks, so a short unfiltered list may
  // still be incomplete. Let only a deliberately narrowed, partial result
  // grow with its content; otherwise preserve the compact scrollport.
  const hasNarrowingFilter =
    Boolean(query.trim()) ||
    statusFilter !== 'all' ||
    hideDone ||
    assigneeFilter !== 'all' ||
    (showProject && projectFilter !== 'all');
  const tableHeightClass =
    layoutScope === 'my' || (hasNarrowingFilter && orderedTasks.length < pageSize)
      ? 'max-h-none'
      : showProject || layoutScope === 'projects'
        ? 'max-h-[calc(100dvh-17rem)]'
        : 'max-h-[calc(100dvh-28rem)]';
  const tableScrollClass =
    tableHeightClass === 'max-h-none' ? 'overflow-x-auto' : 'overflow-auto overscroll-contain';
  const visiblePageCount = loadPage
    ? totalPageCount
    : !hasNarrowingFilter && totalCount
      ? totalPageCount
      : pageCount;
  const pageNumbers = paginationNumbers(page, visiblePageCount);
  const goToPage = (nextPage: number) => {
    if (loadPage && nextPage <= pageCount) {
      setPage(nextPage);
      return;
    }
    if (nextPage <= pageCount) {
      setPage(nextPage);
      return;
    }
    if (nextPage === page + 1) void loadNextPage();
  };

  // Смена страницы показывает новый срез задач там же, где стоял человек:
  // без прокрутки в начало после «Вперёд» видно хвост списка. Начало списка
  // это верх мобильной выдачи либо скролл контейнера таблицы на десктопе.
  const listTopRef = useRef<HTMLDivElement | null>(null);
  const prevPageRef = useRef(page);
  useEffect(() => {
    if (prevPageRef.current === page) return;
    prevPageRef.current = page;
    const scroller = tableFade.ref.current;
    const target = scroller ?? listTopRef.current;
    if (scroller) scroller.scrollTop = 0;
    if (target) {
      target.scrollIntoView({ block: 'start' });
      const headerHeight =
        parseFloat(
          getComputedStyle(document.documentElement).getPropertyValue('--page-header-h'),
        ) || 0;
      if (headerHeight > 0) window.scrollBy(0, -headerHeight);
    }
  }, [page]);

  // Только на смену начальных значений из URL. Раньше эти эффекты срабатывали
  // и при монтировании, поэтому переключение доска → список стирало фильтр,
  // набранный на доске.
  const initialFromUrl = useRef({ assignee: initialAssigneeId, project: initialProjectId });
  useEffect(() => {
    if (initialFromUrl.current.assignee !== initialAssigneeId) {
      initialFromUrl.current.assignee = initialAssigneeId;
      setFilter('assignee', initialAssigneeId);
    }
    if (initialFromUrl.current.project !== initialProjectId) {
      initialFromUrl.current.project = initialProjectId;
      setFilter('project', initialProjectId);
    }
  }, [initialAssigneeId, initialProjectId, setFilter]);

  // Теги подтягиваем под текущую область: проект страницы либо выбранный
  // в фильтре проект, иначе все доступные задачи.
  const tagScope = tagsProjectId || (showProject ? projectFilter : 'all');
  useEffect(() => {
    if (!showFilters) return;
    let cancelled = false;
    void fetch(`/api/tasks/tags?projectId=${encodeURIComponent(tagScope)}`)
      .then((response) => response.json())
      .then((data) => {
        if (!cancelled) setAvailableTags(Array.isArray(data.tags) ? data.tags : []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [showFilters, tagScope]);

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/releases?options=1')
      .then((response) => response.json())
      .then((data) => {
        if (!cancelled) setAvailableReleases(Array.isArray(data.releases) ? data.releases : []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [showFilters]);

  useEffect(() => {
    if (!viewScope || !viewsRequested) return;
    void fetch(`/api/task-views?scope=${viewScope}`)
      .then((response) => response.json())
      .then((data) => setViews(data.views || []));
  }, [viewScope, viewsRequested]);

  useEffect(() => {
    let cancelled = false;
    setLoadedLayoutScope(null);
    setLayoutDirty(false);
    layoutDirtyRef.current = false;
    setVisibleColumns(DEFAULT_COLUMNS);
    setColumnWidths(COLUMN_WIDTHS);
    setSortsState(defaultSortsFor(layoutScope));
    void fetch(`/api/task-grid-preferences?scope=${encodeURIComponent(layoutScope)}`)
      .then((response) => response.json())
      .then((data) => {
        if (cancelled || !data.preference || layoutDirtyRef.current) return;
        const version = Number(data.preference.layoutVersion) || 0;
        const saved = normalizeVisibleColumns(data.preference.visibleColumns);
        setVisibleColumns(upgradeGridColumns(saved, version));
        if (version < GRID_LAYOUT_VERSION) setLayoutDirty(true);
        if (data.preference.columnWidths && typeof data.preference.columnWidths === 'object') {
          setColumnWidths({ ...COLUMN_WIDTHS, ...data.preference.columnWidths });
        }
        if (Array.isArray(data.preference.sorts))
          setSortsState(
            upgradeGridSorts(data.preference.sorts, version, defaultSortsFor(layoutScope)),
          );
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadedLayoutScope(layoutScope);
      });
    return () => {
      cancelled = true;
    };
  }, [layoutScope]);

  useEffect(() => {
    if (loadedLayoutScope !== layoutScope || !layoutDirty) return;
    const timer = window.setTimeout(() => {
      void fetch('/api/task-grid-preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope: layoutScope,
          config: {
            layoutVersion: GRID_LAYOUT_VERSION,
            visibleColumns,
            columnWidths: customColumnWidths(columnWidths),
            sorts,
          },
        }),
      });
    }, 400);
    return () => window.clearTimeout(timer);
  }, [columnWidths, layoutDirty, layoutScope, loadedLayoutScope, sorts, visibleColumns]);

  useEffect(() => {
    setPage(1);
    setSelectedIds(new Set());
  }, [filters, groupBy, pageSize, query, sorts]);
  useEffect(() => {
    setPage((currentPage) => Math.min(currentPage, pageCount));
  }, [pageCount]);
  useEffect(() => {
    setCollapsedTaskIds(new Set());
  }, [groupBy]);

  // Раньше одна и та же страница уходила 2–3 раза: эффект перезапускался на
  // новой ссылке на filters/sorts с теми же значениями, а на телефоне первый
  // запрос шёл с размером страницы десктопа, пока useIsMobile не ответил.
  // Теперь запрос откладывается на тик (схлопывает первые рендеры) и не
  // повторяется с тем же ключом; ответ применяется по номеру запроса.
  const pageRequest = useMemo<TaskGridPageQuery>(
    () => ({
      page,
      query,
      limit: pageSize,
      sorts,
      filters: { ...filters, project: showProject ? filters.project : 'all' },
      hierarchy: groupBy === 'hierarchy',
      groupBy: groupBy === 'hierarchy' ? 'none' : groupBy,
    }),
    [filters, groupBy, page, pageSize, query, showProject, sorts],
  );
  const resultKey = JSON.stringify([pageRequest, loadPageVersion]);
  const requestKey = JSON.stringify([resultKey, serverPageRetry, tasksVersion]);
  const serverPageMatches = !loadPage || loadedResultKey === resultKey;
  const isServerPagePending = Boolean(loadPage) && (!serverPageMatches || isServerPageLoading);
  const blockPageActions = Boolean(loadPage) && (isServerPagePending || Boolean(serverPageError));
  const showServerPageLoader =
    Boolean(loadPage) && (!serverPageReady || (!serverPageMatches && tasks.length === 0));
  const showServerPageEmpty =
    serverPageReady &&
    serverPageMatches &&
    !isServerPageLoading &&
    tasks.length === 0 &&
    !serverPageError;
  const tableFade = useScrollFade<HTMLDivElement>([
    isMobile,
    serverPageReady,
    serverPageMatches,
    tasks.length,
  ]);
  const lastPageKeyRef = useRef('');
  // Кнопка «Обновить» ждёт, пока страница перечитана: иначе нажатие нечем подтвердить.
  const refreshWaiters = useRef<Array<{ ok: () => void; fail: () => void }>>([]);
  const pageRequestIdRef = useRef(0);
  const activePageRequest = useRef<AbortController | null>(null);
  useEffect(() => () => activePageRequest.current?.abort(), []);
  useEffect(() => {
    if (!loadPageRef.current) return;
    if (requestKey === lastPageKeyRef.current) return;
    // Отменяем только при реально новой выборке. Иначе ререндер с тем же ключом
    // оставлял экран без запроса: новый эффект пропускал его по lastPageKeyRef.
    activePageRequest.current?.abort();
    // Новая выборка делается до нового запроса, поэтому старый ответ уже не текущий.
    pageRequestIdRef.current += 1;
    const timer = window.setTimeout(() => {
      const load = loadPageRef.current;
      if (!load) return;
      lastPageKeyRef.current = requestKey;
      const requestId = ++pageRequestIdRef.current;
      const isCurrent = () => requestId === pageRequestIdRef.current;
      const controller = new AbortController();
      activePageRequest.current?.abort();
      activePageRequest.current = controller;
      setIsServerPageLoading(true);
      setServerPageError(null);
      void load(pageRequest, controller.signal)
        .then((nextPage) => {
          if (!isCurrent()) return;
          setServerPage(nextPage);
          setLoadedResultKey(resultKey);
          setServerPageReady(true);
          setPagedTasks(nextPage.tasks, nextPage.total);
          refreshWaiters.current.splice(0).forEach((waiter) => waiter.ok());
        })
        .catch(() => {
          if (!isCurrent()) return;
          // Ошибка не должна запоминать ключ, иначе «Повторить» с теми же
          // параметрами не сработает.
          lastPageKeyRef.current = '';
          refreshWaiters.current.splice(0).forEach((waiter) => waiter.fail());
          setLoadedResultKey(resultKey);
          setServerPageError(t('Не удалось загрузить страницу. Повторите попытку.'));
          setServerPageReady(true);
        })
        .finally(() => {
          if (isCurrent()) setIsServerPageLoading(false);
        });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [pageRequest, requestKey, resultKey, setPagedTasks]);
  useEffect(() => {
    if (!loadPage || serverPageMatches) return;
    // Прежние строки остаются на экране, пока идёт запрос (приглушены и недоступны): пустой
    // экран с отложенной крутилкой на листание выглядел как зависание. Итог тоже прежний:
    // с нулём число страниц схлопывалось до одной, и номер страницы возвращался на первую.
    setSelectedIds(new Set());
  }, [loadPage, serverPageMatches]);

  const refreshPage = () =>
    new Promise<void>((resolve, reject) => {
      // Без ответа за 20 секунд считаем обновление неудавшимся, крутилка не висит вечно.
      const timer = window.setTimeout(() => reject(new Error('timeout')), 20_000);
      refreshWaiters.current.push({
        ok: () => (window.clearTimeout(timer), resolve()),
        fail: () => (window.clearTimeout(timer), reject(new Error('failed'))),
      });
      useKanbanStore.getState().bumpTasksVersion();
    });

  const resetFilters = () => {
    if (isMobile) setShowFilters(false);
    setQuery('');
    setDraftQuery('');
    setFilters(EMPTY_FILTERS);
    setActivePreset('');
  };
  const applyView = (id: string) => {
    if (id === 'default') {
      setActiveViewId('');
      setFilters(initialFilterValues(initialStatus, 'all', 'all'));
      setGroupBy('none');
      setSorts(defaultSortsFor(layoutScope));
      setVisibleColumns(DEFAULT_COLUMNS);
      setColumnWidths(COLUMN_WIDTHS);
      setLayoutDirty(true);
      return;
    }
    setActiveViewId(id);
    const view = views.find((item) => item.id === id);
    if (!view) return;
    const config = view.config;
    setFilters({ ...EMPTY_FILTERS, ...config.filters });
    // Иначе применённое вью видно только по счётчику у свёрнутой панели.
    setShowFilters(true);
    setGroupBy(config.groupBy);
    setSorts(config.sorts);
    setVisibleColumns(normalizeVisibleColumns(config.visibleColumns));
    setColumnWidths({ ...COLUMN_WIDTHS, ...config.columnWidths });
    // Раскладка вью становится раскладкой экрана: вернувшись, юзер видит список
    // таким, каким оставил, а не прежнюю сортировку.
    setLayoutDirty(true);
  };
  const saveView = async () => {
    const name = viewName.trim();
    if (!name || !viewScope) return;
    const config = {
      filters,
      groupBy,
      sorts,
      visibleColumns,
      columnWidths: customColumnWidths(columnWidths),
    };
    const response = await fetch('/api/task-views', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, scope: viewScope, config }),
    });
    const { view } = await response.json();
    if (view) {
      setViews((items) => [...items, view]);
      setActiveViewId(view.id);
      setSaveViewOpen(false);
      setViewName('');
    }
  };
  const deleteView = async (id: string) => {
    const view = views.find((item) => item.id === id);
    if (!view) return;
    const ok = await confirm({
      title: t('Удалить вид «{0}»?', view.name),
      confirmLabel: t('Удалить'),
      destructive: true,
    });
    if (!ok) return;
    const response = await fetch(`/api/task-views?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (!response.ok) {
      gridToasts.failed(t('Не удалось удалить вид'));
      return;
    }
    setViews((items) => items.filter((item) => item.id !== id));
    if (activeViewId === id) applyView('default');
    gridToasts.saved(t('Вид удалён'));
  };
  const toggleSelected = (id: string) =>
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const togglePage = () =>
    setSelectedIds((current) =>
      pageTasks.every((task) => current.has(task.id))
        ? new Set([...current].filter((id) => !pageTasks.some((task) => task.id === id)))
        : new Set([...current, ...pageTasks.map((task) => task.id)]),
    );
  // Выгрузка того, что сейчас на экране: колонки берём видимые, значения —
  // человекочитаемые, чтобы файл можно было открыть и сразу отправить.
  const exportCsv = async () => {
    const columns = orderedVisibleColumns;
    let rows = selectedIds.size
      ? displayPageTasks.filter((task) => selectedIds.has(task.id))
      : loadPageRef.current
        ? serverPage.tasks
        : displayPageTasks;
    // Без выбора выгружаем всё, что подходит под фильтры, а не только открытую страницу:
    // иначе файл из 50 строк выглядел бы полным списком. Потолок защищает портал и браузер.
    const load = loadPageRef.current;
    const total = effectiveTotal ?? rows.length;
    if (!selectedIds.size && load && total > rows.length) {
      const EXPORT_LIMIT = 2000;
      try {
        const collected = new Map<string, BxTask>();
        const request = {
          query,
          limit: 100,
          sorts,
          filters: { ...filters, project: showProject ? filters.project : 'all' },
          hierarchy: false,
          groupBy: 'none',
        };
        for (let next = 1; collected.size < Math.min(total, EXPORT_LIMIT); next += 1) {
          const result = await load({ ...request, page: next });
          if (!result.tasks.length) break;
          for (const task of result.tasks) collected.set(task.id, task);
        }
        rows = [...collected.values()];
      } catch (error) {
        gridToasts.failed(t('Не удалось выгрузить все задачи'), error);
        return;
      }
    }
    if (!rows.length) {
      gridToasts.failed(t('Нечего выгружать'), new Error(t('В списке нет задач')));
      return;
    }
    const value = (task: BxTask, column: ColumnKey) => {
      if (column === 'title') return task.title;
      if (column === 'project') return projectById[task.projectId]?.name || '';
      if (column === 'stage')
        return stages.find((stage) => String(stage.id) === String(task.stageId))?.name || '';
      // Имя может не прийти в строке зеркала: в CSV оно не должно пропадать,
      // если в интерфейсе человек виден по справочнику.
      if (column === 'assignee')
        return task.assigneeName || users.find((user) => user.id === task.assigneeId)?.name || '';
      if (column === 'creator')
        return task.creatorName || users.find((user) => user.id === task.creatorId)?.name || '';
      if (column === 'sprint') return task.sprintName || '';
      if (column === 'release') return task.releaseName || '';
      if (column === 'deadline') return task.dueDate || '';
      if (column === 'size') return sizeFromTags(task.tags || []) || '';
      if (column === 'prio') return prioFromTags(task.tags || []) || '';
      if (column === 'taskType') return kindFromTags(task.tags || []) || '';
      if (column === 'actual') return String(task.actualTime ?? '');
      if (column === 'updated') return task.updatedDate || '';
      if (column === 'created') return task.createdDate || '';
      if (column === 'description') return task.description || '';
      if (column === 'comments') return String(task.commentsCount ?? 0);
      if (column === 'parent') return task.parentId || '';
      if (column === 'tags') return (task.tags || []).join(' ');
      return '';
    };
    downloadCsv(`tasks-${new Date().toISOString().slice(0, 10)}.csv`, [
      ['ID', ...columns.map((column) => COLUMN_LABELS[column])],
      ...rows.map((task) => [task.id, ...columns.map((column) => value(task, column))]),
    ]);
    gridToasts.saved(t('Выгружено задач: {0}', rows.length));
  };

  const applyBulk = (field: 'assigneeId' | 'status', value: string) => {
    // Запоминаем прежние значения: применить статус к двадцати задачам легко,
    // а вот вернуть всё обратно вручную — нет.
    const taskById = new Map(
      [...pageTasks, ...orderedTasks].map((task) => [task.id, task] as const),
    );
    const affectedTasks = [...selectedIds]
      .map((id) => taskById.get(id))
      .filter((task): task is BxTask => Boolean(task));
    // Контекстные родители не входят в серверную страницу и в setPagedTasks,
    // но массовая правка должна найти их и в сторе.
    for (const task of affectedTasks) rememberTask(task);
    const affected = affectedTasks.map((task) => ({ id: task.id }));
    void Promise.allSettled(affected.map(({ id }) => updateTaskField(id, field, value))).then(
      (results) => {
        const succeeded = affected.filter((_, index) => results[index].status === 'fulfilled');
        const failed = affected.filter((_, index) => results[index].status === 'rejected');
        setSelectedIds(new Set(failed.map(({ id }) => id)));
        if (succeeded.length)
          gridToasts.undoable(t('Изменено задач: {0}', succeeded.length), async () => {
            for (const { id } of succeeded) {
              const state = useKanbanStore.getState();
              const current =
                state.tasks.find((task) => task.id === id) ||
                state.allTasks.find((task) => task.id === id);
              const result = results[affected.findIndex((item) => item.id === id)];
              const undo = result.status === 'fulfilled' ? result.value : null;
              if (
                !undo ||
                !current ||
                (field === 'status' ? current.status : current.assigneeId || '') !== value
              )
                throw new Error(t('Задача изменилась, отмена не применена'));
              await state.undoTaskField(id, undo);
            }
          });
        const rejection = results.find((item) => item.status === 'rejected');
        if (rejection?.status === 'rejected')
          gridToasts.failed(t('Массовое изменение не прошло'), rejection.reason);
      },
    );
  };
  // Клик — сортировка только по этой колонке (↑ → ↓ → снять), Shift+клик —
  // добавить её следующим уровнем. Раньше любой клик молча добавлял колонку
  // в начало, и прежние сортировки незаметно оставались вторыми.
  const toggleSort = (key: SortKey, additive = false) => {
    setSorts((current) => {
      const currentSort = current.find((sort) => sort.key === key);
      const direction: Sort['direction'] | null = !currentSort
        ? 'asc'
        : currentSort.direction === 'asc'
          ? 'desc'
          : null;
      if (!additive) return direction ? [{ key, direction }] : [];
      if (!direction) return current.filter((sort) => sort.key !== key);
      return currentSort
        ? current.map((sort) => (sort.key === key ? { key, direction } : sort))
        : [...current, { key, direction }];
    });
  };
  // Номер уровня сортировки: при нескольких уровнях он показывает, в каком
  // порядке применены колонки.
  const sortLabel = (key: SortKey) => {
    const index = sorts.findIndex((sort) => sort.key === key);
    return index < 0 ? '' : sorts.length > 1 ? String(index + 1) : '';
  };
  const sortDirection = (key: SortKey) => sorts.find((sort) => sort.key === key)?.direction;
  const titleFluid = columnWidths.title === COLUMN_WIDTHS.title;
  const colWidth = (key: SortKey) =>
    key === 'title' && titleFluid ? undefined : columnWidths[key];
  // Галка 64 и действия 80 плюс видимые колонки: ниже этой ширины таблица прокручивается.
  const tableMinWidth = orderedVisibleColumns.reduce(
    (sum, key) => sum + (colWidth(key) ?? TITLE_MIN_WIDTH),
    144,
  );
  const resizeColumn = (key: SortKey, startX: number, startWidth: number) => {
    setLayoutDirty(true);
    const move = (event: PointerEvent) =>
      setColumnWidths((widths) => ({
        ...widths,
        [key]: Math.max(80, startWidth + event.clientX - startX),
      }));
    const end = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
  };
  // Название и галка остаются на месте при прокрутке вбок: без них в широкой таблице
  // непонятно, чья это строка. Только пока название первое, иначе оно не слева.
  const pinTitle = orderedVisibleColumns[0] === 'title';
  const pinBox = 'sticky left-0 z-[5] bg-canvas group-hover/row:bg-surface';
  const pinTitleCell =
    'sticky left-16 z-[5] border-r border-line bg-canvas group-hover/row:bg-surface';
  const sortableHead = (key: SortKey, label: string) => {
    const direction = sortDirection(key);
    return (
      <GridHead
        key={key}
        className={cn(
          'relative p-0',
          key === 'title' && pinTitle && 'sticky left-16 z-20 border-r border-line',
        )}
        style={{ width: colWidth(key) }}
        ariaSort={direction ? (direction === 'asc' ? 'ascending' : 'descending') : 'none'}
      >
        <button
          type="button"
          onClick={(event) => toggleSort(key, event.shiftKey)}
          title={t('Сортировать. Shift+клик — добавить вторым уровнем')}
          className="flex h-8 w-full items-center gap-1 px-2 text-left text-whisper max-sm:h-11 font-bold uppercase tracking-widest text-ink-faint transition-colors duration-fast hover:text-ink"
        >
          <span className="truncate">{label}</span>
          {/* Треугольник набора: видно, что колонка сортируется, даже по цвету. */}
          <svg
            className={cn(
              'h-3 w-3 shrink-0',
              direction ? 'text-ink opacity-100' : 'text-ink-muted opacity-100',
              direction === 'desc' && '-rotate-180',
            )}
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="m6 14 6-6 6 6"
              stroke="currentColor"
              strokeWidth={1.7}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          {sortLabel(key) ? (
            <span className="text-whisper tabular-nums">{sortLabel(key)}</span>
          ) : null}
        </button>
        <span
          role="separator"
          aria-label={t('Изменить ширину столбца {0}', label)}
          onPointerDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
            // Ширину берём с экрана: у резинового названия в состоянии её нет.
            resizeColumn(key, event.clientX, event.currentTarget.parentElement!.offsetWidth);
          }}
          className="absolute inset-y-0 right-0 z-10 w-1 cursor-col-resize hover:bg-ink"
        />
      </GridHead>
    );
  };

  const isReadOnly = showProject;
  // Поля конструктора описываем ровно теми значениями, которые понимает
  // /api/tasks/all: иначе фильтр обещал бы то, чего сервер не умеет.
  const clients = [
    ...new Set(projects.map((project) => project.client).filter(Boolean)),
  ] as string[];
  const filterFields: FilterField[] = taskFilterFields({
    users,
    tags: availableTags,
    statusLabels: STATUS_LABELS,
    projects: showProject
      ? [{ id: NO_PROJECT_ID, name: t(NO_PROJECT_NAME) }, ...projects]
      : undefined,
    clients,
    releases: availableReleases,
    stages,
  }).filter((field) => !hideReleaseFilter || field.key !== 'release');

  const filterValues: FilterValues = filters;

  const setFilterValue = (key: FilterFieldKey, value: string) => {
    setActivePreset('');
    setFilter(key, value);
  };

  // Шорткаты: то, что спрашивают каждый день, одним нажатием.
  const filterPresets = taskFilterPresets(currentUserId);

  const applyPreset = (preset: FilterPreset) => {
    const next = activePreset === preset.id ? null : preset;
    setActivePreset(next ? next.id : '');
    setFilters({ ...EMPTY_FILTERS, ...(next?.values ?? {}) });
  };

  const filterControls = (
    <TaskFilterBar
      fields={filterFields}
      values={filterValues}
      presets={filterPresets}
      activePreset={activePreset}
      onChange={setFilterValue}
      onApplyPreset={applyPreset}
      onReset={resetFilters}
      stacked={isMobile === true}
    />
  );

  // Группировка и сортировка: на компьютере в тулбаре, на телефоне те же
  // элементы внутри нижней шторки фильтров.
  const groupingSelect = (
    <SelectField
      size="sm"
      variant="boxed"
      aria-label={t('Группировка')}
      value={groupBy}
      onChange={(event) => {
        const value = event.currentTarget.value;
        if (isGroupBy(value)) setGroupBy(value);
      }}
      /* По проекту — только там, где в списке несколько проектов. */
      options={GROUP_BY_OPTIONS.filter((option) => showProject || option.value !== 'project')}
      className={`${toolbarSelect} w-40 [&_button]:h-full`}
    />
  );
  const sortSelect = (
    <SelectField
      size="sm"
      variant="boxed"
      aria-label={t('Сортировка')}
      value={`${sorts[0]?.key || 'updated'}:${sorts[0]?.direction || 'desc'}`}
      onChange={(event) => {
        const [key, direction] = event.currentTarget.value.split(':');
        setSorts([{ key: key as SortKey, direction: direction as Sort['direction'] }]);
      }}
      options={(Object.keys(COLUMN_LABELS) as ColumnKey[]).flatMap((column) => [
        { value: `${column}:desc`, label: `${COLUMN_LABELS[column]} ↓` },
        { value: `${column}:asc`, label: `${COLUMN_LABELS[column]} ↑` },
      ])}
      className={`${toolbarSelect} w-48 md:hidden [&_button]:h-full`}
    />
  );
  const columnsEditor = (
    <div className="w-full">
      <p className="px-1 py-1 text-xs font-bold uppercase tracking-widest text-ink-faint">
        {t('Перетащите, чтобы изменить порядок')}
      </p>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={({ active, over }) => {
          if (over && active.id !== over.id) reorderColumns(String(active.id), String(over.id));
        }}
      >
        <SortableContext items={orderedVisibleColumns} strategy={verticalListSortingStrategy}>
          {orderedVisibleColumns.map((column) => (
            <SortableVisibleColumn key={column} column={column} onToggle={toggleColumn} />
          ))}
        </SortableContext>
      </DndContext>
      {hiddenColumns.length > 0 && <Separator className="my-1" />}
      {hiddenColumns.map((column) => (
        <label
          key={column}
          className="flex min-h-8 cursor-pointer items-center gap-2 rounded-ui px-1 text-sm text-ink-soft hover:text-ink"
        >
          <Checkbox
            checked={false}
            onChange={(event) => toggleColumn(column, event.currentTarget.checked)}
            ariaLabel={COLUMN_LABELS[column]}
          />
          <span className="min-w-0 flex-1 truncate">{COLUMN_LABELS[column]}</span>
        </label>
      ))}
    </div>
  );

  return (
    <>
      {/* Панель и содержимое тянутся во всю ширину, как у доски: раньше
          карточка отступала на 24px и рамка панели не доходила до края. */}
      <Card
        padding="none"
        className="w-full min-w-0 gap-2 rounded-none border-0 bg-transparent py-0 shadow-none"
      >
        {/* Те же отступы, что у панели доски, иначе при переключении вида
              навбар перескакивает на другую высоту. */}
        {/* z-30: выше sticky-шапки таблицы (z-10/z-20), иначе выпадашки из
            тулбара — фильтры, «Поля» — рисовались под её строками. */}
        <BoardHeader
          loading={isServerPagePending}
          leading={
            <>
              {/* На телефоне в шапке только поиск и «Фильтры»: вкладки вида,
                  заголовок и чипы видов уходят в шторку или уже есть в
                  шапке страницы. */}
              <div className="max-sm:hidden sm:contents">{toolbarLeading}</div>
              {title !== null && (
                <h2 className="shrink-0 text-base font-bold tracking-tight text-ink max-sm:hidden">
                  {title ?? t('Задачи проекта')}
                </h2>
              )}
              {viewScope &&
                views.slice(0, 3).map((view) => (
                  <Button
                    key={view.id}
                    variant={activeViewId === view.id ? 'primary' : 'secondary'}
                    size="sm"
                    className={`${toolbarControl} max-w-36 truncate max-sm:hidden`}
                    title={view.name}
                    aria-pressed={activeViewId === view.id}
                    onClick={() => applyView(view.id)}
                  >
                    {view.name}
                  </Button>
                ))}
              {viewScope && (
                <Menu
                  label={t('Вид')}
                  align="start"
                  items={[
                    { label: t('По умолчанию'), onSelect: () => applyView('default') },
                    ...views.map((view) => ({
                      label: view.name,
                      onSelect: () => applyView(view.id),
                    })),
                    { label: '', separator: true },
                    { label: t('Сохранить текущий вид'), onSelect: () => setSaveViewOpen(true) },
                    ...(activeViewId
                      ? [
                          {
                            label: t('Удалить текущий вид'),
                            danger: true,
                            onSelect: () => void deleteView(activeViewId),
                          },
                        ]
                      : []),
                  ]}
                  trigger={
                    <Button
                      variant="secondary"
                      size="sm"
                      className={`${toolbarControl} max-sm:hidden aria-expanded:bg-surface aria-expanded:text-ink`}
                      icon={<Bookmark size={14} strokeWidth={1.7} />}
                      onClick={() => setViewsRequested(true)}
                    >
                      {/* Раньше тут было голое «По умолчанию» — не догадаться, что это
                        меню сохранённых видов. На телефоне только закладка:
                        подпись съедала ряд рядом с поиском. */}
                      <span className="max-sm:hidden">
                        {t('Вид:')}{' '}
                        {views.find((view) => view.id === activeViewId)?.name || t('по умолчанию')}
                      </span>
                    </Button>
                  }
                />
              )}
            </>
          }
          search={
            <TextField
              type="search"
              variant="boxed"
              size="sm"
              value={draftQuery}
              onChange={(event) => setDraftQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') setQuery(draftQuery);
              }}
              placeholder={t('Поиск задач…')}
              aria-label={t('Поиск задач')}
              className="w-full [&_input]:h-11 sm:[&_input]:h-9"
            />
          }
          filters={
            <>
              {/* Группировка и сортировка на телефоне живут в нижней шторке
                  фильтров: здесь они только от sm и выше. */}
              <div className="max-sm:hidden sm:contents">
                {groupingSelect}
                {/* Сортировка живёт в заголовках таблицы, а на телефоне её нет */}
                {sortSelect}
              </div>
              {/* Закрытые задачи в ежедневном списке мешают: переключатель всегда на
                  виду, а не последним пунктом в меню «+ Фильтр». */}
              <Button
                variant={hideDone ? 'primary' : 'secondary'}
                size="sm"
                // На телефоне «Скрыть закрытые» живёт в шторке фильтров тем же
                // полем: отдельный переключатель рядом с поиском лишний.
                className={`${toolbarControl} max-sm:hidden`}
                aria-pressed={hideDone}
                onClick={() => setFilterValue('hideDone', hideDone ? 'off' : 'on')}
                icon={<CheckCheck size={14} strokeWidth={1.7} />}
              >
                {/* Одним текстом: два соседних flex-элемента получали gap, и между
                    словами был двойной пробел. */}
                <span className="sm:hidden">{t('Активные')}</span>
                <span className="hidden sm:inline">{t('Только активные')}</span>
              </Button>
              <Button
                variant="secondary"
                size="sm"
                className={toolbarControl}
                aria-pressed={showFilters || activeFilterCount > 0}
                onClick={() => setShowFilters(!showFilters)}
              >
                <Filter size={16} strokeWidth={1.7} className="shrink-0" aria-hidden="true" />
                <span className="max-sm:sr-only">{t('Фильтры')}</span>
                {activeFilterCount > 0 && (
                  <Badge tone="neutral" className="max-sm:sr-only ml-0 sm:ml-2">
                    {activeFilterCount}
                  </Badge>
                )}
              </Button>
              <Button
                variant={selectionMode ? 'primary' : 'secondary'}
                size="sm"
                className="sm:hidden"
                aria-pressed={selectionMode}
                onClick={toggleSelectionMode}
              >
                <ListChecks size={16} strokeWidth={1.7} className="shrink-0" aria-hidden="true" />
                <span className="sr-only">{selectionMode ? t('Готово') : t('Выбрать')}</span>
              </Button>
            </>
          }
          actions={
            <>
              <div className="max-sm:hidden sm:contents">
                {loadPage && (
                  <RefreshButton
                    onRefresh={refreshPage}
                    busy={isServerPagePending}
                    className={toolbarControl}
                  />
                )}
                <Button
                  variant="secondary"
                  size="sm"
                  className={toolbarControl}
                  disabled={blockPageActions}
                  onClick={() => void exportCsv()}
                  title={t('Выгрузить в CSV все задачи по текущим фильтрам')}
                  icon={<Download size={14} strokeWidth={1.7} />}
                >
                  <span className="hidden sm:inline">CSV</span>
                </Button>
                <Popover
                  placement="bottom"
                  trigger={
                    <Button variant="secondary" size="sm" className={toolbarControl}>
                      {t('Поля')}
                    </Button>
                  }
                >
                  {columnsEditor}
                </Popover>
              </div>
              {toolbarAction}
            </>
          }
          panel={
            showFilters ? (
              <div className={`hidden md:flex ${toolbarPanel}`}>{filterControls}</div>
            ) : undefined
          }
        >
          {selectedIds.size > 0 && !blockPageActions && (
            <div className="flex flex-wrap items-center gap-2 rounded-ui border border-line bg-surface p-2 text-sm">
              <span className="font-medium text-ink">
                {t('Выбрано:')} {selectedIds.size}
              </span>
              <Button
                variant="secondary"
                size="sm"
                className={toolbarControl}
                disabled={blockPageActions}
                onClick={() => void exportCsv()}
                icon={<Download size={14} strokeWidth={1.7} />}
              >
                {t('Выгрузить CSV')}
              </Button>
              <SelectField
                size="sm"
                variant="boxed"
                aria-label={t('Назначить исполнителя')}
                value=""
                placeholder={t('Назначить…')}
                onChange={(event) => {
                  if (event.currentTarget.value) applyBulk('assigneeId', event.currentTarget.value);
                }}
                options={users.map((user) => ({ value: user.id, label: user.name }))}
                className={`${toolbarSelect} w-44 [&_button]:h-full`}
              />
              <SelectField
                size="sm"
                variant="boxed"
                aria-label={t('Сменить статус')}
                value=""
                placeholder={t('Сменить статус…')}
                onChange={(event) => {
                  if (event.currentTarget.value) applyBulk('status', event.currentTarget.value);
                }}
                options={[
                  { value: 'new', label: t('Новая') },
                  { value: 'in_progress', label: t('В работе') },
                  { value: 'done', label: t('Готово') },
                ]}
                className={`${toolbarSelect} w-40 [&_button]:h-full`}
              />
              <Button variant="quiet" size="sm" onClick={() => setSelectedIds(new Set())}>
                {t('Снять выбор')}
              </Button>
            </div>
          )}
        </BoardHeader>
        <div className="min-h-72 p-0" aria-busy={isServerPagePending}>
          {/* Смена фильтров и подгрузка меняют список без перезагрузки:
              живая область объявляет итог, иначе скринридер молчит. */}
          <p role="status" aria-live="polite" className="sr-only">
            {serverPageReady && serverPageMatches && !serverPageError
              ? t('Показано задач: {0}', String(effectiveTotal ?? tasks.length))
              : ''}
          </p>
          {showServerPageLoader && <LoadingState />}
          {showServerPageEmpty && (
            <EmptyState
              className="min-h-72"
              icon={<Circle size={24} strokeWidth={1.7} />}
              title={t('Нет задач')}
              description={
                activeFilterCount > 0 || query
                  ? t('По выбранным фильтрам ничего не найдено.')
                  : t('Здесь пока пусто — создайте первую задачу.')
              }
              actions={
                activeFilterCount > 0 || query ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={resetFilters}
                    icon={<Filter size={14} strokeWidth={1.7} />}
                  >
                    {t('Сбросить фильтры')}
                  </Button>
                ) : undefined
              }
            />
          )}
          {serverPageError && serverPageMatches && (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 border-b border-line bg-canvas px-4 py-2 text-sm text-danger-text sm:px-6"
            >
              {serverPageError}
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setServerPageRetry((value) => value + 1)}
              >
                {t('Повторить')}
              </Button>
            </div>
          )}
          {/* Раньше обе разметки жили в DOM одновременно: 50 строк таблицы плюс
              50 карточек — вдвое больше узлов и работы на каждый рендер. */}
          {isMobile === true && serverPageReady && !serverPageError && tasks.length > 0 && (
            <div ref={listTopRef} className="divide-y px-4 sm:px-6" inert={blockPageActions}>
              {groupedPageTasks
                .flatMap((group) => [
                  ...(groupBy !== 'none' && groupBy !== 'hierarchy'
                    ? [
                        <div
                          key={`group:${group.key}`}
                          className="-mx-4 bg-surface-2 px-4 py-2 text-sm sm:-mx-6 sm:px-6"
                        >
                          {groupHeader(group)}
                        </div>,
                      ]
                    : []),
                  ...(collapsedGroups.has(group.key) ? [] : group.tasks),
                ])
                .map((item) => {
                  // Заголовок группы уже готовый элемент, остальное — задачи.
                  if (isValidElement(item)) return item;
                  const task = item as BxTask;
                  const assignee =
                    task.assigneeName ||
                    users.find((user) => user.id === task.assigneeId)?.name ||
                    t('Не назначен');
                  return (
                    <article
                      key={task.id}
                      data-task-id={task.id}
                      // Уровень вложенности на телефоне — отступом: кнопки
                      // сворачивания в карточке нет, а понять глубину надо.
                      style={
                        groupBy === 'hierarchy'
                          ? {
                              paddingLeft: `calc(1rem + ${(hierarchy.depthById.get(task.id) || 0) * 14}px)`,
                            }
                          : undefined
                      }
                      className={`max-w-full min-w-0 overflow-hidden py-4 pr-4 pl-2 ${
                        selectedTaskId === task.id ? 'bg-surface-2' : ''
                      } ${contextTaskIds.has(task.id) ? 'bg-surface' : ''} ${
                        task.status === 'done' ? 'text-ink-faint' : ''
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        {selectionMode && (
                          <span
                            className="-m-2.5 shrink-0 p-2.5"
                            onClick={(event) => {
                              if (event.target === event.currentTarget) toggleSelected(task.id);
                            }}
                          >
                            <Checkbox
                              checked={selectedIds.has(task.id)}
                              onChange={() => toggleSelected(task.id)}
                              ariaLabel={t('Выбрать задачу {0}', task.title)}
                              className="mt-0.5"
                            />
                          </span>
                        )}
                        {groupBy === 'hierarchy' &&
                          (hierarchy.childCount.get(task.id) || 0) > 0 && (
                            <span className="mt-0.5 shrink-0">
                              <IconButton
                                variant="ghost"
                                size="sm"
                                className="size-6"
                                label={
                                  collapsedTaskIds.has(task.id)
                                    ? t('Развернуть подзадачи {0}', task.title)
                                    : t('Свернуть подзадачи {0}', task.title)
                                }
                                onClick={() =>
                                  setCollapsedTaskIds((ids) => {
                                    const next = new Set(ids);
                                    if (next.has(task.id)) next.delete(task.id);
                                    else next.add(task.id);
                                    return next;
                                  })
                                }
                              >
                                {collapsedTaskIds.has(task.id) ? (
                                  <ChevronRight size={16} strokeWidth={1.7} />
                                ) : (
                                  <ChevronDown size={16} strokeWidth={1.7} />
                                )}
                              </IconButton>
                            </span>
                          )}
                        <button
                          type="button"
                          onClick={() => openTask(task.id)}
                          className={`min-w-0 flex-1 text-left max-sm:min-h-11 ${task.status === 'done' ? 'line-through' : ''}`}
                          style={{
                            paddingLeft:
                              groupBy === 'hierarchy'
                                ? `${(hierarchy.depthById.get(task.id) || 0) * 16}px`
                                : undefined,
                          }}
                        >
                          <div className="flex items-start gap-2">
                            {task.status === 'done' ? (
                              <CheckCircle2
                                className="mt-0.5 size-4 shrink-0 text-success-text"
                                strokeWidth={1.7}
                              />
                            ) : (
                              <Circle className="mt-0.5 size-4 shrink-0" strokeWidth={1.7} />
                            )}
                            <p className="line-clamp-2 text-sm font-medium" title={task.title}>
                              {groupBy === 'hierarchy' &&
                                (hierarchy.depthById.get(task.id) || 0) > 0 &&
                                '↳ '}
                              {task.title}
                            </p>
                          </div>
                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            <Badge tone="neutral">
                              {STATUS_LABELS[task.status] || task.status}
                            </Badge>
                            <TaskTypePriority tags={task.tags} />
                            {/* Пока список проектов не пришёл, лучше промолчать,
                              чем показывать «Проект 95» вместо названия. */}
                            {task.sprintName && (
                              <span className="inline-flex min-w-0 items-center gap-1 text-xs text-ink-soft">
                                <CalendarSync className="size-3 shrink-0" />
                                <span className="truncate" title={task.sprintName}>
                                  {task.sprintName}
                                </span>
                              </span>
                            )}
                            {task.releaseName && (
                              <span className="inline-flex min-w-0 items-center gap-1 text-xs text-ink-soft">
                                <Rocket className="size-3 shrink-0" />
                                <span className="truncate" title={task.releaseName}>
                                  {task.releaseName}
                                </span>
                              </span>
                            )}
                            {showProject &&
                              task.projectId &&
                              task.projectId !== '0' &&
                              projectById[task.projectId]?.name && (
                                <span className="inline-flex min-w-0 items-center gap-1 text-xs text-ink-soft">
                                  <Folder className="size-3 shrink-0" />
                                  <span
                                    className="truncate"
                                    title={projectById[task.projectId]?.name}
                                  >
                                    {projectById[task.projectId]?.name}
                                  </span>
                                </span>
                              )}
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-faint">
                            <span className="inline-flex items-center gap-1">
                              <User className="size-3 shrink-0" />
                              {assignee}
                            </span>
                            {!task.dueDate && task.status !== 'done' && (
                              <span className="inline-flex items-center gap-1 font-medium text-accent-text">
                                <CalendarDays className="size-3 shrink-0" />
                                {t('без срока')}
                              </span>
                            )}
                            {task.dueDate && (
                              <span
                                className={`inline-flex items-center gap-1 ${
                                  needsDeadlineAttention(task)
                                    ? 'font-medium text-warning-text'
                                    : ''
                                }`}
                              >
                                <CalendarDays className="size-3 shrink-0" />
                                {formatBitrixDateTime(task.dueDate)}
                              </span>
                            )}
                            {task.actualTime > 0 && (
                              <span className="inline-flex items-center gap-1">
                                <Clock className="size-3 shrink-0" />
                                {t('Факт {0} ч', task.actualTime)}
                              </span>
                            )}
                          </div>
                        </button>
                        <div className="flex shrink-0 items-center [&_button]:size-11">
                          <IconButton
                            variant="ghost"
                            size="md"
                            label={
                              editingCardIds.has(task.id)
                                ? t('Скрыть поля задачи {0}', task.title)
                                : t('Изменить поля задачи {0}', task.title)
                            }
                            onClick={() =>
                              setEditingCardIds((ids) => {
                                const next = new Set(ids);
                                if (next.has(task.id)) next.delete(task.id);
                                else next.add(task.id);
                                return next;
                              })
                            }
                          >
                            <Pencil size={16} strokeWidth={1.7} />
                          </IconButton>
                          <TaskActions task={task} compact />
                        </div>
                      </div>
                      {editingCardIds.has(task.id) && (
                        <div className="mt-3 rounded-ui border border-line bg-surface-2/30 p-3">
                          <FieldControls task={task} compact readOnly={showProject} />
                        </div>
                      )}
                    </article>
                  );
                })}
            </div>
          )}
          {isMobile === false && serverPageReady && !serverPageError && tasks.length > 0 && (
            <div
              ref={tableFade.ref}
              inert={blockPageActions}
              className={`${tableScrollClass} ${tableHeightClass} ${tableFade.className}`}
            >
              <table
                className="w-full table-fixed border-collapse text-left text-sm text-ink [&_td+td]:border-l [&_td+td]:border-line [&_th+th]:border-l [&_th+th]:border-line"
                style={{ minWidth: tableMinWidth }}
              >
                <colgroup>
                  <col className="w-16" />
                  {orderedVisibleColumns.map((column) => (
                    <col key={column} style={{ width: colWidth(column) }} />
                  ))}
                  <col className="w-20" />
                </colgroup>
                <thead className="sticky top-0 z-10 bg-canvas">
                  <tr className="border-b border-line">
                    <GridHead
                      className={cn('w-16 pr-2 pl-6 py-1.5', pinTitle && 'sticky left-0 z-20')}
                    >
                      <Checkbox
                        checked={
                          pageTasks.length > 0 &&
                          pageTasks.every((task) => selectedIds.has(task.id))
                        }
                        onChange={togglePage}
                        ariaLabel={t('Выбрать задачи на странице')}
                      />
                    </GridHead>
                    {orderedVisibleColumns.map((column) =>
                      sortableHead(
                        column,
                        column === 'stage' && showProject
                          ? t('Статус')
                          : column === 'actual'
                            ? t('Факт, ч')
                            : COLUMN_LABELS[column],
                      ),
                    )}
                    <GridHead className="w-20 px-2 py-1.5">
                      <span className="sr-only">{t('Действия')}</span>
                    </GridHead>
                  </tr>
                </thead>
                <tbody>
                  {groupedPageTasks.map((group) => (
                    <Fragment key={`${groupBy}:${group.key || 'all'}`}>
                      {groupBy !== 'none' && groupBy !== 'hierarchy' && (
                        <tr className="bg-surface-2 hover:bg-surface-2">
                          <td
                            colSpan={tableColumnCount}
                            className="border-b border-line pr-2 pl-6 py-1 text-sm font-medium text-ink"
                          >
                            {/* Заголовок группы тянется на всю ширину таблицы: без sticky он уезжал
                                за край вместе с колонками. */}
                            <div className="sticky left-6 w-fit">{groupHeader(group)}</div>
                          </td>
                        </tr>
                      )}
                      {(collapsedGroups.has(group.key) ? [] : group.tasks).map((task) => (
                        <tr
                          key={task.id}
                          data-task-id={task.id}
                          // content-visibility даёт браузеру пропускать отрисовку
                          // строк за экраном: без него наведение на строку
                          // перекрашивало всю таблицу (~200мс на событие).
                          className={`group/row [content-visibility:auto] [contain-intrinsic-size:auto_44px] hover:bg-surface ${
                            selectedTaskId === task.id ? 'bg-surface-2' : ''
                          } ${contextTaskIds.has(task.id) ? 'bg-surface' : ''} ${
                            task.status === 'done' ? 'text-ink-faint' : ''
                          }`}
                        >
                          <GridCell className={cn('pl-6', pinTitle && pinBox)}>
                            <Checkbox
                              checked={selectedIds.has(task.id)}
                              onChange={() => toggleSelected(task.id)}
                              ariaLabel={t('Выбрать задачу {0}', task.title)}
                            />
                          </GridCell>
                          {orderedVisibleColumns.map((column) => {
                            if (column === 'title') {
                              return (
                                <GridCell
                                  key={column}
                                  className={pinTitle ? pinTitleCell : undefined}
                                >
                                  <EditableTitle
                                    task={task}
                                    tree={
                                      groupBy === 'hierarchy'
                                        ? {
                                            depth: hierarchy.depthById.get(task.id) || 0,
                                            hasChildren:
                                              (hierarchy.childCount.get(task.id) || 0) > 0,
                                            expanded: !collapsedTaskIds.has(task.id),
                                            onToggle: () =>
                                              setCollapsedTaskIds((ids) => {
                                                const next = new Set(ids);
                                                if (next.has(task.id)) next.delete(task.id);
                                                else next.add(task.id);
                                                return next;
                                              }),
                                          }
                                        : undefined
                                    }
                                  />
                                </GridCell>
                              );
                            }
                            if (column === 'project') {
                              return (
                                <GridCell key={column}>
                                  <ProjectField task={task} readOnly={false} />
                                </GridCell>
                              );
                            }
                            if (column === 'sprint') {
                              // Спринт только для чтения: перенос живёт на экране спринтов.
                              const name = task.sprintName || '';
                              return (
                                <GridCell
                                  key={column}
                                  title={
                                    name
                                      ? `${name} · ${sprintStatusLabel(task.sprintStatus)}`
                                      : t('Задача в бэклоге')
                                  }
                                >
                                  <span
                                    className={`block truncate px-2 text-sm ${
                                      name ? 'text-ink-soft' : 'text-ink-faint'
                                    }`}
                                  >
                                    {name || t('Бэклог')}
                                  </span>
                                </GridCell>
                              );
                            }
                            if (column === 'release') {
                              const name = task.releaseName || '';
                              return (
                                <GridCell
                                  key={column}
                                  title={
                                    name
                                      ? `${name} · ${sprintStatusLabel(task.releaseStatus)}`
                                      : t('Без релиза')
                                  }
                                >
                                  {task.releaseId ? (
                                    <Link
                                      href={`/releases?release=${task.releaseId}`}
                                      prefetch={false}
                                      className="block truncate px-2 text-sm text-ink-soft hover:text-ink hover:underline"
                                    >
                                      {name || `#${task.releaseId}`}
                                    </Link>
                                  ) : (
                                    <span className="block truncate px-2 text-sm text-ink-faint">
                                      {t('Без релиза')}
                                    </span>
                                  )}
                                </GridCell>
                              );
                            }
                            if (column === 'creator') {
                              // Постановщик только для чтения: в портале он не меняется.
                              const name =
                                task.creatorName ||
                                users.find((user) => user.id === task.creatorId)?.name ||
                                '—';
                              return (
                                <GridCell key={column} title={name}>
                                  <span className="block truncate px-2 text-sm text-ink-soft">
                                    {name}
                                  </span>
                                </GridCell>
                              );
                            }
                            if (
                              column === 'stage' ||
                              column === 'assignee' ||
                              column === 'deadline' ||
                              column === 'size' ||
                              column === 'prio' ||
                              column === 'taskType'
                            ) {
                              return (
                                <Fragment key={column}>
                                  <FieldControls
                                    task={task}
                                    readOnly={isReadOnly}
                                    column={column}
                                  />
                                </Fragment>
                              );
                            }
                            if (column === 'actual') {
                              return (
                                <GridCell key={column} className="tabular-nums text-ink-faint">
                                  {task.actualTime || 0}
                                </GridCell>
                              );
                            }
                            if (column === 'description') {
                              return (
                                <GridCell
                                  key={column}
                                  className="max-w-64 truncate text-ink-faint"
                                  title={task.description || undefined}
                                >
                                  {task.description || '—'}
                                </GridCell>
                              );
                            }
                            if (column === 'created' || column === 'updated') {
                              return (
                                <GridCell key={column} className="text-ink-faint">
                                  {formatBitrixDateTime(
                                    column === 'created' ? task.createdDate : task.updatedDate,
                                  )}
                                </GridCell>
                              );
                            }
                            if (column === 'comments') {
                              return (
                                <GridCell key={column} className="text-ink-faint">
                                  {task.commentsCount ?? task.comments.length}
                                </GridCell>
                              );
                            }
                            if (column === 'parent') {
                              return (
                                <GridCell key={column} className="text-ink-faint">
                                  {task.parentId ? `#${task.parentId}` : '—'}
                                </GridCell>
                              );
                            }
                            if (column === 'storyPoints') {
                              return (
                                <GridCell key={column} className="text-ink-faint">
                                  {task.storyPoints ?? '—'}
                                </GridCell>
                              );
                            }
                            return (
                              <GridCell key={column}>
                                <TaskTags task={task} />
                              </GridCell>
                            );
                          })}
                          <GridCell>
                            <TaskActions task={task} />
                          </GridCell>
                        </tr>
                      ))}
                      {groupBy === 'stage' && !showProject && group.key !== '0' && (
                        <tr>
                          <td
                            colSpan={tableColumnCount}
                            className="border-b border-line pr-2 pl-6 py-1.5"
                          >
                            <div className="sticky left-6 w-fit">
                              {addingStageId === group.key ? (
                                <TextField
                                  autoFocus
                                  value={newTaskTitle}
                                  onChange={(event) => setNewTaskTitle(event.target.value)}
                                  onBlur={() => {
                                    setAddingStageId(null);
                                    setNewTaskTitle('');
                                  }}
                                  onKeyDown={(event) => {
                                    if (event.key === 'Enter' && newTaskTitle.trim()) {
                                      // Битрикс отклоняет задачу без исполнителя; диалоговое
                                      // создание подставляет currentUser сам, а эта строка нет.
                                      createTask({
                                        title: newTaskTitle.trim(),
                                        responsibleId: currentUserId,
                                        stageId: group.key,
                                        skipDiscovery: true,
                                      }).catch((error) =>
                                        gridToasts.failed(t('Задачу не создали'), error),
                                      );
                                      setNewTaskTitle('');
                                      setAddingStageId(null);
                                    }
                                    if (event.key === 'Escape') {
                                      setAddingStageId(null);
                                      setNewTaskTitle('');
                                    }
                                  }}
                                  placeholder={t('Название новой задачи')}
                                  aria-label={t('Название новой задачи')}
                                  size="sm"
                                  variant="underline"
                                  className="w-full max-w-md"
                                />
                              ) : (
                                <Button
                                  variant="quiet"
                                  size="sm"
                                  className="text-ink-faint"
                                  onClick={() => setAddingStageId(group.key)}
                                >
                                  {t('+ Добавить задачу')}
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        {(pageCount > 1 || hasMore) && !serverPageError && (
          <div
            // На десктопе прилипает к низу окна: в проекте шапка выше, и пагинация
            // уезжала под край экрана. На телефоне — обычный поток после списка:
            // прилипшая панель съедала высоту и цеплялась за нижнюю навигацию.
            // По центру и в духе Material 3: круглые цели 40px (48px на тач-экране),
            // текущая страница тональная, шеврон вместо слов.
            className="flex flex-col items-center gap-2 border-t border-line bg-canvas px-4 py-3 sm:px-6 lg:sticky lg:bottom-0 lg:z-20"
          >
            <p className="text-center text-sm text-ink-soft">
              {/* Считаем только совпадения: в иерархии к ним добавляются
                  родители-контекст, и «1–52 из 2045» вводило в заблуждение. */}
              {matchedOnPage ? pageStart + 1 : 0}–
              {loadPage ? pageStart + matchedOnPage : Math.min(pageStart + pageSize, matchedOnPage)}{' '}
              {t('из')} {effectiveTotal || tasks.length}
              {effectiveTotal ? t(', страница {0} из {1}', page, totalPageCount) : ''}
            </p>
            <div
              className="flex flex-wrap items-center justify-center gap-1"
              aria-label={t('Пагинация')}
            >
              <PageButton
                label={t('Первая')}
                className="max-sm:hidden"
                onClick={() => setPage(1)}
                disabled={blockPageActions || page === 1}
              >
                <ChevronsLeft size={18} strokeWidth={1.7} aria-hidden />
              </PageButton>
              <PageButton
                label={t('Назад')}
                onClick={() => setPage((value) => value - 1)}
                disabled={blockPageActions || page === 1}
              >
                <ChevronLeft size={18} strokeWidth={1.7} aria-hidden />
              </PageButton>
              {pageNumbers.map((number, index) =>
                number === 0 ? (
                  <span key={`gap-${index}`} aria-hidden className="w-6 text-center text-ink-faint">
                    …
                  </span>
                ) : (
                  <PageButton
                    key={number}
                    current={number === page}
                    onClick={() => goToPage(number)}
                    disabled={
                      blockPageActions ||
                      (!loadPage && number > loadedPageCount && number !== page + 1)
                    }
                  >
                    {number}
                  </PageButton>
                ),
              )}
              <PageButton
                label={t('Вперёд')}
                onClick={() => void loadNextPage()}
                disabled={blockPageActions || (page >= pageCount && !hasMore)}
              >
                <ChevronRight size={18} strokeWidth={1.7} aria-hidden />
              </PageButton>
              <PageButton
                label={t('Последняя')}
                className="max-sm:hidden"
                onClick={() => setPage(pageCount)}
                disabled={blockPageActions || hasMore || page === pageCount}
              >
                <ChevronsRight size={18} strokeWidth={1.7} aria-hidden />
              </PageButton>
            </div>
          </div>
        )}
      </Card>
      <Modal
        open={saveViewOpen}
        onClose={() => setSaveViewOpen(false)}
        title={t('Сохранить представление')}
        size="sm"
        footer={
          <Button onClick={() => void saveView()} disabled={!viewName.trim()}>
            {t('Сохранить')}
          </Button>
        }
      >
        <TextField
          value={viewName}
          onChange={(event) => setViewName(event.target.value)}
          placeholder={t('Название вида')}
          aria-label={t('Название вида')}
          autoFocus
          onKeyDown={(event) => event.key === 'Enter' && void saveView()}
          size="md"
          variant="boxed"
        />
      </Modal>
      <LazyTaskModal
        task={selectedTask}
        onClose={closeTask}
        taskIds={panelTaskIds}
        onNavigate={(id) => openTask(id, { replace: true })}
      />
      {/* Фильтры на телефоне: нижняя шторка вместо панели над списком и
          кнопки «Ещё». Внутри те же фильтры плюс группировка, сортировка,
          обновление, CSV и поля: всё управление списком в одном месте.
          Только при isMobile — иначе оверлей шторки перехватывает клики по
          инлайн-панели на десктопе. */}
      {isMobile && (
        <Drawer
          open={showFilters}
          onClose={() => setShowFilters(false)}
          side="bottom"
          title={t('Фильтры')}
          className="lg:hidden"
        >
          <div className="flex flex-col gap-4">
            {filterControls}
            {viewScope && (
              <div className="flex flex-col gap-2 border-t border-line pt-3">
                <p className="text-xs font-semibold text-ink-soft">{t('Представление')}</p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant={activeViewId ? 'secondary' : 'primary'}
                    className={toolbarControl}
                    onClick={() => applyView('default')}
                  >
                    {t('По умолчанию')}
                  </Button>
                  {views.map((view) => (
                    <Button
                      key={view.id}
                      size="sm"
                      variant={activeViewId === view.id ? 'primary' : 'secondary'}
                      className={toolbarControl}
                      onClick={() => applyView(view.id)}
                    >
                      {view.name}
                    </Button>
                  ))}
                  <Button
                    size="sm"
                    variant="secondary"
                    className={toolbarControl}
                    onClick={() => {
                      setShowFilters(false);
                      setSaveViewOpen(true);
                    }}
                  >
                    {t('Сохранить текущий вид')}
                  </Button>
                </div>
              </div>
            )}
            <div className="flex flex-col gap-2 border-t border-line pt-3 [&_button]:w-full">
              {groupingSelect}
              {sortSelect}
            </div>
            <div className="flex flex-wrap gap-2 border-t border-line pt-3">
              {loadPage && (
                <RefreshButton
                  onRefresh={refreshPage}
                  busy={isServerPagePending}
                  className={toolbarControl}
                />
              )}
              <Button
                variant="secondary"
                size="sm"
                className={toolbarControl}
                disabled={blockPageActions}
                onClick={() => void exportCsv()}
                title={t('Выгрузить в CSV все задачи по текущим фильтрам')}
                icon={<Download size={14} strokeWidth={1.7} />}
              >
                {t('CSV')}
              </Button>
            </div>
            <div className="border-t border-line pt-3">{columnsEditor}</div>
          </div>
        </Drawer>
      )}
    </>
  );
}
