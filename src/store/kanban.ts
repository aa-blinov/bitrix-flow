import { create, type StoreApi } from 'zustand';
import { useMemo } from 'react';
import { bitrixTaskTags, extractTaskTags, mergeTaskTags, tagKey } from '@/lib/task-tags';
import {
  BxTask,
  BxComment,
  BxTaskResult,
  BxChecklistItem,
  TimeEntry,
  TaskStatus,
  Bx24User,
} from '@/types/bitrix';
import type { ProjectFields } from '@/lib/bitrix24';
import * as persist from './persist';
import { trimSubtaskCache, trimTaskCache } from './task-cache';
import {
  fetchTasksByProject,
  fetchProjectList,
  fetchSubtasks,
  fetchTaskAttachments,
  attachFileToTask as bxAttachFile,
  fetchTaskComments,
  fetchTaskById,
  fetchTaskTimeLog,
  fetchProjectMembers,
  fetchChecklist,
  addChecklistItem as bxAddChecklistItem,
  updateChecklistItem as bxUpdateChecklistItem,
  setChecklistItemCompleted as bxSetChecklistItemCompleted,
  deleteChecklistItem as bxDeleteChecklistItem,
  fetchProjectStages,
  createProjectStage,
  updateProjectStage,
  createProject as bxCreateProject,
  updateProject as bxUpdateProject,
  updateTaskStatus as bxUpdateStatus,
  runTaskStatusAction as bxRunTaskStatusAction,
  updateTaskFull as bxUpdateTaskFull,
  addTaskComment as bxAddComment,
  addTaskResult as bxAddTaskResult,
  updateTaskResult as bxUpdateTaskResult,
  deleteTaskResult as bxDeleteTaskResult,
  deleteTask as bxDeleteTask,
  addTimeEntry as bxAddTime,
  updateTimeEntry as bxUpdateTime,
  deleteTimeEntry as bxDeleteTime,
  createTask as bxCreateTask,
  Bx24Task,
  Bx24Project,
  Bx24Stage,
  CreateProjectInput,
  mapBxPriority,
  secondsToHours,
  hoursToSeconds,
  getMemberId,
} from '@/lib/bitrix24';
import { mapBitrixTaskStatus } from '@/lib/task-status';
import { bitrixPlainText } from '@/lib/bitrix-markup';
import { NO_PROJECT_ID } from '@/lib/no-project';
import type { DiscoveryUpdateResult, UpdateDiscoveryInput } from '@/lib/discovery';
import type { CreateRndInput, RndUpdateResult, UpdateRndInput } from '@/lib/rnd';
import type { UpdateTaskWorkflowInput } from '@/lib/task-workflow';
import {
  discoveryStatusFromTags,
  hasDiscoveryStatusTag,
  withDiscoveryStatus,
} from '@/lib/discovery-shared';
import { releaseIdFromTags, withReleaseTag } from '@/lib/release-shared';
import {
  dodChecksFromTags,
  isBlockedTask as hasBlockedTag,
  isDeliveryTask as hasDeliveryTag,
  isDraftTask as hasDraftTag,
  isOrganizationalTask as hasOrganizationalTag,
  rndAcceptorIdFromTags,
  rndDecisionFromTags,
  rndInitiatorIdFromTags,
  rndLimitFromTags,
  rndSourceFromTags,
  rndStateFromTags,
} from '@/lib/workflow-shared';
import {
  withKindTag,
  withPrioTag,
  withSizeTag,
  withSprintTag,
  type SprintOption,
  type TaskKind,
  type TaskPrio,
  type TaskSize,
} from '@/lib/sprint-shared';
import {
  EMPTY_FILTERS,
  splitValues,
  type FilterFieldKey,
  type FilterValues,
} from '@/lib/task-filters';
import { t } from '@/lib/i18n';
import {
  canUndoTaskField,
  reapplyTaskFieldIfCurrent,
  restoreTaskField,
  taskFieldValue,
  type TaskEntityUndo,
  type TaskFieldUndo,
  type TaskProjectUndo,
  type TaskStageUndo,
} from '@/lib/task-undo';

// Битрикс принимает одного исполнителя, поэтому мультивыбор сужаем до первого:
// остальное отфильтрует /api/tasks/all, откуда доска и список и берут данные.
const singleFilterValue = (value: string) => splitValues(value, 'all')[0];

function getMemberIdHeader(): Record<string, string> {
  const id = getMemberId();
  return id ? { 'X-Member-Id': id } : {};
}

function normalizeComments(
  comments: Array<Omit<BxComment, 'taskId' | 'isSystem'>>,
  taskId: string,
  users: Bx24User[],
): BxComment[] {
  return comments.map((comment) => {
    const isSystem = !comment.authorId || comment.authorId === '0';
    return {
      ...comment,
      taskId,
      isSystem,
      authorName: isSystem
        ? t('Система')
        : comment.authorName ||
          users.find((user) => user.id === comment.authorId)?.name ||
          t('Пользователь'),
    };
  });
}

interface KanbanStore {
  // Данные
  projects: Bx24Project[];
  // Портал отдаёт сроки проекта, только если у приложения есть право socialnetwork.
  projectDatesAvailable: boolean;
  tasks: BxTask[];
  subtasks: Record<string, BxTask[]>;
  users: Bx24User[];
  /** Неактивные и внешние: только подписи к задачам, в выбор людей и списки не идут. */
  hiddenUsers: Bx24User[];
  stages: Bx24Stage[];
  selectedProjectId: string | null;
  selectedTaskId: string | null;
  currentUser: { id: string; name: string; photo?: string };

  // Ограниченный кэш задач для текущей страницы, карточек и сводки.
  allTasks: BxTask[];
  isLoadingAllTasks: boolean;
  allTasksTotal: number;
  allTasksLoaded: number;
  hasMoreAllTasks: boolean;

  // Фильтры: один набор на список и доску, чтобы переключение вида их не сбрасывало
  taskFilters: FilterValues;
  taskSearch: string;
  /** Экран, для которого набран текущий фильтр: при смене страницы сбрасываем. */
  taskFiltersScope: string;
  /** Раскрытая строка фильтров тоже общая: вид переключается без скачка. */
  filtersPanelOpen: boolean;
  /** Растёт на каждое событие синка: список задач перезапрашивает свою страницу. */
  tasksVersion: number;
  bumpTasksVersion: () => void;
  /** Наборы по экранам: возврат на экран восстанавливает его фильтры. */
  taskFiltersByScope: Record<string, FilterValues>;

  // Поиск
  searchQuery: string;
  searchResults: BxTask[];
  searchTotal: number;
  searchError: string | null;
  isSearching: boolean;
  showSearch: boolean;

  // Пагинация
  hasMoreTasks: boolean;
  isLoading: boolean;
  isLoadingMore: boolean;
  isLoadingTask: boolean;
  isRehydrated: boolean;
  error: string | null;
  // Справочник проектов грузится отдельно от задач: фоновое обновление
  // не должно гасить спиннер доски или ошибку списка задач.
  isLoadingProjects: boolean;
  projectsError: string | null;

  // Actions
  setSelectedProject: (id: string | null, options?: { deferStages?: boolean }) => void;
  setSelectedTask: (id: string | null) => void;
  setCurrentUser: (user: { id: string; name: string; photo?: string }) => void;
  loadProjects: (force?: boolean, waitForProjectId?: string) => Promise<void>;
  loadStages: (entityId: string) => Promise<void>;
  setProjectStages: (entityId: string, stages: Bx24Stage[]) => void;
  // Проект, для которого стадии уже получены: до этого доска не должна
  // строиться по системным заглушкам.
  stagesLoadedFor: string | null;
  createStage: (title: string) => Promise<boolean>;
  renameStage: (stageId: string, title: string) => Promise<void>;
  createProject: (input: CreateProjectInput) => Promise<string>;
  updateProject: (id: string, fields: ProjectFields) => Promise<void>;
  loadTasks: (groupId?: string | boolean, reset?: boolean) => Promise<void>;
  loadAllTasks: (append?: boolean) => Promise<void>;
  // Серверная страница списка становится источником правды для инлайн-правок:
  // без этого updateTaskField не находит задачу и молча теряет изменение.
  setPagedTasks: (tasks: BxTask[], total: number) => void;
  rememberTask: (task: BxTask) => void;
  loadMoreTasks: () => Promise<void>;
  loadSubtasks: (parentId: string) => Promise<void>;
  loadTaskDetails: (taskId: string) => Promise<void>;
  loadTaskById: (taskId: string) => Promise<BxTask | null>;
  setTaskFilter: (key: FilterFieldKey, value: string) => void;
  setTaskFilters: (values: FilterValues) => void;
  setTaskSearch: (value: string) => void;
  setFiltersPanelOpen: (open: boolean) => void;
  /** Ставит фильтры экрана, если он сменился; иначе оставляет набранное. */
  enterFilterScope: (scope: string, values: FilterValues) => void;
  search: (query: string) => Promise<void>;
  toggleSearch: () => void;
  updateTaskField: (
    id: string,
    field: string,
    value: any,
    currentStatus?: TaskStatus,
  ) => Promise<TaskFieldUndo | null>;
  updateDiscoveryTask: (id: string, input: UpdateDiscoveryInput) => Promise<DiscoveryUpdateResult>;
  updateRndTask: (id: string, input: UpdateRndInput) => Promise<RndUpdateResult>;
  createRndTask: (input: CreateRndInput) => Promise<string>;
  updateTaskWorkflow: (id: string, input: UpdateTaskWorkflowInput) => Promise<unknown>;
  returnTaskToDiscovery: (id: string, reason: string) => Promise<DiscoveryUpdateResult>;
  addTaskTag: (id: string, tag: string) => Promise<TaskFieldUndo | null>;
  removeTaskTag: (id: string, tag: string) => Promise<TaskFieldUndo | null>;
  setTaskPrio: (id: string, value: TaskPrio | null) => Promise<TaskFieldUndo | null>;
  setTaskSize: (id: string, value: TaskSize | null) => Promise<TaskFieldUndo | null>;
  setTaskKind: (id: string, value: TaskKind | null) => Promise<TaskFieldUndo | null>;
  setTaskRelease: (id: string, releaseId: string | null) => Promise<TaskFieldUndo | null>;
  /** Без отмены: общий редактор тегов не пишет `sprint:*`, вернуть может только этот же вызов. */
  setTaskSprint: (id: string, sprint: SprintOption | null) => Promise<void>;
  moveTask: (taskId: string, newStatus: TaskStatus) => Promise<TaskFieldUndo | null>;
  moveTaskToStage: (taskId: string, stageId: string) => Promise<TaskStageUndo | null>;
  moveTaskToProject: (taskId: string, projectId: string) => Promise<TaskProjectUndo | null>;
  undoTaskField: (taskId: string, undo: TaskFieldUndo) => Promise<void>;
  undoTaskStage: (taskId: string, undo: TaskStageUndo) => Promise<void>;
  undoTaskProject: (taskId: string, undo: TaskProjectUndo) => Promise<void>;
  addComment: (taskId: string, text: string) => Promise<{ id: string } | null>;
  deleteComment: (taskId: string, commentId: string) => Promise<void>;
  addTaskResult: (taskId: string, text: string) => Promise<TaskEntityUndo<BxTaskResult>>;
  updateTaskResult: (
    taskId: string,
    resultId: string,
    text: string,
  ) => Promise<TaskEntityUndo<BxTaskResult>>;
  deleteTaskResult: (taskId: string, resultId: string) => Promise<TaskEntityUndo<BxTaskResult>>;
  deleteTask: (taskId: string) => Promise<void>;
  addTimeEntry: (
    taskId: string,
    hours: number,
    description: string,
  ) => Promise<TaskEntityUndo<TimeEntry> | null>;
  attachFile: (taskId: string, file: File) => Promise<void>;
  updateTimeEntry: (
    taskId: string,
    entryId: string,
    hours: number,
    description: string,
  ) => Promise<TaskEntityUndo<TimeEntry>>;
  deleteTimeEntry: (taskId: string, entryId: string) => Promise<TaskEntityUndo<TimeEntry>>;
  addChecklistItem: (
    taskId: string,
    title: string,
    parentId?: string,
  ) => Promise<TaskEntityUndo<BxChecklistItem> | null>;
  updateChecklistItem: (
    taskId: string,
    itemId: string,
    title: string,
  ) => Promise<TaskEntityUndo<BxChecklistItem>>;
  setChecklistItemCompleted: (
    taskId: string,
    itemId: string,
    completed: boolean,
  ) => Promise<TaskEntityUndo<BxChecklistItem>>;
  deleteChecklistItem: (taskId: string, itemId: string) => Promise<TaskEntityUndo<BxChecklistItem>>;
  createTask: (data: {
    title: string;
    description?: string;
    responsibleId?: string;
    priority?: string;
    deadline?: string;
    estimate?: number;
    parentId?: string;
    stageId?: string;
    projectId?: string;
    tags?: string[];
    /** Быстрое добавление уже готовой задачи в доску или спринт минует Discovery. */
    skipDiscovery?: boolean;
  }) => Promise<string | null>;

  // Восстановление из localStorage (вызывать в useEffect чтобы избежать hydration mismatch)
  rehydrateFromStorage: () => void;
  setMemberId: (id: string) => void;
  // member_id держим в сторе, а не только в localStorage: компоненты читали
  // его на первом рендере и, если он появлялся позже, так и оставались с
  // пустым значением (колокольчик уведомлений не подписывался на события).
  memberId: string;

  // Computed
}

// Правка одной задачи в обоих списках: карточка держит задачу из tasks
// (доска) или из allTasks (открыта по ссылке, не на странице доски). Чек-лист и
// время раньше менялись только в tasks — в Битриксе сохранялось, а открытая
// карточка не видела изменений до перезагрузки.
function mapBoth(state: { tasks: BxTask[]; allTasks: BxTask[] }, fn: (task: BxTask) => BxTask) {
  return { tasks: state.tasks.map(fn), allTasks: state.allTasks.map(fn) };
}

type TaskCopiesState = Pick<KanbanStore, 'tasks' | 'allTasks' | 'subtasks'>;

function findTaskCopy(state: TaskCopiesState, taskId: string): BxTask | undefined {
  const direct =
    state.tasks.find((task) => task.id === taskId) ||
    state.allTasks.find((task) => task.id === taskId);
  if (direct) return direct;
  for (const list of Object.values(state.subtasks)) {
    const found = list.find((task) => task.id === taskId);
    if (found) return found;
  }
  for (const task of [...state.tasks, ...state.allTasks]) {
    const found = task.subtasks?.find((subtask) => subtask.id === taskId);
    if (found) return found;
  }
  return undefined;
}

// Подзадача живёт одновременно в отдельном кэше и внутри родителя. Правка должна
// обновлять все копии, иначе галка в карточке остаётся в старом состоянии.
function mapTaskCopies(state: TaskCopiesState, taskId: string, fn: (task: BxTask) => BxTask) {
  const mapOne = (task: BxTask) => (task.id === taskId ? fn(task) : task);
  const mapTask = (task: BxTask) => {
    const next = mapOne(task);
    if (!next.subtasks?.some((subtask) => subtask.id === taskId)) return next;
    return { ...next, subtasks: next.subtasks.map(mapOne) };
  };
  return {
    tasks: state.tasks.map(mapTask),
    allTasks: state.allTasks.map(mapTask),
    subtasks: Object.fromEntries(
      Object.entries(state.subtasks).map(([parentId, list]) => [parentId, list.map(mapOne)]),
    ),
  };
}

// Версия поля не даёт старому успеху или откату перезаписать более новую правку.
const taskMutationVersions = new Map<string, number>();
const activeTaskMutations = new Map<string, number>();
const nextTaskMutation = (key: string) => {
  const version = (taskMutationVersions.get(key) || 0) + 1;
  taskMutationVersions.set(key, version);
  activeTaskMutations.set(key, version);
  return version;
};
const isCurrentTaskMutation = (key: string, version: number) =>
  taskMutationVersions.get(key) === version;
const finishTaskMutation = (key: string, version: number) => {
  if (activeTaskMutations.get(key) === version) activeTaskMutations.delete(key);
};
const TASK_MUTATION_FIELDS: Record<string, string[]> = {
  title: ['title'],
  description: ['description'],
  status: ['status'],
  priority: ['priority'],
  estimate: ['estimate'],
  parentId: ['parentId'],
  tags: ['tags'],
  projectId: ['projectId'],
  deadline: ['dueDate'],
  assigneeId: ['assigneeId', 'assigneeName'],
  creatorId: ['creatorId', 'creatorName'],
  accompliceIds: ['accompliceIds'],
  auditorIds: ['auditorIds'],
  stage: ['stageId'],
  project: ['projectId', 'stageId'],
};
const activeTaskFieldKeys = (taskId: string) => {
  const keys = new Set<string>();
  for (const [mutation, version] of activeTaskMutations) {
    if (!mutation.startsWith(`${taskId}:`) || taskMutationVersions.get(mutation) !== version)
      continue;
    const field = mutation.slice(taskId.length + 1);
    for (const key of TASK_MUTATION_FIELDS[field] || []) keys.add(key);
  }
  return keys;
};

// Поля, от которых зависят другие экраны: доска, «Мой спринт», сортировка и поиск.
const CROSS_VIEW_TASK_FIELDS = new Set([
  'title',
  'tags',
  'assigneeId',
  'deadline',
  'estimate',
  'projectId',
  'parentId',
  'status',
]);

const FILTER_FIELD_BY_TASK_FIELD: Record<string, FilterFieldKey | undefined> = {
  assigneeId: 'assignee',
  creatorId: 'creator',
  accompliceIds: 'accomplice',
  auditorIds: 'auditor',
  deadline: 'deadline',
  status: 'status',
  parentId: 'kind',
  tags: 'tag',
  projectId: 'project',
  estimate: 'overrun',
};

// Детали задачи (комментарии, чек-лист, время, подзадачи, результаты) лежат
// не в списке, а в отдельных запросах, и convertBxTask их всегда пустыми.
// Перезагрузка списка не должна их стирать: иначе открытая карточка теряет
// комментарий сразу после отправки — событие «новый комментарий» приходит из
// Bitrix уже после отправки и перезаписывает список.
function preserveDetails(fresh: BxTask[], current: BxTask[]): BxTask[] {
  const byId = new Map<string, BxTask>();
  for (const task of current) byId.set(task.id, task);
  if (!byId.size) return fresh;
  return fresh.map((task) => {
    const previous = byId.get(task.id);
    if (!previous) return task;
    const previousAt = Date.parse(previous.updatedDate || '') || 0;
    const freshAt = Date.parse(task.updatedDate || '') || 0;
    // Оптимистичная правка новее ответа зеркала: не даём медленному GET
    // вернуть старое значение, но детали, догруженные отдельно, не теряем.
    const base = previousAt > freshAt ? { ...task, ...previous } : task;
    return {
      ...base,
      comments: task.comments?.length ? task.comments : previous.comments,
      checklist: task.checklist?.length ? task.checklist : previous.checklist,
      timeEntries: task.timeEntries?.length ? task.timeEntries : previous.timeEntries,
      subtasks: task.subtasks?.length ? task.subtasks : previous.subtasks,
      results: task.results?.length ? task.results : previous.results,
      attachments: task.attachments?.length ? task.attachments : previous.attachments,
    };
  });
}

// Незавершённые загрузки задач: повторный вызов ждёт тот же запрос, а не
// начинает новый (иначе карточка читалась из портала по несколько раз).
const taskFetches = new Map<string, Promise<BxTask | null>>();
const taskDetailFetches = new Map<string, Promise<void>>();

export function convertBxTask(bxTask: Bx24Task): BxTask {
  // REST отдаёт теги объектом id -> { id, title }, а не массивом. Сначала
  // нормализуем их один раз: releaseIdFromTags принимает только строки.
  const tags = mergeTaskTags(
    bitrixTaskTags(bxTask.tags),
    extractTaskTags(bxTask.title, bxTask.description),
  );
  const discoveryStatus = bxTask.discoveryStatus || discoveryStatusFromTags(tags) || undefined;
  return {
    id: bxTask.id,
    projectId: bxTask.groupId,
    projectName: bxTask.groupName,
    // Задачи из реплик чата приходят с обрывками BB-тегов ([USER=83]Имя…).
    title: bitrixPlainText(bxTask.title || ''),
    description: bxTask.description,
    status: mapBitrixTaskStatus(bxTask.status),
    priority: mapBxPriority(bxTask.priority),
    assigneeId: bxTask.responsibleId || bxTask.responsible?.id || '',
    assigneeName: bxTask.responsibleName || bxTask.responsible?.name || '',
    assigneeAvatar: bxTask.responsibleIcon || bxTask.responsible?.icon,
    createdDate: bxTask.createdDate,
    updatedDate: bxTask.changedDate,
    dueDate: bxTask.deadline,
    planStart: bxTask.startDatePlan,
    planEnd: bxTask.endDatePlan,
    estimate: secondsToHours(bxTask.timeEstimate),
    actualTime: secondsToHours(bxTask.timeSpentInLogs),
    comments: [],
    results: [],
    commentsCount: bxTask.commentsCount,
    storyPoints: bxTask.storyPoints,
    checklist: [],
    timeEntries: [],
    // Bitrix represents a root task as the string "0". Keep only a real
    // parent id so root tasks are not visually labelled as subtasks.
    parentId: bxTask.parentId && bxTask.parentId !== '0' ? bxTask.parentId : undefined,
    subtasks: [],
    stageId: bxTask.stageId || '0',
    chatId: bxTask.chatId,
    creatorId: bxTask.creatorId || undefined,
    creatorName: bxTask.creatorName || undefined,
    sprintId: bxTask.sprintId || undefined,
    sprintName: bxTask.sprintName || undefined,
    sprintStatus: bxTask.sprintStatus || undefined,
    releaseId: bxTask.releaseId || releaseIdFromTags(tags) || undefined,
    releaseName: bxTask.releaseName || undefined,
    releaseStatus: bxTask.releaseStatus || undefined,
    discoveryStatus,
    discoveryChecks: bxTask.discoveryChecks || undefined,
    rndState:
      bxTask.rndState ||
      rndStateFromTags(tags) ||
      (discoveryStatus === 'rnd' ? 'queue' : undefined),
    rndSource: bxTask.rndSource || rndSourceFromTags(tags) || undefined,
    rndLimit: bxTask.rndLimit ?? rndLimitFromTags(tags) ?? undefined,
    rndInitiatorId: bxTask.rndInitiatorId || rndInitiatorIdFromTags(tags) || undefined,
    rndAcceptorId: bxTask.rndAcceptorId || rndAcceptorIdFromTags(tags) || undefined,
    rndDecision: bxTask.rndDecision || rndDecisionFromTags(tags) || undefined,
    isDeliveryTask: Boolean(bxTask.isDeliveryTask || hasDeliveryTag(tags)),
    isDraftTask: Boolean(bxTask.isDraftTask || hasDraftTag(tags)),
    isBlockedTask: Boolean(bxTask.isBlockedTask || hasBlockedTag(tags)),
    isOrganizationalTask: Boolean(bxTask.isOrganizationalTask || hasOrganizationalTag(tags)),
    dodChecks: bxTask.dodChecks || dodChecksFromTags(tags),
    client: bxTask.client || undefined,
    accompliceIds: bxTask.accompliceIds,
    auditorIds: bxTask.auditorIds,
    // tags приходят и объектом Битрикса, и уже готовым массивом (из fetchTasks),
    // плюс #хэштеги из текста — нормализуем в одном месте и убираем повторы.
    tags,
    actions: bxTask.actions,
  };
}

// Правки одной задачи идут по порядку: следующий снапшот должен видеть результаты
// предыдущей, иначе второй полный TAGS вернёт первую правку на портале.
const taskMutationQueues = new Map<string, Promise<unknown>>();
function enqueueTaskMutation<T>(taskId: string, mutation: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks)
    return navigator.locks
      .request(`bitrixflow:task:${taskId}`, async () => await mutation())
      .then((value) => value as T);
  const previous = taskMutationQueues.get(taskId);
  const next = previous ? previous.catch(() => {}).then(mutation) : mutation();
  taskMutationQueues.set(taskId, next);
  void next
    .finally(() => {
      if (taskMutationQueues.get(taskId) === next) taskMutationQueues.delete(taskId);
    })
    .catch(() => {});
  return next;
}

type UpdateTaskField = KanbanStore['updateTaskField'];
async function updateTaskField(
  set: StoreApi<KanbanStore>['setState'],
  get: () => KanbanStore,
  ...args: Parameters<UpdateTaskField>
) {
  const [id, field, value, currentStatus] = args;
  if (field === 'tags') await get().loadTaskById(id);
  const state = get();
  const previous = findTaskCopy(state, id);
  if (!previous) return null;
  const beforeValue = taskFieldValue(previous, field);

  // Optimistic update
  const update: Partial<BxTask> = {};
  if (field === 'assigneeId') {
    const user = state.users.find((item) => item.id === value);
    update.assigneeId = value;
    update.assigneeName = user?.name || t('Не назначен');
  } else if (field === 'creatorId') {
    update.creatorId = value;
    update.creatorName = state.users.find((item) => item.id === value)?.name;
  } else if (field === 'priority') update.priority = value;
  else if (field === 'deadline') update.dueDate = value;
  else if (field === 'estimate') update.estimate = value;
  else if (field === 'title') update.title = value;
  else if (field === 'description') update.description = value;
  else if (field === 'status') update.status = value;
  else if (field === 'parentId') update.parentId = value;
  else if (field === 'accompliceIds') update.accompliceIds = value;
  else if (field === 'auditorIds') update.auditorIds = value;
  else if (field === 'tags') {
    // В задаче теги общим списком: штатные + #хэштеги из текста.
    update.tags = mergeTaskTags(value, extractTaskTags(previous.title, previous.description));
  } else if (field === 'projectId') {
    update.projectId = value;
  }

  const mutationKey = `${id}:${field}`;
  const mutationVersion = nextTaskMutation(mutationKey);
  const afterValue = taskFieldValue({ ...previous, ...update } as BxTask, field);
  const updatedAt = new Date().toISOString();
  set((state) =>
    mapTaskCopies(state, id, (task) => ({ ...task, ...update, updatedDate: updatedAt })),
  );

  // Sync
  const bxFields: Record<string, any> = {};
  if (field === 'assigneeId') bxFields.responsibleId = value;
  else if (field === 'creatorId') bxFields.createdBy = value;
  else if (field === 'priority') bxFields.priority = value;
  else if (field === 'deadline') bxFields.deadline = value || null;
  else if (field === 'estimate') bxFields.estimate = value;
  else if (field === 'title') bxFields.title = value;
  else if (field === 'description') bxFields.description = value;
  else if (field === 'parentId') bxFields.parentId = value || 0;
  else if (field === 'accompliceIds') bxFields.accompliceIds = value;
  else if (field === 'auditorIds') bxFields.auditorIds = value;
  else if (field === 'tags') bxFields.tags = value;
  else if (field === 'projectId') bxFields.groupId = value;

  try {
    if (['assigneeId', 'accompliceIds', 'auditorIds'].includes(field)) {
      let projectId = previous.projectId;
      let members: Awaited<ReturnType<typeof fetchProjectMembers>>;
      for (;;) {
        members = await fetchProjectMembers(projectId);
        const current = await get().loadTaskById(id);
        // Пока проверялись участники, задачу могли перенести в другой проект.
        if (!current || current.projectId === projectId) break;
        projectId = current.projectId;
      }
      const memberIds = new Set(
        (Array.isArray(members) ? members : []).map((member: any) => String(member.USER_ID)),
      );
      const requested = field === 'assigneeId' ? (value ? [value] : []) : value;
      if (requested.some((id: string) => !memberIds.has(String(id))))
        throw new Error(t('Можно назначать только участников проекта'));
    }
    if (Object.keys(bxFields).length > 0) await bxUpdateTaskFull(id, bxFields);
    // Bitrix keeps its status transitions behind dedicated methods. Do not emulate
    // them by writing STATUS/SUB_STATUS directly: that bypasses its permissions and history.
    if (field === 'status') {
      const fromStatus = currentStatus ?? previous.status;
      if (value === 'in_progress') await bxRunTaskStatusAction(id, 'start');
      else if (value === 'deferred') await bxRunTaskStatusAction(id, 'defer');
      else if (value === 'done')
        // Задачу «Ждёт контроля» постановщик принимает, а не завершает.
        await bxRunTaskStatusAction(id, fromStatus === 'testing' ? 'approve' : 'complete');
      else if (value === 'new')
        // Из «Готово» и «Отложена» в «Новую» Битрикс возвращает через renew,
        // pause — только из «В работе».
        await bxRunTaskStatusAction(
          id,
          fromStatus === 'testing'
            ? 'disapprove'
            : fromStatus === 'done' || fromStatus === 'deferred'
              ? 'renew'
              : 'pause',
        );
      else if (value === 'testing') await bxUpdateStatus(id, '2', '-4');
    }
    // Пока шло сохранение, список мог перезапросить страницу по событию синка
    // и положить в стор задачу из зеркала ещё со старым значением.
    if (isCurrentTaskMutation(mutationKey, mutationVersion))
      set((state) =>
        mapTaskCopies(state, id, (task) =>
          reapplyTaskFieldIfCurrent(task, field, afterValue, update),
        ),
      );
    // Серверные списки отфильтрованы на бэкенде: после правки задача может
    // выпасть из выборки. Перечитываем только когда меняется поле активного
    // фильтра, иначе каждая правка тегов или описания дала бы лишний запрос.
    const filters = get().taskFilters;
    const filterKey = FILTER_FIELD_BY_TASK_FIELD[field];
    if (
      CROSS_VIEW_TASK_FIELDS.has(field) ||
      (filterKey && filters[filterKey] !== EMPTY_FILTERS[filterKey]) ||
      (field === 'status' && filters.hideDone === 'on') ||
      filters.changed !== 'all'
    )
      get().bumpTasksVersion();
  } catch (error) {
    console.error('Task field update failed:', error);
    if (isCurrentTaskMutation(mutationKey, mutationVersion))
      set((state) =>
        mapTaskCopies(state, id, (task) => restoreTaskField(task, field, afterValue, previous)),
      );
    throw error;
  } finally {
    finishTaskMutation(mutationKey, mutationVersion);
  }
  return { taskId: id, field, before: beforeValue, after: afterValue };
}

async function updateDiscoveryTask(
  _set: StoreApi<KanbanStore>['setState'],
  get: () => KanbanStore,
  id: string,
  input: UpdateDiscoveryInput,
): Promise<DiscoveryUpdateResult> {
  const response = await fetch('/api/discovery', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ taskId: id, ...input }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(data?.message || data?.error || t('Не удалось сохранить Discovery'));
  const cached =
    get().tasks.find((task) => task.id === id) || get().allTasks.find((task) => task.id === id);
  if (cached && Array.isArray(data?.tags))
    get().rememberTask({
      ...cached,
      ...data,
      tags: mergeTaskTags(data.tags, extractTaskTags(cached.title, cached.description)),
      updatedDate: new Date().toISOString(),
    });
  await get()
    .loadTaskById(id)
    .catch(() => null);
  get().bumpTasksVersion();
  return data as DiscoveryUpdateResult;
}

async function updateRndTask(
  _set: StoreApi<KanbanStore>['setState'],
  get: () => KanbanStore,
  id: string,
  input: UpdateRndInput,
): Promise<RndUpdateResult> {
  const response = await fetch('/api/rnd', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ taskId: id, ...input }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.message || data?.error || t('Не удалось сохранить R&D'));
  const cached =
    get().tasks.find((task) => task.id === id) || get().allTasks.find((task) => task.id === id);
  if (cached)
    get().rememberTask({
      ...cached,
      ...data,
      tags: mergeTaskTags(data.tags || [], extractTaskTags(cached.title, data.description)),
      description: data.description,
      updatedDate: new Date().toISOString(),
    });
  await get()
    .loadTaskById(id)
    .catch(() => null);
  get().bumpTasksVersion();
  return data as RndUpdateResult;
}

async function createRndTask(get: () => KanbanStore, input: CreateRndInput) {
  const response = await fetch('/api/rnd', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'create', ...input }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.message || data?.error || t('Задачу не создали'));
  get().bumpTasksVersion();
  return String(data.taskId);
}

async function updateTaskWorkflow(
  _set: StoreApi<KanbanStore>['setState'],
  get: () => KanbanStore,
  id: string,
  input: UpdateTaskWorkflowInput,
) {
  const response = await fetch('/api/task-workflow', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ taskId: id, ...input }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(data?.message || data?.error || t('Не удалось сохранить workflow'));
  const cached =
    get().tasks.find((task) => task.id === id) || get().allTasks.find((task) => task.id === id);
  if (cached)
    get().rememberTask({
      ...cached,
      ...data,
      tags: mergeTaskTags(data.tags || [], extractTaskTags(cached.title, cached.description)),
      updatedDate: new Date().toISOString(),
    });
  await get()
    .loadTaskById(id)
    .catch(() => null);
  get().bumpTasksVersion();
  return data;
}

async function returnTaskToDiscovery(
  _set: StoreApi<KanbanStore>['setState'],
  get: () => KanbanStore,
  id: string,
  reason: string,
): Promise<DiscoveryUpdateResult> {
  const response = await fetch('/api/discovery', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ taskId: id, action: 'return', reason }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(data?.message || data?.error || t('Не удалось вернуть задачу в Discovery'));
  const cached =
    get().tasks.find((task) => task.id === id) || get().allTasks.find((task) => task.id === id);
  if (cached)
    get().rememberTask({
      ...cached,
      ...data,
      tags: mergeTaskTags(data.tags || [], extractTaskTags(cached.title, cached.description)),
      updatedDate: new Date().toISOString(),
    });
  await get()
    .loadTaskById(id)
    .catch(() => null);
  get().bumpTasksVersion();
  return data as DiscoveryUpdateResult;
}

async function changeTaskTag(
  set: StoreApi<KanbanStore>['setState'],
  get: () => KanbanStore,
  id: string,
  tag: string,
  add: boolean,
) {
  await get().loadTaskById(id);
  const current =
    get().tasks.find((task) => task.id === id) || get().allTasks.find((task) => task.id === id);
  if (!current) return null;
  const exists = current.tags?.some((item) => tagKey(item) === tagKey(tag));
  if (add ? exists : !exists) return null;
  const tags = add
    ? mergeTaskTags(
        [...(current.tags || []), tag],
        extractTaskTags(current.title, current.description),
      )
    : (current.tags || []).filter((item) => tagKey(item) !== tagKey(tag));
  return updateTaskField(set, get, id, 'tags', tags);
}

async function changeTaskMetaTag(
  set: StoreApi<KanbanStore>['setState'],
  get: () => KanbanStore,
  id: string,
  field: 'prio' | 'size' | 'kind',
  value: TaskPrio | TaskSize | TaskKind | null,
) {
  await get().loadTaskById(id);
  const current =
    get().tasks.find((task) => task.id === id) || get().allTasks.find((task) => task.id === id);
  if (!current) return null;
  const tags = current.tags || [];
  const next =
    field === 'prio'
      ? withPrioTag(tags, value as TaskPrio | null)
      : field === 'size'
        ? withSizeTag(tags, value as TaskSize | null)
        : withKindTag(tags, value as TaskKind | null);
  return updateTaskField(set, get, id, 'tags', next);
}

async function changeTaskRelease(
  _set: StoreApi<KanbanStore>['setState'],
  get: () => KanbanStore,
  id: string,
  releaseId: string | null,
) {
  const current =
    get().tasks.find((task) => task.id === id) || get().allTasks.find((task) => task.id === id);
  if (!current) return null;
  const before = current.tags || [];
  const after = withReleaseTag(before, releaseId);
  const response = await fetch('/api/releases', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'moveTask', taskId: id, to: releaseId || '' }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(data?.message || data?.error || t('Не удалось изменить релиз задачи'));
  get().rememberTask({
    ...current,
    tags: after,
    releaseId: data?.releaseId || '',
    releaseName: data?.releaseName || '',
    releaseStatus: data?.releaseStatus || '',
    updatedDate: new Date().toISOString(),
  });
  await get()
    .loadTaskById(id)
    .catch(() => null);
  get().bumpTasksVersion();
  return { taskId: id, field: 'tags', before, after };
}

// В задаче статус спринта хранится сырым статусом портала, как его отдаёт $lookup списка.
const SPRINT_RAW_STATUS: Record<SprintOption['status'], string> = {
  planned: '2',
  active: '3',
  completed: '5',
};

async function changeTaskSprint(get: () => KanbanStore, id: string, sprint: SprintOption | null) {
  const current =
    get().tasks.find((task) => task.id === id) || get().allTasks.find((task) => task.id === id);
  if (!current) return;
  const response = await fetch('/api/sprints', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'moveTask', taskId: id, to: sprint?.id || 'backlog' }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(data?.message || data?.error || t('Не удалось изменить спринт задачи'));
  get().rememberTask({
    ...current,
    tags: withSprintTag(current.tags || [], sprint?.id || null),
    sprintId: sprint?.id,
    sprintName: sprint?.name,
    sprintStatus: sprint ? SPRINT_RAW_STATUS[sprint.status] : undefined,
    updatedDate: new Date().toISOString(),
  });
  await get()
    .loadTaskById(id)
    .catch(() => null);
  get().bumpTasksVersion();
}

type MoveTaskToProject = KanbanStore['moveTaskToProject'];
async function moveTaskToProject(
  set: StoreApi<KanbanStore>['setState'],
  get: () => KanbanStore,
  ...args: Parameters<MoveTaskToProject>
) {
  const [taskId, projectId] = args;
  const { tasks, allTasks, selectedProjectId } = get();
  const previous =
    tasks.find((task) => task.id === taskId) || allTasks.find((task) => task.id === taskId);
  if (!previous || previous.projectId === projectId) return null;
  const previousIndex = tasks.findIndex((task) => task.id === taskId);
  // Вне проекта фаз нет: задача просто остаётся без группы (GROUP_ID = 0),
  // поэтому список стадий проекта тут не нужен.
  const withoutProject = projectId === 'none' || projectId === NO_PROJECT_ID;
  const groupId = withoutProject ? NO_PROJECT_ID : projectId;
  const stageId = withoutProject
    ? '0'
    : await fetchProjectStages(projectId)
        .then((stages) => stages.find((stage) => stage.systemType === 'NEW')?.id || stages[0]?.id)
        .catch(() => undefined);
  if (!stageId) throw new Error(t('В проекте нет этапов для переноса задачи'));

  const mutationKey = `${taskId}:project`;
  const mutationVersion = nextTaskMutation(mutationKey);
  set((state) => {
    // Держим задачу в allTasks и тогда, когда её там не было (открыли из
    // списка «Без проекта»): по нему открытая карточка находит задачу после
    // того, как она ушла из списка текущего проекта, и не закрывается.
    const allTasks = state.allTasks.some((task) => task.id === taskId)
      ? state.allTasks.map((task) =>
          task.id === taskId ? { ...task, projectId: groupId, stageId } : task,
        )
      : [{ ...previous, projectId: groupId, stageId }, ...state.allTasks];
    return {
      tasks:
        selectedProjectId === previous.projectId
          ? state.tasks.filter((task) => task.id !== taskId)
          : state.tasks.map((task) =>
              task.id === taskId ? { ...task, projectId: groupId, stageId } : task,
            ),
      allTasks: trimTaskCache(allTasks, taskId, state.tasks),
    };
  });
  try {
    // Группа и стадия одним запросом: портал отвечал успехом, но группу не менял (стадия
    // проверяется по прежней группе), и после обновления проект снова был пустым. Сначала
    // группа, потом стадия, а результат сверяем с порталом, чтобы отказ не был тихим.
    const updated = await bxUpdateTaskFull(taskId, { groupId });
    const savedGroup = updated?.task?.groupId ?? updated?.task?.GROUP_ID;
    if (savedGroup !== undefined && String(savedGroup || '0') !== String(groupId))
      throw new Error(t('Портал не принял перенос в другой проект'));
    // Стадию новой группы портал и сам ставит первой: сбой здесь перенос не отменяет.
    if (!withoutProject) await bxUpdateTaskFull(taskId, { stageId }).catch(() => undefined);
    get().bumpTasksVersion();
    return {
      taskId,
      before: { projectId: previous.projectId, stageId: previous.stageId },
      after: { projectId: groupId, stageId },
    };
  } catch (error) {
    if (isCurrentTaskMutation(mutationKey, mutationVersion))
      set((state) => {
        const restore = (task: BxTask) =>
          task.id === taskId && task.projectId === groupId && task.stageId === stageId
            ? { ...task, projectId: previous.projectId, stageId: previous.stageId }
            : task;
        const allTasks = state.allTasks.map(restore);
        if (selectedProjectId !== previous.projectId)
          return { tasks: state.tasks.map(restore), allTasks };
        const restored = allTasks.find((task) => task.id === taskId);
        if (!restored) return { tasks: state.tasks, allTasks };
        const tasks = state.tasks.filter((task) => task.id !== taskId);
        tasks.splice(Math.max(previousIndex, 0), 0, restored);
        return { tasks, allTasks };
      });
    throw error;
  } finally {
    finishTaskMutation(mutationKey, mutationVersion);
  }
}

// Один общий запрос проектов на все одновременные вызовы loadProjects.
let inFlightProjects: Promise<void> | null = null;
let projectsRequestId = 0;
// Проект появляется в store сразу после создания, даже если портал ещё отдаёт старый список.
const pendingProjects = new Map<string, { project: Bx24Project; createdAt: number }>();

export function forgetPendingProject(projectId: string) {
  pendingProjects.delete(projectId);
  try {
    persist.saveToStorage({ pendingProjects: Object.fromEntries(pendingProjects) });
  } catch {}
}
// Быстрый переход A → B → A не должен позволить старому ответу A перезаписать стадии нового A.
let stagesRequestId = 0;

// Кэш поднимается в DashboardLayout после гидратации. Не читаем localStorage
// при инициализации стора: сервер и первый клиентский рендер должны совпадать.
export const useKanbanStore = create<KanbanStore>((set, get) => ({
  projects: [],
  projectDatesAvailable: false,
  tasks: [],
  subtasks: {},
  users: [],
  hiddenUsers: [],
  stages: [],
  selectedProjectId: null,
  selectedTaskId: null,
  currentUser: { id: '', name: t('Не определён') },
  stagesLoadedFor: null,
  memberId: '',
  allTasks: [],
  isLoadingAllTasks: false,
  allTasksTotal: 0,
  allTasksLoaded: 0,
  hasMoreAllTasks: false,
  taskFilters: EMPTY_FILTERS,
  taskSearch: '',
  taskFiltersScope: '',
  filtersPanelOpen: false,
  tasksVersion: 0,
  bumpTasksVersion: () => set((state) => ({ tasksVersion: state.tasksVersion + 1 })),
  taskFiltersByScope: {},
  searchQuery: '',
  searchResults: [],
  searchTotal: 0,
  searchError: null,
  isSearching: false,
  showSearch: false,
  hasMoreTasks: false,
  isLoading: false,
  isLoadingMore: false,
  isLoadingTask: false,
  isRehydrated: false,
  error: null,
  isLoadingProjects: false,
  projectsError: null,

  setSelectedProject: (id, options) => {
    const cachedStages = id ? get().stages.filter((stage) => stage.entityId === id) : [];
    set({
      stagesLoadedFor: cachedStages.length ? id : null,
      selectedProjectId: id,
      tasks: [],
      hasMoreTasks: false,
      stages: cachedStages,
      isLoading: Boolean(id),
    });
    if (id) {
      // Задачи проекта грузят сами доска и список (постранично, из зеркала).
      // Холодная доска получает стадии своим bootstrap-запросом, прогретый
      // кэш и остальные виды обновляем обычным запросом.
      if (!options?.deferStages || cachedStages.length) void get().loadStages(id);
      set({ isLoading: false });
    }
  },

  setSelectedTask: (id) => {
    set({ selectedTaskId: id });
    if (id) get().loadTaskDetails(id);
  },

  setCurrentUser: (currentUser) => set({ currentUser }),

  loadProjects: async (force = false, waitForProjectId) => {
    const { projects } = get();

    // Обычные параллельные вызовы ждут один запрос. Force-обновление после мутации
    // не присоединяется к старому: иначе оно могло бы вернуть удалённый проект.
    if (inFlightProjects && !force) return inFlightProjects;
    if (!force && projects.length > 0) return;

    const requestId = ++projectsRequestId;
    set({ isLoadingProjects: true, projectsError: null });
    const request = (async () => {
      try {
        const memberId =
          typeof window !== 'undefined' ? localStorage.getItem('bitrix_member_id') || '' : '';

        // Один batch запрос вместо двух параллельных
        const params = new URLSearchParams();
        if (force) params.set('force', '1');
        if (waitForProjectId) params.set('projectId', waitForProjectId);
        const res = await fetch(`/api/dashboard${params.size ? `?${params.toString()}` : ''}`, {
          headers: { 'X-Member-Id': memberId },
        });

        if (!res.ok) {
          const err = await res.json();
          throw new Error(err.error || 'Failed to load');
        }

        const {
          projects: projectsResult,
          projectDates,
          users: usersResult,
          hiddenUsers,
          currentUser,
        } = await res.json();
        if (requestId !== projectsRequestId) return;

        const mergedProjects = [...(projectsResult || [])];
        for (const [id, pending] of pendingProjects) {
          const index = mergedProjects.findIndex((item) => item.id === id);
          if (index >= 0) {
            mergedProjects[index] = {
              ...pending.project,
              ...mergedProjects[index],
              startDate: mergedProjects[index].startDate || pending.project.startDate,
              finishDate: mergedProjects[index].finishDate || pending.project.finishDate,
            };
            pendingProjects.delete(id);
          } else if (Date.now() - pending.createdAt < 2 * 60_000)
            mergedProjects.push(pending.project);
          else pendingProjects.delete(id);
        }
        set({
          projects: mergedProjects,
          projectDatesAvailable: !!projectDates,
          users: usersResult || [],
          hiddenUsers: hiddenUsers || [],
          currentUser: currentUser?.id ? currentUser : get().currentUser,
          isLoadingProjects: false,
        });

        if (typeof window !== 'undefined') {
          try {
            persist.saveToStorage({
              projects: mergedProjects,
              pendingProjects: Object.fromEntries(pendingProjects),
              users: usersResult,
              hiddenUsers,
              currentUser,
            });
          } catch {}
        }
      } catch (err: any) {
        if (requestId === projectsRequestId) {
          // Фоновый сбой справочника не должен ронять задачи или доску с уже
          // загруженными проектами. Ошибка нужна только когда списка ещё нет.
          if (!get().projects.length) set({ projectsError: err.message });
          set({ isLoadingProjects: false });
        }
      } finally {
        if (requestId === projectsRequestId) inFlightProjects = null;
      }
    })();
    inFlightProjects = request;
    return request;
  },

  setPagedTasks: (tasks, total) =>
    set((state) => {
      const fresh = preserveDetails(tasks, state.allTasks);
      const byId = new Map(fresh.map((task) => [task.id, task]));
      const allTasks = [
        ...fresh,
        // Задачи из других выборок сохраняем: главная страница считает по ним сводку.
        ...state.allTasks.filter((task) => !byId.has(task.id)),
      ];
      return {
        allTasks: trimTaskCache(allTasks, state.selectedTaskId, state.tasks),
        allTasksTotal: total,
      };
    }),
  rememberTask: (task) =>
    set((state) => {
      const detailKeys = new Set([
        'comments',
        'checklist',
        'timeEntries',
        'subtasks',
        'results',
        'attachments',
      ]);
      const merge = (previous: BxTask | undefined) => {
        if (!previous) return task;
        // Тот же объект уже в кэше: не пересоздаём строку и не дёргаем эффекты.
        if (previous === task) return previous;
        const fresh = task as any;
        const cached = previous as any;
        const activeFields = activeTaskFieldKeys(task.id);
        const core = Object.fromEntries(
          Object.entries(fresh).filter(
            ([key, value]) => !detailKeys.has(key) && !activeFields.has(key) && value !== undefined,
          ),
        );
        const coreChanged = Object.entries(core).some(([key, value]) => cached[key] !== value);
        const freshDetails = detailKeys
          .values()
          .some((key) => fresh[key]?.length && fresh[key] !== cached[key]);
        if (!coreChanged && !freshDetails) return previous;
        return {
          ...previous,
          ...core,
          comments: fresh.comments?.length ? fresh.comments : previous.comments,
          checklist: fresh.checklist?.length ? fresh.checklist : previous.checklist,
          timeEntries: fresh.timeEntries?.length ? fresh.timeEntries : previous.timeEntries,
          subtasks: fresh.subtasks?.length ? fresh.subtasks : previous.subtasks,
          results: fresh.results?.length ? fresh.results : previous.results,
          attachments: fresh.attachments?.length ? fresh.attachments : previous.attachments,
        };
      };
      const inTasks = state.tasks.some((item) => item.id === task.id);
      const inAllTasks = state.allTasks.some((item) => item.id === task.id);
      const existingTask = inTasks ? state.tasks.find((item) => item.id === task.id) : undefined;
      const existingAll = inAllTasks
        ? state.allTasks.find((item) => item.id === task.id)
        : undefined;
      const mergedTask = existingTask ? merge(existingTask) : task;
      const mergedAll = existingAll ? merge(existingAll) : task;
      const nextTasks =
        inTasks && mergedTask === existingTask
          ? state.tasks
          : inTasks
            ? state.tasks.map((item) => (item.id === task.id ? mergedTask : item))
            : [...state.tasks, task];
      const nextAllTasks =
        inAllTasks && mergedAll === existingAll
          ? state.allTasks
          : inAllTasks
            ? state.allTasks.map((item) => (item.id === task.id ? mergedAll : item))
            : trimTaskCache([task, ...state.allTasks], task.id, state.tasks);
      // Та же задача уже лежит в кэше без изменений: возвращаем то же состояние,
      // иначе эффект, который зовёт rememberTask из зависимостей, зацикливается.
      if (nextTasks === state.tasks && nextAllTasks === state.allTasks) return state;
      return { tasks: nextTasks, allTasks: nextAllTasks };
    }),

  setProjectStages: (entityId, stages) => {
    if (get().selectedProjectId === entityId) set({ stages, stagesLoadedFor: entityId });
    if (typeof window !== 'undefined') {
      try {
        const all = (persist.loadFromStorage().stages as any) || {};
        all[entityId] = stages;
        persist.saveToStorage({ stages: all });
      } catch {}
    }
  },
  loadStages: async (entityId: string) => {
    const requestId = ++stagesRequestId;
    const isCurrent = () => requestId === stagesRequestId && get().selectedProjectId === entityId;
    try {
      const stages = await fetchProjectStages(entityId);
      if (!isCurrent()) return;
      get().setProjectStages(entityId, stages);
    } catch (err) {
      if (!isCurrent()) return;
      // Даже при ошибке доска не должна ждать вечно: пусть покажет фолбэк.
      set({ stagesLoadedFor: entityId });
      console.error('Failed to load stages:', err);
    }
  },

  createStage: async (title) => {
    const { selectedProjectId, stages } = get();
    if (!selectedProjectId || !title.trim()) return false;
    try {
      await createProjectStage(selectedProjectId, title.trim(), stages.at(-1)?.id);
      await get().loadStages(selectedProjectId);
      return true;
    } catch (error) {
      console.error('Create stage failed:', error);
      return false;
    }
  },

  renameStage: async (stageId, title) => {
    const { selectedProjectId, stages } = get();
    if (!selectedProjectId || !title.trim()) return;
    const previous = stages.find((stage) => stage.id === stageId);
    if (!previous) return;
    set((state) => ({
      stages: state.stages.map((stage) =>
        stage.id === stageId ? { ...stage, name: title.trim() } : stage,
      ),
    }));
    try {
      await updateProjectStage(selectedProjectId, stageId, title.trim());
    } catch (error) {
      set((state) => ({
        stages: state.stages.map((stage) => (stage.id === stageId ? previous : stage)),
      }));
      throw error;
    }
  },

  createProject: async (input) => {
    const id = await bxCreateProject(input);
    const project: Bx24Project = {
      id,
      name: input.name,
      description: input.description || '',
      membersCount: 1,
      isArchived: false,
      keywords: input.keywords || '',
      startDate: input.startDate,
      finishDate: input.finishDate,
    };
    pendingProjects.set(id, { project, createdAt: Date.now() });
    set((state) => ({
      projects: [...state.projects.filter((item) => item.id !== id), project],
    }));
    try {
      persist.saveToStorage({
        projects: get().projects,
        pendingProjects: Object.fromEntries(pendingProjects),
      });
    } catch {}
    // Справочник догоняет портал в фоне. Модалка не должна ждать людей и сроки всех проектов.
    void get().loadProjects(true, id);
    return id;
  },

  updateProject: async (id, fields) => {
    const previous = get().projects.find((project) => project.id === id);
    if (!previous) return;
    set((state) => ({
      projects: state.projects.map((project) =>
        project.id === id ? { ...project, ...fields } : project,
      ),
    }));
    try {
      await bxUpdateProject(id, fields);
      const pending = pendingProjects.get(id);
      if (pending) {
        pending.project = {
          ...pending.project,
          name: fields.name ?? pending.project.name,
          description: fields.description ?? pending.project.description,
          isArchived: fields.archived ?? pending.project.isArchived,
          startDate: fields.startDate ?? pending.project.startDate,
          finishDate: fields.finishDate ?? pending.project.finishDate,
        };
        try {
          persist.saveToStorage({
            projects: get().projects,
            pendingProjects: Object.fromEntries(pendingProjects),
          });
        } catch {}
      }
      await get().loadProjects(true);
    } catch (error) {
      set((state) => ({
        projects: state.projects.map((project) => (project.id === id ? previous : project)),
      }));
      throw error;
    }
  },

  loadTasks: async (groupId?: string | boolean, reset: boolean = true) => {
    const { selectedProjectId, taskFilters } = get();
    const projectId = typeof groupId === 'string' ? groupId : selectedProjectId;

    if (!projectId) return;

    set({ isLoading: reset, isLoadingMore: !reset, error: null });

    try {
      // Список задач берём из того же зеркала, что и грид. Раньше грид и
      // список шли в разные источники: в зеркале задача полная (id чата,
      // права на действия), а прямой список Bitrix отдаёт 25 полей — карточка
      // теряла часть данных и лишний раз ходила в портал за задачей.
      const params = new URLSearchParams({
        projectId,
        page: '1',
        limit: '50',
        // The board always retains completed tasks in their original phases.
        // Hiding them made a fully completed project look empty.
        status: 'all',
      });
      const assignee = singleFilterValue(taskFilters.assignee);
      if (assignee) params.set('assigneeId', assignee);

      const res = await fetch(`/api/tasks/all?${params.toString()}`, {
        headers: getMemberIdHeader(),
      });
      if (!res.ok) throw new Error(`tasks/all HTTP ${res.status}`);
      const data = await res.json();
      const tasks: Bx24Task[] = Array.isArray(data.tasks) ? data.tasks : [];

      const mapped = preserveDetails(tasks.map(convertBxTask), [...get().tasks, ...get().allTasks]);

      set({
        tasks: mapped,
        hasMoreTasks: data.nextOffset !== null && data.nextOffset !== undefined,
        isLoading: false,
        isLoadingMore: false,
      });
    } catch (err: any) {
      set({ error: err.message, isLoading: false, isLoadingMore: false });
    }
  },

  // Загружает задачи по всем доступным проектам (для /all-tasks).
  // Прогоняем проекты параллельно, лимит per-project=50, обрезаем до ~500
  // суммарно чтобы не задушить Битрикс.
  loadAllTasks: async (append = false) => {
    const { isLoadingAllTasks, allTasksLoaded } = get();
    if (isLoadingAllTasks) return;
    set({ isLoadingAllTasks: true, error: null });
    try {
      const offset = append ? allTasksLoaded : 0;
      const res = await fetch(`/api/tasks/all?offset=${offset}&limit=50`, {
        headers: getMemberIdHeader(),
      });
      if (!res.ok) throw new Error(`tasks/all HTTP ${res.status}`);
      const data = await res.json();
      const mapped: BxTask[] = preserveDetails(
        (Array.isArray(data.tasks) ? data.tasks : []).map(convertBxTask),
        get().allTasks,
      );
      set((state) => {
        const added = append
          ? mapped.filter((task) => !state.allTasks.some((item) => item.id === task.id))
          : mapped;
        const allTasks = append ? [...added, ...state.allTasks] : mapped;
        return {
          allTasks: trimTaskCache(allTasks, state.selectedTaskId, state.tasks),
          allTasksTotal: Number(data.total) || mapped.length,
          allTasksLoaded: (append ? state.allTasksLoaded : 0) + added.length,
          hasMoreAllTasks: data.nextOffset !== null && data.nextOffset !== undefined,
          isLoadingAllTasks: false,
        };
      });
    } catch (err: any) {
      set({ error: err.message, isLoadingAllTasks: false });
    }
  },

  loadMoreTasks: async () => {
    const { isLoadingMore, hasMoreTasks, selectedProjectId, tasks, taskFilters } = get();
    if (isLoadingMore || !hasMoreTasks || !selectedProjectId) return;

    set({ isLoadingMore: true, error: null });

    try {
      const params = new URLSearchParams({
        projectId: selectedProjectId,
        page: String(Math.floor(tasks.length / 50) + 1),
        limit: '50',
        status: 'all',
      });
      const assignee = singleFilterValue(taskFilters.assignee);
      if (assignee) params.set('assigneeId', assignee);

      const res = await fetch(`/api/tasks/all?${params.toString()}`, {
        headers: getMemberIdHeader(),
      });
      if (!res.ok) throw new Error(`tasks/all HTTP ${res.status}`);
      const data = await res.json();
      const newTasks: Bx24Task[] = Array.isArray(data.tasks) ? data.tasks : [];

      const mapped = preserveDetails(newTasks.map(convertBxTask), get().tasks);

      set((state) => ({
        tasks: [...state.tasks, ...mapped],
        hasMoreTasks: data.nextOffset !== null && data.nextOffset !== undefined,
        isLoadingMore: false,
      }));
    } catch (err: any) {
      set({ error: err.message, isLoadingMore: false });
    }
  },

  loadSubtasks: async (parentId: string) => {
    try {
      const subtaskList = await fetchSubtasks(parentId);
      const mapped = subtaskList.map(convertBxTask);
      set((state) => ({
        subtasks: trimSubtaskCache(state.subtasks, parentId, mapped),
      }));
    } catch (err) {
      console.error('Failed to load subtasks:', err);
    }
  },

  loadTaskById: async (taskId) => {
    // Одну и ту же задачу просят часто (карточка, эффект синхронизации URL,
    // перетаскивание) — повторные запросы в портал не нужны.
    const inFlight = taskFetches.get(taskId);
    if (inFlight) return inFlight;
    const request = (async () => {
      try {
        const task = convertBxTask(await fetchTaskById(taskId));
        get().rememberTask(task);
        return task;
      } catch {
        return null;
      }
    })();
    taskFetches.set(taskId, request);
    try {
      return await request;
    } finally {
      taskFetches.delete(taskId);
    }
  },

  loadTaskDetails: (taskId: string) => {
    const pending = taskDetailFetches.get(taskId);
    if (pending) return pending;
    const request = (async () => {
      set({ isLoadingTask: true });

      // Независимые REST-вызовы запускаем вместе: журнал времени не должен
      // ждать медленную загрузку комментариев из чата Bitrix24.
      // Задача могла ещё грузиться (карточка открыта до ответа портала). Дожидаемся
      // её: без этого комментарии снова сходили в портал за той же задачей —
      // ведь в списке у задачи нет id чата.
      const known =
        get().tasks.find((item) => item.id === taskId) ||
        get().allTasks.find((item) => item.id === taskId);
      const pending = taskFetches.get(taskId);
      const taskPromise = known ? Promise.resolve(known) : (pending ?? get().loadTaskById(taskId));
      const commentsPromise = taskPromise.then((task) => fetchTaskComments(taskId, task?.chatId));
      // Вложения описания: id известны из задачи, имя и размер — из disk.
      const attachmentsPromise = taskPromise
        .then(() => fetchTaskAttachments(taskId))
        .then((attachments) => {
          if (!attachments.length) return;
          const withFiles = (item: BxTask) =>
            item.id === taskId ? { ...item, attachments } : item;
          set((state) => ({
            tasks: state.tasks.map(withFiles),
            allTasks: state.allTasks.map(withFiles),
          }));
        })
        .catch(() => {});
      const detailsPromise = taskPromise.then(() =>
        Promise.all([fetchTaskTimeLog(taskId), fetchSubtasks(taskId)]),
      );
      const checklistPromise = taskPromise.then(() => fetchChecklist(taskId));

      void detailsPromise
        .then(([timeLog, subtaskList]) => {
          const timeEntries = timeLog.map((entry) => ({
            ...entry,
            taskId,
            hours: secondsToHours(entry.seconds),
          }));
          const mappedSubtasks = subtaskList.map(convertBxTask);
          set((state) => ({
            tasks: state.tasks.map((t) =>
              t.id === taskId ? { ...t, timeEntries, subtasks: mappedSubtasks } : t,
            ),
            allTasks: state.allTasks.map((t) =>
              t.id === taskId ? { ...t, timeEntries, subtasks: mappedSubtasks } : t,
            ),
            subtasks: trimSubtaskCache(state.subtasks, taskId, mappedSubtasks),
          }));
        })
        .catch(() => {});

      void checklistPromise
        .then((checklist) =>
          set((state) => ({
            tasks: state.tasks.map((task) => (task.id === taskId ? { ...task, checklist } : task)),
            allTasks: state.allTasks.map((task) =>
              task.id === taskId ? { ...task, checklist } : task,
            ),
          })),
        )
        .catch(() => {});

      try {
        const comments = await commentsPromise;
        set((state) => {
          // Пустой ответ — это не «комментариев нет», а неудачный запрос чата:
          // стирать уже загруженные комментарии из-за него нельзя.
          const withComments = (task: BxTask) =>
            task.id === taskId
              ? {
                  ...task,
                  comments:
                    comments.length || !task.comments.length
                      ? normalizeComments(comments, taskId, state.users)
                      : task.comments,
                }
              : task;
          return {
            tasks: state.tasks.map(withComments),
            allTasks: state.allTasks.map(withComments),
            isLoadingTask: false,
          };
        });
      } catch {
        set({ isLoadingTask: false });
      }
      await Promise.allSettled([attachmentsPromise, detailsPromise, checklistPromise]);
    })().finally(() => taskDetailFetches.delete(taskId));
    taskDetailFetches.set(taskId, request);
    return request;
  },

  setTaskFilter: (key, value) => {
    get().setTaskFilters({ ...get().taskFilters, [key]: value });
  },
  setTaskFilters: (values) => {
    const scope = get().taskFiltersScope;
    const byScope = { ...get().taskFiltersByScope, ...(scope ? { [scope]: values } : {}) };
    set({ taskFilters: values, taskFiltersByScope: byScope });
    persist.saveToStorage({ taskFilters: byScope });
  },
  setTaskSearch: (value) => set({ taskSearch: value }),
  setFiltersPanelOpen: (open) => {
    set({ filtersPanelOpen: open });
    persist.saveToStorage({ filtersPanelOpen: open });
  },
  enterFilterScope: (scope, values) => {
    // Набор экрана переживает уход на другой экран и перезагрузку страницы;
    // значения из ссылки (?workload=overdue, ?status=active) важнее сохранённых.
    const fromLink = Object.fromEntries(
      Object.entries(values).filter(
        ([key, value]) => value !== EMPTY_FILTERS[key as FilterFieldKey],
      ),
    );
    if (get().taskFiltersScope === scope) {
      // Возврат в тот же scope по другой ссылке (например, из нагрузки в другой
      // список): новые параметры ссылки должны заменить прежний набор, иначе
      // старый фильтр перезапишет адрес и покажет чужие задачи.
      if (!Object.keys(fromLink).length) return;
      const next = { ...EMPTY_FILTERS, ...fromLink };
      set({
        taskFilters: next,
        taskFiltersByScope: { ...get().taskFiltersByScope, [scope]: next },
        taskSearch: '',
      });
      persist.saveToStorage({
        taskFilters: { ...get().taskFiltersByScope, [scope]: next },
      });
      return;
    }
    const saved = get().taskFiltersByScope[scope];
    set({
      taskFiltersScope: scope,
      taskFilters: { ...EMPTY_FILTERS, ...(saved || {}), ...fromLink },
      taskSearch: '',
    });
  },

  search: async (query: string) => {
    set({ searchQuery: query });
    if (!query.trim()) {
      set({ searchResults: [], isSearching: false });
      return;
    }

    set({ isSearching: true, searchError: null });
    // Тот же поиск, что в гриде: по зеркалу — название, описание, номер, проект,
    // исполнитель. Раньше здесь был запрос в Битрикс только по названию, а
    // ошибка сети выглядела как «ничего не найдено».
    try {
      const params = new URLSearchParams({
        query,
        limit: '50',
        sorts: 'updated:desc',
        rank: 'true',
      });
      const response = await fetch(`/api/tasks/all?${params}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (get().searchQuery !== query) return;
      set({
        searchResults: (Array.isArray(data.tasks) ? data.tasks : []).map(convertBxTask),
        searchTotal: Number(data.total) || 0,
        isSearching: false,
      });
    } catch {
      if (get().searchQuery !== query) return;
      set({
        searchResults: [],
        isSearching: false,
        searchError: t('Поиск не удался. Попробуйте ещё раз.'),
      });
    }
  },

  toggleSearch: () => set((state) => ({ showSearch: !state.showSearch })),

  updateTaskField: (...args) =>
    enqueueTaskMutation(args[0], () => updateTaskField(set, get, ...args)),

  updateDiscoveryTask: (id, input) =>
    enqueueTaskMutation(id, () => updateDiscoveryTask(set, get, id, input)),

  updateRndTask: (id, input) => enqueueTaskMutation(id, () => updateRndTask(set, get, id, input)),
  createRndTask: (input) => createRndTask(get, input),

  updateTaskWorkflow: (id, input) =>
    enqueueTaskMutation(id, () => updateTaskWorkflow(set, get, id, input)),

  returnTaskToDiscovery: (id, reason) =>
    enqueueTaskMutation(id, () => returnTaskToDiscovery(set, get, id, reason)),

  addTaskTag: (id, tag) => enqueueTaskMutation(id, () => changeTaskTag(set, get, id, tag, true)),

  removeTaskTag: (id, tag) =>
    enqueueTaskMutation(id, () => changeTaskTag(set, get, id, tag, false)),

  setTaskPrio: (id, value) =>
    enqueueTaskMutation(id, () => changeTaskMetaTag(set, get, id, 'prio', value)),

  setTaskSize: (id, value) =>
    enqueueTaskMutation(id, () => changeTaskMetaTag(set, get, id, 'size', value)),

  setTaskKind: (id, value) =>
    enqueueTaskMutation(id, () => changeTaskMetaTag(set, get, id, 'kind', value)),

  setTaskRelease: (id, releaseId) =>
    enqueueTaskMutation(id, () => changeTaskRelease(set, get, id, releaseId)),

  setTaskSprint: (id, sprint) => enqueueTaskMutation(id, () => changeTaskSprint(get, id, sprint)),

  undoTaskField: async (taskId, undo) => {
    const current = findTaskCopy(get(), taskId);
    if (!current || !canUndoTaskField(current, undo.field, undo.after))
      throw new Error(t('Задача изменилась, отмена не применена'));
    await get().updateTaskField(taskId, undo.field, undo.before);
  },

  moveTask: (taskId, newStatus) => get().updateTaskField(taskId, 'status', newStatus),

  moveTaskToProject: (...args) =>
    enqueueTaskMutation(args[0], () => moveTaskToProject(set, get, ...args)),

  undoTaskProject: async (taskId, undo) => {
    const current =
      get().tasks.find((task) => task.id === taskId) ||
      get().allTasks.find((task) => task.id === taskId);
    if (
      !current ||
      current.projectId !== undo.after.projectId ||
      current.stageId !== undo.after.stageId
    )
      throw new Error(t('Задача изменилась, отмена не применена'));
    await get().moveTaskToProject(taskId, undo.before.projectId);
    if (undo.before.stageId && undo.before.stageId !== '0')
      await get().moveTaskToStage(taskId, undo.before.stageId);
  },

  moveTaskToStage: async (taskId, stageId) => {
    const previous =
      get().tasks.find((task) => task.id === taskId) ||
      get().allTasks.find((task) => task.id === taskId);
    if (!previous || previous.stageId === stageId) return null;
    if (!previous.projectId || previous.projectId === NO_PROJECT_ID)
      throw new Error(t('Фаза не относится к проекту задачи'));

    // В сторе лежат стадии только выбранного проекта. Для задачи из общего
    // списка проверяем её проект отдельно, иначе чужой stageId уйдёт в Битрикс.
    const loadedStages = get().stages;
    const projectStages =
      loadedStages.length &&
      loadedStages.every(
        (stage) => !stage.entityId || String(stage.entityId) === String(previous.projectId),
      )
        ? loadedStages
        : await fetchProjectStages(previous.projectId).catch(() => []);
    if (!projectStages.some((stage) => String(stage.id) === String(stageId)))
      throw new Error(t('Фаза не относится к проекту задачи'));

    // Пока проверялись стадии, задачу могли переместить в другой проект.
    const current =
      get().tasks.find((task) => task.id === taskId) ||
      get().allTasks.find((task) => task.id === taskId);
    if (!current || current.projectId !== previous.projectId)
      throw new Error(t('Фаза не относится к проекту задачи'));

    const mutationKey = `${taskId}:stage`;
    const mutationVersion = nextTaskMutation(mutationKey);
    const updateStage = (task: BxTask) => (task.id === taskId ? { ...task, stageId } : task);
    set((state) => ({
      tasks: state.tasks.map(updateStage),
      allTasks: state.allTasks.map(updateStage),
    }));
    try {
      await bxUpdateTaskFull(taskId, { stageId });
      get().bumpTasksVersion();
      return { taskId, before: previous.stageId, after: stageId };
    } catch (error) {
      if (isCurrentTaskMutation(mutationKey, mutationVersion))
        set((state) => ({
          tasks: state.tasks.map((task) =>
            task.id === taskId && task.stageId === stageId
              ? { ...task, stageId: previous.stageId }
              : task,
          ),
          allTasks: state.allTasks.map((task) =>
            task.id === taskId && task.stageId === stageId
              ? { ...task, stageId: previous.stageId }
              : task,
          ),
        }));
      throw error;
    } finally {
      finishTaskMutation(mutationKey, mutationVersion);
    }
  },

  undoTaskStage: async (taskId, undo) => {
    const current =
      get().tasks.find((task) => task.id === taskId) ||
      get().allTasks.find((task) => task.id === taskId);
    if (!current || current.stageId !== undo.after)
      throw new Error(t('Задача изменилась, отмена не применена'));
    await get().moveTaskToStage(taskId, undo.before);
  },

  addComment: async (taskId, text) => {
    const { currentUser, tasks, allTasks } = get();
    const previousTask =
      tasks.find((task) => task.id === taskId) || allTasks.find((task) => task.id === taskId);
    const previousIds = new Set((previousTask?.comments || []).map((comment) => comment.id));
    const tempId = `temp-${Date.now()}`;
    const optimisticComment = {
      id: tempId,
      taskId,
      authorId: currentUser.id,
      authorName: currentUser.name,
      text,
      createdDate: new Date().toISOString(),
    };
    const appendComment = (task: BxTask) =>
      task.id === taskId ? { ...task, comments: [...task.comments, optimisticComment] } : task;

    set((state) => ({
      tasks: state.tasks.map(appendComment),
      allTasks: state.allTasks.map(appendComment),
    }));

    try {
      await bxAddComment(taskId, text);
      const comments = await fetchTaskComments(taskId);
      const normalized = normalizeComments(comments, taskId, get().users);
      const candidates = normalized.filter(
        (comment) =>
          comment.text === text &&
          comment.authorId === currentUser.id &&
          !previousIds.has(comment.id),
      );
      const saved = candidates.length === 1 ? candidates[0] : null;
      // Портал подтвердил отправку, но чтение может отстать. Если совпадения ещё
      // нет, оставляем оптимистичную запись видимой, а не делаем вид, что комментарий
      // потерялся. Неоднозначные совпадения, наоборот, заменяем реальными записями.
      const keepOptimistic = candidates.length === 0;
      set((state) => {
        const mergeComments = (task: BxTask) => {
          if (task.id !== taskId) return task;
          const merged = saved
            ? task.comments.map((comment) => (comment.id === tempId ? saved : comment))
            : keepOptimistic
              ? task.comments
              : task.comments.filter((comment) => comment.id !== tempId);
          const known = new Set(merged.map((comment) => comment.id));
          return {
            ...task,
            comments: [...merged, ...normalized.filter((comment) => !known.has(comment.id))],
          };
        };
        return {
          tasks: state.tasks.map(mergeComments),
          allTasks: state.allTasks.map(mergeComments),
        };
      });
      return saved ? { id: saved.id } : null;
    } catch (error) {
      const removeComment = (task: BxTask) =>
        task.id === taskId
          ? { ...task, comments: task.comments.filter((comment) => comment.id !== tempId) }
          : task;
      set((state) => ({
        tasks: state.tasks.map(removeComment),
        allTasks: state.allTasks.map(removeComment),
      }));
      throw error;
    }
  },

  deleteComment: async (taskId, commentId) => {
    const messageId = commentId.replace(/^chat-/, '');
    if (!/^\d+$/.test(messageId)) throw new Error(t('Не удалось удалить комментарий'));
    const response = await fetch('/api/messenger/message', {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messageId }),
    });
    if (!response.ok) throw new Error(t('Не удалось удалить комментарий'));
    set((state) =>
      mapBoth(state, (task) =>
        task.id === taskId
          ? { ...task, comments: task.comments.filter((comment) => comment.id !== commentId) }
          : task,
      ),
    );
  },

  addTaskResult: async (taskId, text) => {
    const { currentUser } = get();
    const tempId = `temp-${Date.now()}`;
    const optimistic: BxTaskResult = {
      id: tempId,
      taskId,
      authorId: currentUser.id,
      authorName: currentUser.name,
      text,
      createdAt: new Date().toISOString(),
    };
    const append = (task: BxTask) =>
      task.id === taskId ? { ...task, results: [...(task.results || []), optimistic] } : task;
    set((state) => mapBoth(state, append));

    try {
      // tasks.task.result.list не читается (см. комментарий в bitrix24.ts), поэтому
      // подменяем временную запись реальной прямо из ответа add, без рефетча списка.
      const saved = await bxAddTaskResult(taskId, text);
      const result = { ...saved, taskId, authorName: currentUser.name };
      set((state) =>
        mapBoth(state, (task) =>
          task.id === taskId
            ? {
                ...task,
                results: (task.results || []).map((r) => (r.id === tempId ? result : r)),
              }
            : task,
        ),
      );
      return { taskId, entityId: result.id, before: null, after: result };
    } catch (error) {
      const remove = (task: BxTask) =>
        task.id === taskId
          ? { ...task, results: (task.results || []).filter((r) => r.id !== tempId) }
          : task;
      set((state) => mapBoth(state, remove));
      throw error;
    }
  },

  updateTaskResult: async (taskId, resultId, text) => {
    const previousTask =
      get().tasks.find((task) => task.id === taskId) ||
      get().allTasks.find((task) => task.id === taskId);
    const previous = previousTask?.results?.find((result) => result.id === resultId);
    if (!previous) throw new Error(t('Результат задачи не найден'));
    const after = { ...previous, text };
    const replace = (task: BxTask) =>
      task.id === taskId
        ? {
            ...task,
            results: (task.results || []).map((result) =>
              result.id === resultId ? after : result,
            ),
          }
        : task;
    set((state) => mapBoth(state, replace));

    try {
      await bxUpdateTaskResult(resultId, text);
      return { taskId, entityId: resultId, before: previous, after };
    } catch (error) {
      const revert = (task: BxTask) =>
        task.id === taskId
          ? {
              ...task,
              results: (task.results || []).map((result) =>
                result.id === resultId && result.text === text ? previous : result,
              ),
            }
          : task;
      set((state) => mapBoth(state, revert));
      throw error;
    }
  },

  // Задача исчезает из списков только после ответа портала: удаление необратимо, и
  // оптимистичное скрытие без отката показало бы «удалённую» задачу, которая осталась.
  deleteTask: async (taskId) => {
    await bxDeleteTask(taskId);
    set((state) => ({
      tasks: state.tasks.filter((task) => task.id !== taskId),
      allTasks: state.allTasks.filter((task) => task.id !== taskId),
    }));
    get().bumpTasksVersion();
  },

  deleteTaskResult: async (taskId, resultId) => {
    const previousTask =
      get().tasks.find((task) => task.id === taskId) ||
      get().allTasks.find((task) => task.id === taskId);
    const index = previousTask?.results?.findIndex((result) => result.id === resultId) ?? -1;
    const removed = previousTask?.results?.[index];
    if (!removed) throw new Error(t('Результат задачи не найден'));
    const remove = (task: BxTask) =>
      task.id === taskId
        ? { ...task, results: (task.results || []).filter((result) => result.id !== resultId) }
        : task;
    set((state) => mapBoth(state, remove));

    try {
      await bxDeleteTaskResult(resultId);
      return { taskId, entityId: resultId, before: removed, after: null };
    } catch (error) {
      const restore = (task: BxTask) => {
        if (task.id !== taskId || task.results?.some((result) => result.id === resultId))
          return task;
        const results = [...(task.results || [])];
        results.splice(Math.max(index, 0), 0, removed);
        return { ...task, results };
      };
      set((state) => mapBoth(state, restore));
      throw error;
    }
  },

  addChecklistItem: async (taskId, title, parentId) => {
    const raw = await bxAddChecklistItem(taskId, title, parentId);
    const id = String(
      typeof raw === 'object' && raw !== null ? (raw.ID ?? raw.id ?? '') : (raw ?? ''),
    );
    if (!id) {
      const checklist = await fetchChecklist(taskId);
      set((state) =>
        mapBoth(state, (task) => (task.id === taskId ? { ...task, checklist } : task)),
      );
      return null;
    }
    const item: BxChecklistItem = {
      id,
      parentId: String(raw?.PARENT_ID ?? parentId ?? '0'),
      title: String(raw?.TITLE ?? title),
      completed: raw?.IS_COMPLETE === 'Y',
    };
    set((state) =>
      mapBoth(state, (task) =>
        task.id === taskId ? { ...task, checklist: [...(task.checklist || []), item] } : task,
      ),
    );
    return { taskId, entityId: id, before: null, after: item };
  },

  updateChecklistItem: async (taskId, itemId, title) => {
    const previousTask =
      get().tasks.find((task) => task.id === taskId) ||
      get().allTasks.find((task) => task.id === taskId);
    const previous = previousTask?.checklist?.find((item) => item.id === itemId);
    if (!previous) throw new Error(t('Пункт чек-листа не найден'));
    await bxUpdateChecklistItem(taskId, itemId, title);
    const after = { ...previous, title };
    set((state) =>
      mapBoth(state, (task) =>
        task.id === taskId
          ? {
              ...task,
              checklist: task.checklist?.map((item) => (item.id === itemId ? after : item)),
            }
          : task,
      ),
    );
    return { taskId, entityId: itemId, before: previous, after };
  },

  setChecklistItemCompleted: async (taskId, itemId, completed) => {
    const previousTask =
      get().tasks.find((task) => task.id === taskId) ||
      get().allTasks.find((task) => task.id === taskId);
    const previous = previousTask?.checklist?.find((item) => item.id === itemId);
    if (!previous) throw new Error(t('Пункт чек-листа не найден'));
    await bxSetChecklistItemCompleted(taskId, itemId, completed);
    const after = { ...previous, completed };
    set((state) =>
      mapBoth(state, (task) =>
        task.id === taskId
          ? {
              ...task,
              checklist: task.checklist?.map((item) => (item.id === itemId ? after : item)),
            }
          : task,
      ),
    );
    return { taskId, entityId: itemId, before: previous, after };
  },

  deleteChecklistItem: async (taskId, itemId) => {
    const previousTask =
      get().tasks.find((task) => task.id === taskId) ||
      get().allTasks.find((task) => task.id === taskId);
    const previous = previousTask?.checklist?.find((item) => item.id === itemId);
    if (!previous) throw new Error(t('Пункт чек-листа не найден'));
    await bxDeleteChecklistItem(taskId, itemId);
    set((state) =>
      mapBoth(state, (task) =>
        task.id === taskId
          ? { ...task, checklist: task.checklist?.filter((item) => item.id !== itemId) }
          : task,
      ),
    );
    return { taskId, entityId: itemId, before: previous, after: null };
  },

  addTimeEntry: async (taskId, hours, description) => {
    const { currentUser } = get();
    const tempId = `temp-${Date.now()}`;

    set((state) => ({
      ...mapBoth(state, (t) =>
        t.id === taskId
          ? {
              ...t,
              timeEntries: [
                ...t.timeEntries,
                {
                  id: tempId,
                  taskId,
                  userId: currentUser.id,
                  userName: currentUser.name,
                  date: new Date().toISOString().split('T')[0],
                  hours,
                  description,
                },
              ],
              actualTime: t.actualTime + hours,
            }
          : t,
      ),
    }));

    try {
      const id = String((await bxAddTime(taskId, hoursToSeconds(hours), description)) ?? '');
      const entry: TimeEntry = {
        id: id || tempId,
        taskId,
        userId: currentUser.id,
        userName: currentUser.name,
        date: new Date().toISOString().split('T')[0],
        hours,
        description,
      };
      set((state) =>
        mapBoth(state, (task) =>
          task.id === taskId
            ? {
                ...task,
                timeEntries: task.timeEntries.map((item) => (item.id === tempId ? entry : item)),
              }
            : task,
        ),
      );
      return id ? { taskId, entityId: id, before: null, after: entry } : null;
    } catch (error) {
      set((state) =>
        mapBoth(state, (task) =>
          task.id === taskId
            ? {
                ...task,
                timeEntries: task.timeEntries.filter((entry) => entry.id !== tempId),
                actualTime: task.actualTime - hours,
              }
            : task,
        ),
      );
      throw error;
    }
  },

  attachFile: async (taskId, file) => {
    await bxAttachFile(taskId, file);
    const attachments = await fetchTaskAttachments(taskId).catch(() => null);
    if (!attachments) return;
    set((state) => ({
      ...mapBoth(state, (task) => (task.id === taskId ? { ...task, attachments } : task)),
    }));
  },

  updateTimeEntry: async (taskId, entryId, hours, description) => {
    const previousTask =
      get().tasks.find((task) => task.id === taskId) ||
      get().allTasks.find((task) => task.id === taskId);
    const previous = previousTask?.timeEntries?.find((entry) => entry.id === entryId);
    if (!previous) throw new Error(t('Запись времени не найдена'));
    const after = { ...previous, hours, description };
    const apply = (task: BxTask) =>
      task.id === taskId
        ? {
            ...task,
            timeEntries: task.timeEntries.map((entry) => (entry.id === entryId ? after : entry)),
            actualTime: task.actualTime - previous.hours + hours,
          }
        : task;

    set((state) => mapBoth(state, apply));
    try {
      await bxUpdateTime(taskId, entryId, hoursToSeconds(hours), description);
      return { taskId, entityId: entryId, before: previous, after };
    } catch (error) {
      const revert = (task: BxTask) => {
        if (task.id !== taskId) return task;
        let restored = false;
        const timeEntries = task.timeEntries.map((entry) => {
          if (entry.id !== entryId || entry.hours !== hours || entry.description !== description)
            return entry;
          restored = true;
          return previous;
        });
        return {
          ...task,
          timeEntries,
          actualTime: restored ? task.actualTime - hours + previous.hours : task.actualTime,
        };
      };
      set((state) => mapBoth(state, revert));
      throw error;
    }
  },

  deleteTimeEntry: async (taskId, entryId) => {
    const previousTask =
      get().tasks.find((task) => task.id === taskId) ||
      get().allTasks.find((task) => task.id === taskId);
    const index = previousTask?.timeEntries?.findIndex((entry) => entry.id === entryId) ?? -1;
    const previous = previousTask?.timeEntries?.[index];
    if (!previous) throw new Error(t('Запись времени не найдена'));
    const remove = (task: BxTask) =>
      task.id === taskId
        ? {
            ...task,
            timeEntries: task.timeEntries.filter((entry) => entry.id !== entryId),
            actualTime: task.actualTime - previous.hours,
          }
        : task;

    set((state) => mapBoth(state, remove));
    try {
      await bxDeleteTime(taskId, entryId);
      return { taskId, entityId: entryId, before: previous, after: null };
    } catch (error) {
      const restore = (task: BxTask) => {
        if (task.id !== taskId || task.timeEntries.some((entry) => entry.id === entryId))
          return task;
        const timeEntries = [...task.timeEntries];
        timeEntries.splice(Math.max(index, 0), 0, previous);
        return { ...task, timeEntries, actualTime: task.actualTime + previous.hours };
      };
      set((state) => mapBoth(state, restore));
      throw error;
    }
  },

  rehydrateFromStorage: () => {
    if (typeof window === 'undefined') return;
    try {
      const data = persist.loadFromStorage();
      const byScope = Object.fromEntries(
        Object.entries((data.taskFilters as Record<string, Partial<FilterValues>>) || {}).map(
          ([scope, values]) => [scope, { ...EMPTY_FILTERS, ...values }],
        ),
      );
      pendingProjects.clear();
      for (const [id, pending] of Object.entries(data.pendingProjects || {})) {
        if (Date.now() - pending.createdAt < 2 * 60_000)
          pendingProjects.set(id, pending as { project: Bx24Project; createdAt: number });
      }
      set({
        memberId: localStorage.getItem('bitrix_member_id') || get().memberId,
        projects: data.projects || [],
        users: data.users || [],
        hiddenUsers: data.hiddenUsers || [],
        currentUser: data.currentUser || get().currentUser,
        stages: data.stages ? (Object.values(data.stages).flat() as any[]) : [],
        // Route navigation may select a project before the layout effect restores
        // warm cache. Never let an old cache clear the active route selection.
        selectedProjectId: get().selectedProjectId || data.selectedProjectId || null,
        taskFiltersByScope: byScope,
        // Экран мог смонтироваться до регидратации: возвращаем ему его набор.
        taskFilters: {
          ...EMPTY_FILTERS,
          ...(byScope[get().taskFiltersScope] || get().taskFilters),
        },
        filtersPanelOpen: Boolean(data.filtersPanelOpen),
        isRehydrated: true,
      });
    } catch {
      set({ isRehydrated: true });
    }
  },

  setMemberId: (id: string) => {
    if (typeof window === 'undefined') return;
    if (id) localStorage.setItem('bitrix_member_id', id);
    if (id !== get().memberId) set({ memberId: id });
  },

  createTask: async (data) => {
    // Проект можно указать явно: на «Всех задачах» выбранного проекта нет,
    // а создавать задачу оттуда нужно.
    const { projectId, skipDiscovery, ...fields } = data;
    const groupId = projectId || get().selectedProjectId;
    if (!groupId) return null;
    const tags = [...(fields.tags || [])];
    if (!skipDiscovery && !hasDiscoveryStatusTag(tags)) tags.push('discovery:initiative');

    try {
      // Возвращаем id созданной задачи: экран спринтов сразу переносит её в неделю.
      const id = await bxCreateTask(
        { ...fields, groupId, tags: tags.length ? tags : undefined },
        { skipDiscovery },
      );
      if (groupId === get().selectedProjectId) await get().loadTasks(true);
      // Новая задача меняет счётчики шапки и чужие виды: сообщаем всем подписчикам.
      get().bumpTasksVersion();
      return id;
    } catch (err: any) {
      console.error('Failed to create task:', err);
      throw err;
    }
  },
}));

/** Все люди портала для подписей, вместе с неактивными: иначе в отчётах «#15» вместо имени. */
export function useUserDirectory(): Bx24User[] {
  const users = useKanbanStore((state) => state.users);
  const former = useKanbanStore((state) => state.hiddenUsers);
  return useMemo(() => [...users, ...former], [users, former]);
}
