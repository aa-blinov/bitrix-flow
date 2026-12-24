'use client';
import { Bx24User, BxFile, BxTask, STATUS_LABELS } from '@/types/bitrix';
import { SegmentedControl } from '@/components/monos/SegmentedControl';
import { useKanbanStore, useUserDirectory } from '@/store/kanban';
import { useShallow } from 'zustand/react/shallow';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  X,
  User,
  UserPen,
  Users,
  Eye,
  Flag,
  Calendar,
  CheckSquare,
  Square,
  Plus,
  Send,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  Clock,
  MessageSquare,
  Layers,
  AlertTriangle,
  GripVertical,
  Trash2,
  Settings2,
  Play,
  Pause,
  CircleCheck,
  Clock3,
  RotateCcw,
  Paperclip,
  ClipboardCheck,
  Pencil,
  Tag,
} from 'lucide-react';
import { Avatar } from '@/components/monos/Avatar';
import { DateField } from '@/components/monos/DateField';
import { Badge } from '@/components/monos/Badge';
import { Button } from '@/components/monos/Button';
import { Spinner } from '@/components/monos/Spinner';
import { Card } from '@/components/monos/Card';
import { Checkbox } from '@/components/monos/Checkbox';
import { Chip } from '@/components/monos/Chip';
import { IconButton } from '@/components/monos/IconButton';
import { Modal } from '@/components/monos/Modal';
import { Notice } from '@/components/monos/Notice';
import { Popover } from '@/components/monos/Popover';
import { SelectField } from '@/components/monos/SelectField';
import { TextArea } from '@/components/monos/TextArea';
import { TextField } from '@/components/monos/TextField';
import { useToast } from '@/components/monos/toast';
import { useConfirm } from '@/components/monos/confirm-dialog';
import { NO_PROJECT_ID, NO_PROJECT_NAME } from '@/lib/no-project';
import { toLocalInputValue } from '@/lib/utils';
import LoadingState from '@/components/LoadingState';
import DiscoveryTaskFields from '@/components/DiscoveryTaskFields';
import RndTaskFields from '@/components/RndTaskFields';
import ReleaseTaskFields from '@/components/ReleaseTaskFields';
import SprintTaskFields from '@/components/SprintTaskFields';
import TaskWorkflowFields from '@/components/TaskWorkflowFields';
import BitrixText, { MarkupPreview } from '@/components/BitrixText';
import { useIsMobile } from '@/hooks/useIsMobile';
import { StableImage } from '@/components/monos/MediaFrame';
import { formatBitrixDateTime } from '@/lib/bitrix-markup';
import { extractTaskTags, tagKey } from '@/lib/task-tags';
import {
  DISCOVERY_STAGES,
  discoveryStatusFromTags,
  isDiscoveryReservedTag,
} from '@/lib/discovery-shared';
import { isServiceSystemTag, isServiceTask } from '@/lib/service-tasks';
import {
  hasRndSections as descriptionHasRndSections,
  parseRndDescription,
} from '@/lib/workflow-shared';
import type { TaskFieldUndo } from '@/lib/task-undo';
import {
  KIND_LABELS,
  SPRINT_SIZES,
  TASK_KINDS,
  TASK_PRIOS,
  TASK_SIZES,
  isTaskMetaTag,
  kindFromTags,
  prioFromTags,
  sizeFromTags,
  type SprintSize,
  type TaskKind,
  type TaskPrio,
  type TaskSize,
} from '@/lib/sprint-shared';
import {
  fetchProjectMembers,
  fetchTaskById,
  fetchTaskActions,
  delegateTask,
  searchProjectTasks,
} from '@/lib/bitrix24';
import TaskHistory from '@/components/TaskHistory';
import TaskRelations from '@/components/TaskRelations';
import {
  FavoriteButton,
  TaskActionsMenu,
  TaskCrmLinks,
  useTaskPersonal,
} from '@/components/TaskPersonal';
import type { Bx24Task } from '@/lib/bitrix24';
import { dateFormat, dateLocale, t } from '@/lib/i18n';

// Дата записи времени приходит из портала сырой строкой ISO с поясом.
const ENTRY_DATE = dateFormat({ day: 'numeric', month: 'short', year: 'numeric' });
// Пока права из портала не пришли, в шапке стоят обычные для статуса кнопки, выключенные:
// раньше они появлялись через секунду и сдвигали выбор фазы.
const USUAL_ACTIONS: Record<string, string[]> = {
  new: ['start', 'defer', 'complete'],
  in_progress: ['pause', 'defer', 'complete'],
  testing: ['approve', 'disapprove', 'defer'],
  deferred: ['renew', 'complete'],
  done: ['renew'],
};

// Права с прошлого открытия: повторно открытая карточка сразу с рабочими кнопками.
const knownActions = new Map<string, Record<string, boolean>>();
const KNOWN_ACTIONS_LIMIT = 200;

function rememberKnownActions(taskId: string, actions: Record<string, boolean>) {
  knownActions.delete(taskId);
  knownActions.set(taskId, actions);
  if (knownActions.size > KNOWN_ACTIONS_LIMIT) {
    const oldest = knownActions.keys().next().value;
    if (oldest) knownActions.delete(oldest);
  }
}

const entryDate = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : ENTRY_DATE.format(date);
};

/** Родитель бывает в другом проекте или закрыт: в списке доски его нет, название берём из портала. */
function ParentTitle({ id, known }: { id: string; known?: string }) {
  const [loaded, setLoaded] = useState<{ id: string; title: string } | null>(null);
  useEffect(() => {
    if (known) return;
    let cancelled = false;
    fetchTaskById(id)
      .then((parent) => {
        if (!cancelled) setLoaded({ id, title: parent.title });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [id, known]);
  return <>{known || (loaded?.id === id && loaded.title) || `#${id}`}</>;
}

const FileAttachments = memo(function FileAttachments({
  files,
  attached,
}: {
  files?: BxFile[];
  attached?: boolean;
}) {
  if (!files?.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {files.map((file) => {
        const href = `/api/task-file/${file.id}${attached ? '?attached=1' : ''}`;
        if (file.type === 'image') {
          return (
            <a
              key={file.id}
              href={href}
              target="_blank"
              rel="noreferrer"
              title={file.name}
              className="block overflow-hidden rounded-ui border border-line"
            >
              <StableImage src={href} alt={file.name} className="h-40 w-56 max-w-full" />
            </a>
          );
        }
        return (
          <a
            key={file.id}
            href={`${href}${attached ? '&' : '?'}download=1`}
            className="flex items-center gap-2 rounded-ui border border-line px-2.5 py-1.5 text-xs transition-colors duration-fast hover:bg-surface-2"
          >
            <Paperclip size={13} strokeWidth={1.7} className="shrink-0 text-ink-faint" />
            <span className="max-w-56 truncate">{file.name}</span>
            <span className="shrink-0 text-ink-faint">{formatFileSize(file.size)}</span>
          </a>
        );
      })}
    </div>
  );
});

const TaskCommentList = memo(function TaskCommentList({
  comments,
  isLoading,
}: {
  comments: BxTask['comments'];
  isLoading: boolean;
}) {
  const formatDate = (value: string) => (value ? formatBitrixDateTime(value) : '');
  if (isLoading && comments.length === 0) return <LoadingState compact />;
  if (comments.length === 0)
    return <p className="py-6 text-center text-sm text-ink-soft">{t('Комментариев пока нет')}</p>;
  return (
    <>
      {comments.map((commentItem) =>
        commentItem.isSystem ? (
          <div
            key={commentItem.id}
            className="rounded-ui border border-dashed border-line bg-canvas px-3 py-2 text-sm text-ink-soft"
          >
            <div className="mb-1 flex items-center gap-1.5 text-whisper font-bold text-ink-faint">
              <Settings2 size={13} strokeWidth={1.7} /> {t('Система')}
              <span className="font-normal">
                {t('от')} {formatDate(commentItem.createdDate)}
              </span>
            </div>
            <div className="leading-relaxed text-ink-soft">
              <BitrixText text={commentItem.text} />
              <FileAttachments files={commentItem.files} />
            </div>
          </div>
        ) : (
          <article
            key={commentItem.id}
            className="flex gap-3 rounded-ui border border-line bg-canvas p-3 shadow-rest"
          >
            <Avatar name={commentItem.authorName} size="sm" />
            <div className="min-w-0 flex-1">
              <div className="mb-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span className="text-sm font-bold text-ink">{commentItem.authorName}</span>
                <time className="text-whisper text-ink-faint">
                  {formatDate(commentItem.createdDate)}
                </time>
              </div>
              <div className="break-words text-sm leading-relaxed text-ink">
                <BitrixText text={commentItem.text} />
                <FileAttachments files={commentItem.files} />
              </div>
            </div>
          </article>
        ),
      )}
    </>
  );
});

const MemoTaskHistory = memo(TaskHistory);
const MemoTaskRelations = memo(TaskRelations);

function formatFileSize(bytes: number) {
  if (!bytes) return '';
  const units = [t('Б'), t('КБ'), t('МБ'), t('ГБ')];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** index;
  return `${value.toLocaleString(dateLocale(), { maximumFractionDigits: value < 10 && index > 0 ? 1 : 0 })} ${units[index]}`;
}

// Слово-статус задачи: цвет здесь — состояние, а не украшение.
function statusTone(status: string): 'neutral' | 'accent' | 'danger' | 'warning' | 'success' {
  if (status === 'done') return 'success';
  if (status === 'in_progress') return 'accent';
  if (status === 'deferred') return 'warning';
  return 'neutral';
}

export default function TaskModal({
  task,
  onClose,
  taskIds,
  onNavigate,
}: {
  task: BxTask;
  onClose: () => void;
  taskIds?: string[];
  onNavigate?: (id: string) => void;
}) {
  const {
    updateTaskField,
    undoTaskField,
    addTaskTag,
    removeTaskTag,
    setTaskPrio,
    setTaskSize,
    setTaskKind,
    currentUser,
    moveTaskToProject,
    undoTaskProject,
    addComment,
    deleteComment,
    addTaskResult,
    updateTaskResult,
    deleteTaskResult,
    deleteTask,
    addTimeEntry,
    updateTimeEntry,
    deleteTimeEntry,
    users,
    projects,
    tasks,
    allTasks,
    subtasks,
    loadSubtasks,
    createTask,
    moveTask,
    moveTaskToStage,
    undoTaskStage,
    stages,
    addChecklistItem,
    setChecklistItemCompleted,
    deleteChecklistItem,
    updateChecklistItem,
    attachFile,
    isLoadingTask,
  } = useKanbanStore(
    useShallow((s) => ({
      updateTaskField: s.updateTaskField,
      undoTaskField: s.undoTaskField,
      addTaskTag: s.addTaskTag,
      removeTaskTag: s.removeTaskTag,
      setTaskPrio: s.setTaskPrio,
      setTaskSize: s.setTaskSize,
      setTaskKind: s.setTaskKind,
      currentUser: s.currentUser,
      moveTaskToProject: s.moveTaskToProject,
      undoTaskProject: s.undoTaskProject,
      addComment: s.addComment,
      deleteComment: s.deleteComment,
      addTaskResult: s.addTaskResult,
      updateTaskResult: s.updateTaskResult,
      deleteTaskResult: s.deleteTaskResult,
      deleteTask: s.deleteTask,
      addTimeEntry: s.addTimeEntry,
      updateTimeEntry: s.updateTimeEntry,
      deleteTimeEntry: s.deleteTimeEntry,
      users: s.users,
      projects: s.projects,
      tasks: s.tasks,
      allTasks: s.allTasks,
      subtasks: s.subtasks,
      loadSubtasks: s.loadSubtasks,
      createTask: s.createTask,
      moveTask: s.moveTask,
      moveTaskToStage: s.moveTaskToStage,
      undoTaskStage: s.undoTaskStage,
      stages: s.stages,
      addChecklistItem: s.addChecklistItem,
      setChecklistItemCompleted: s.setChecklistItemCompleted,
      deleteChecklistItem: s.deleteChecklistItem,
      updateChecklistItem: s.updateChecklistItem,
      attachFile: s.attachFile,
      isLoadingTask: s.isLoadingTask,
    })),
  );
  const directory = useUserDirectory();
  const locale = dateLocale();

  const router = useRouter();
  const toast = useToast();
  const [comment, setComment] = useState('');
  const [isSendingComment, setIsSendingComment] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);
  const [taskResultText, setTaskResultText] = useState('');
  const [isSendingResult, setIsSendingResult] = useState(false);
  const [resultError, setResultError] = useState<string | null>(null);
  const [editingResultId, setEditingResultId] = useState<string | null>(null);
  const [editingResultText, setEditingResultText] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [showTimeEntry, setShowTimeEntry] = useState(false);
  // Какую запись времени правим: пусто — значит добавляем новую.
  const [editingTimeEntryId, setEditingTimeEntryId] = useState<string | null>(null);
  const [showSubtaskAdd, setShowSubtaskAdd] = useState(false);
  const [showExistingSubtaskPicker, setShowExistingSubtaskPicker] = useState(false);
  const [existingSubtaskQuery, setExistingSubtaskQuery] = useState('');
  const [newSubtaskTitle, setNewSubtaskTitle] = useState('');
  const subtaskCreatingRef = useRef(false);
  const [isCreatingSubtask, setIsCreatingSubtask] = useState(false);
  const [timeHours, setTimeHours] = useState(1);
  const [timeDesc, setTimeDesc] = useState('');
  const isMobile = useIsMobile() === true;
  const [editingField, setEditingField] = useState<string | null>(null);
  // Пока изменение уходит в портал, подложка и Escape модалку не закрывают: blur
  // при клике в подложку отправляет правку, и закрытие на середине её роняло бы.
  const [mutating, setMutating] = useState(0);
  const [editValue, setEditValue] = useState('');
  const [showSubtasks, setShowSubtasks] = useState(true);
  const [showDetails, setShowDetails] = useState(true);
  const [newChecklistItem, setNewChecklistItem] = useState('');
  const [isAttaching, setIsAttaching] = useState(false);
  // Пункт чек-листа, который сейчас переименовывают.
  const [editingChecklistItemId, setEditingChecklistItemId] = useState<string | null>(null);
  const [checklistItemDraft, setChecklistItemDraft] = useState('');
  const [activeChecklistId, setActiveChecklistId] = useState<string | null>(null);
  const [parentQuery, setParentQuery] = useState('');
  const [parentSearchResults, setParentSearchResults] = useState<Bx24Task[]>([]);
  const [existingSubtaskResults, setExistingSubtaskResults] = useState<Bx24Task[]>([]);
  const [projectMembers, setProjectMembers] = useState<{ projectId: string; ids: string[] } | null>(
    null,
  );
  const [membersLoading, setMembersLoading] = useState(false);
  const memberRequest = useRef<{ projectId: string; promise: Promise<void> } | null>(null);
  const projectMemberIds = useMemo(
    () => (projectMembers?.projectId === task.projectId ? projectMembers.ids : []),
    [projectMembers, task.projectId],
  );
  const [actionsVersion, setActionsVersion] = useState(0);
  const [allowedActions, setAllowedActions] = useState<Record<string, boolean> | null>(
    task.actions || knownActions.get(task.id) || null,
  );
  const taskIndex = taskIds?.indexOf(task.id) ?? -1;
  const taskTotal = taskIds?.length ?? 0;
  const canNavigate = taskIndex >= 0 && taskTotal > 1;
  useEffect(() => {
    if (!canNavigate || !onNavigate) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target?.closest(
          'input, textarea, select, [contenteditable="true"], [role="combobox"], [role="listbox"], [role="menu"]',
        ) ||
        document.querySelector('[role="alertdialog"], [role="dialog"][aria-modal="true"]') ||
        mutating
      )
        return;
      if (event.key !== 'j' && event.key !== 'k') return;
      const next = taskIndex + (event.key === 'j' ? 1 : -1);
      if (next < 0 || next >= taskTotal) return;
      event.preventDefault();
      onNavigate(taskIds![next]);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canNavigate, mutating, onNavigate, taskIds, taskIndex, taskTotal]);
  const duplicateNames = useMemo(() => {
    const counts = new Map<string, number>();
    for (const user of users) counts.set(user.name, (counts.get(user.name) || 0) + 1);
    return new Set([...counts].filter(([, count]) => count > 1).map(([name]) => name));
  }, [users]);
  const userLabel = useCallback(
    (user: Bx24User) =>
      duplicateNames.has(user.name) && user.email ? `${user.name} (${user.email})` : user.name,
    [duplicateNames],
  );
  const commentsRef = useRef<HTMLDivElement>(null);
  const commentRef = useRef<HTMLTextAreaElement>(null);
  const titleEditRef = useRef<HTMLButtonElement>(null);
  const descriptionEditRef = useRef<HTMLButtonElement>(null);
  const restoreCommentFocus = useRef(false);
  const cancelledInlineEdit = useRef(false);

  const ensureProjectMembers = useCallback(() => {
    if (!task.projectId || task.projectId === NO_PROJECT_ID) return Promise.resolve();
    if (projectMembers?.projectId === task.projectId) return Promise.resolve();
    if (memberRequest.current?.projectId === task.projectId) return memberRequest.current.promise;
    setMembersLoading(true);
    const promise = fetchProjectMembers(task.projectId)
      .then((members) => {
        if (memberRequest.current?.projectId !== task.projectId) return;
        setProjectMembers({
          projectId: task.projectId,
          ids: (Array.isArray(members) ? members : []).map((member: any) => String(member.USER_ID)),
        });
      })
      .catch(() => {
        if (memberRequest.current?.projectId !== task.projectId) return;
        setProjectMembers({ projectId: task.projectId, ids: [] });
      })
      .finally(() => {
        if (memberRequest.current?.promise === promise) {
          memberRequest.current = null;
          setMembersLoading(false);
        }
      });
    memberRequest.current = { projectId: task.projectId, promise };
    return promise;
  }, [projectMembers, task.projectId]);

  useEffect(() => {
    const element = commentsRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [task.id, task.comments.length]);

  useEffect(() => {
    if (!restoreCommentFocus.current) return;
    restoreCommentFocus.current = false;
    const textarea = commentRef.current;
    textarea?.focus();
    textarea?.setSelectionRange(textarea.value.length, textarea.value.length);
  }, [comment]);

  useEffect(() => {
    const query = parentQuery.trim();
    const shouldSearch = /^\d+$/.test(query) || query.length >= 2;
    if (!shouldSearch) {
      setParentSearchResults([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void searchProjectTasks(task.projectId, query).then((results) => {
        if (!cancelled) setParentSearchResults(results);
      });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [parentQuery, task.projectId]);

  useEffect(() => {
    const query = existingSubtaskQuery.trim();
    const shouldSearch = /^\d+$/.test(query) || query.length >= 2;
    if (!shouldSearch) {
      setExistingSubtaskResults([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void searchProjectTasks(task.projectId, query).then((results) => {
        if (!cancelled) setExistingSubtaskResults(results);
      });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [existingSubtaskQuery, task.projectId]);

  const taskSubtasks = useMemo(() => subtasks[task.id] || [], [subtasks, task.id]);
  // Теги двух видов: штатные поля TAGS (правятся здесь) и #хэштеги из
  // названия/описания (живут в тексте, убираются правкой текста).
  const textTagKeys = useMemo(
    () => new Set(extractTaskTags(task.title, task.description).map(tagKey)),
    [task.title, task.description],
  );
  // Штатные теги (без #) сохраняются целиком; #хэштеги — те, что Битрикс ещё
  // не превратил в штатные. Тег, который есть в тексте, крестиком не убрать:
  // Битрикс вернёт его при следующем сохранении описания.
  // Приоритет и тип теперь поля, а не свободные теги: их не показываем чипами
  // и не даём снять крестиком, иначе одно и то же значение правилось бы двумя путями.
  const isReservedTag = (tag: string) =>
    isServiceSystemTag(tag) || isTaskMetaTag(tag) || isDiscoveryReservedTag(tag);
  const reservedTags = useMemo(() => (task.tags || []).filter(isReservedTag), [task.tags]);
  const isService = reservedTags.some((tag) => isServiceTask([tag]));
  const isRnd = discoveryStatusFromTags(task.tags || []) === 'rnd';
  const visibleDescription = parseRndDescription(task.description).base;
  const hasRndSections = descriptionHasRndSections(task.description || '');
  const inSprint = reservedTags.some((tag) => tagKey(tag).startsWith('sprint:'));
  const ownTags = useMemo(
    () => (task.tags || []).filter((tag) => !tag.startsWith('#') && !isReservedTag(tag)),
    [task.tags],
  );
  const textTags = useMemo(
    () => (task.tags || []).filter((tag) => tag.startsWith('#') && !isReservedTag(tag)),
    [task.tags],
  );
  const isFromText = (tag: string) => textTagKeys.has(tagKey(tag));
  const [tagDraft, setTagDraft] = useState('');
  const [tagSuggestions, setTagSuggestions] = useState<string[] | null>(null);
  const loadTagSuggestions = () => {
    if (tagSuggestions) return;
    setTagSuggestions([]);
    const params = new URLSearchParams(
      task.projectId && task.projectId !== '0' ? { projectId: task.projectId } : {},
    );
    void fetch(`/api/tasks/tags?${params}`)
      .then((response) => (response.ok ? response.json() : { tags: [] }))
      .then((data) =>
        setTagSuggestions(
          (Array.isArray(data.tags) ? data.tags : [])
            .map((item: { tag: string }) => String(item.tag))
            .filter((tag: string) => !tag.startsWith('#') && !isReservedTag(tag)),
        ),
      )
      .catch(() => {});
  };
  const addTag = (raw: string) => {
    const tag = raw.trim().replace(/^#/, '').replace(/,$/, '').trim();
    setTagDraft('');
    if (!tag) return;
    if (isTaskMetaTag(tag)) {
      setFieldError(t('Приоритет и тип меняются полями задачи.'));
      return;
    }
    if (isServiceSystemTag(tag)) {
      setFieldError(t('Служебные теги спринтов и релизов редактируются в своих разделах.'));
      return;
    }
    if (isDiscoveryReservedTag(tag)) {
      setFieldError(t('Служебные теги Discovery, R&D и DoD меняются в панели workflow.'));
      return;
    }
    if ((task.tags || []).some((item) => tagKey(item) === tagKey(tag))) return;
    void changeTag(addTaskTag(task.id, tag));
  };
  const removeTag = (tag: string) => void changeTag(removeTaskTag(task.id, tag));
  const projectStages = useMemo(
    () =>
      stages.filter(
        (stage) => !stage.entityId || String(stage.entityId) === String(task.projectId),
      ),
    [stages, task.projectId],
  );
  const selectedStageId = useMemo(
    () =>
      projectStages.find((stage) => stage.id === task.stageId)?.id ||
      (task.stageId === '0'
        ? projectStages.find((stage) => stage.systemType === 'NEW')?.id || projectStages[0]?.id
        : task.stageId),
    [projectStages, task.stageId],
  );
  const mentionQuery = comment.match(/(?:^|\s)@([^\s]*)$/)?.[1];
  const mentionUsers = useMemo(() => {
    if (mentionQuery === undefined) return [];
    const query = mentionQuery.toLocaleLowerCase('ru');
    return users.filter((user) => user.name.toLocaleLowerCase('ru').includes(query)).slice(0, 5);
  }, [mentionQuery, users]);

  useEffect(() => {
    let cancelled = false;
    // Права на действия приезжают вместе с полной задачей — если она уже в
    // сторе, перечитывать её заново незачем. После смены статуса права в
    // сторе устаревшие, поэтому перечитываем (actionsVersion > 0).
    const fromStore = actionsVersion === 0 ? task.actions : undefined;
    if (fromStore) {
      setAllowedActions(fromStore);
      return;
    }
    void fetchTaskActions(task.id)
      .then((actions) => {
        if (cancelled) return;
        rememberKnownActions(task.id, actions);
        setAllowedActions(actions);
      })
      .catch(() => {
        if (!cancelled) setAllowedActions({});
      });
    return () => {
      cancelled = true;
    };
    // Права зависят от статуса: после «Начать» — «Приостановить», после
    // «Завершить» — «Возобновить». Перечитываем их, когда Битрикс подтвердил
    // смену статуса (actionsVersion), а не на оптимистичной правке: тогда он
    // ещё отдавал права старого статуса, и «Отложить» у задачи в работе
    // падало с «Действие не доступно».
  }, [task.id, actionsVersion]);

  const can = (action: string) =>
    allowedActions
      ? allowedActions[action] === true
      : (USUAL_ACTIONS[task.status] || []).includes(action);
  const personal = useTaskPersonal(task.id, String(currentUser.id));
  // Исполнитель без права править задачу меняет исполнителя только делегированием.
  const delegateOnly = can('delegate') && !can('edit');
  const changeAssignee = async (userId: string) => {
    if (!delegateOnly || !userId) return handleUpdateField('assigneeId', userId);
    try {
      setFieldError(null);
      await delegateTask(task.id, userId);
      await useKanbanStore.getState().loadTaskById(task.id);
      setEditingField(null);
    } catch (error) {
      setFieldError(error instanceof Error ? error.message : t('Не удалось делегировать задачу'));
    }
  };

  const confirm = useConfirm();
  const removeTask = async () => {
    if (isService) return;
    const ok = await confirm({
      title: t('Удалить задачу «{0}»?', task.title),
      description: t('Задача удалится в Битриксе у всех, вернуть её будет нельзя.'),
      confirmLabel: t('Удалить'),
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteTask(task.id);
      onClose();
    } catch (error) {
      setFieldError(error instanceof Error ? error.message : t('Не удалось удалить задачу'));
    }
  };

  const handleUpdateField = async (
    field: string,
    value: any,
    mutation?: () => Promise<TaskFieldUndo | null>,
  ) => {
    if ((field === 'tags' || field === 'status') && isService) {
      setFieldError(t('Служебную задачу спринта редактируют в разделе «Спринты».'));
      return;
    }
    // Пока статус меняется, кнопки статуса прячем: права ещё старые.
    if (field === 'status') setAllowedActions(null);
    setMutating((count) => count + 1);
    try {
      setFieldError(null);
      const undo = mutation ? await mutation() : await updateTaskField(task.id, field, value);
      setEditingField(null);
      if (undo)
        toast({
          title: t('Изменение сохранено'),
          tone: 'success',
          action: {
            label: t('Отменить'),
            onClick: async () => {
              try {
                await undoTaskField(task.id, undo);
                if (field === 'status') setActionsVersion((version) => version + 1);
              } catch (error) {
                toast({
                  title: t('Не удалось отменить'),
                  description: error instanceof Error ? error.message : undefined,
                  tone: 'danger',
                });
              }
            },
          },
        });
    } catch (error) {
      setFieldError(error instanceof Error ? error.message : t('Не удалось сохранить изменения'));
    } finally {
      if (field === 'status') setActionsVersion((version) => version + 1);
      setMutating((count) => count - 1);
    }
  };

  const latestTask = () => {
    const state = useKanbanStore.getState();
    return (
      state.tasks.find((item) => item.id === task.id) ||
      state.allTasks.find((item) => item.id === task.id)
    );
  };
  const undoFailed = (error: unknown) =>
    toast({
      title: t('Не удалось отменить'),
      description: error instanceof Error ? error.message : undefined,
      tone: 'danger',
    });
  const undoable = (title: string, undo: () => unknown) =>
    toast({
      title,
      tone: 'success',
      action: {
        label: t('Отменить'),
        onClick: () => {
          try {
            void Promise.resolve(undo()).catch(undoFailed);
          } catch (error) {
            undoFailed(error);
          }
        },
      },
    });

  const changeTag = async (mutation: Promise<TaskFieldUndo | null>) => {
    setMutating((count) => count + 1);
    try {
      setFieldError(null);
      const undo = await mutation;
      if (undo) undoable(t('Изменение сохранено'), () => undoTaskField(task.id, undo));
    } catch (error) {
      setFieldError(error instanceof Error ? error.message : t('Не удалось сохранить изменения'));
    } finally {
      setMutating((count) => count - 1);
    }
  };

  const handleStartTask = async () => {
    await handleUpdateField('status', 'in_progress');
  };

  // Перенос в другой проект — правка поля, а не переход: раньше карточка
  // закрывалась и открывалась доска нового проекта, и человек терял место,
  // где работал. Теперь остаёмся здесь, а в проект ведёт кнопка в тосте.
  const handleMoveProject = async (projectId: string) => {
    if (isService) {
      setFieldError(t('Служебную задачу спринта нельзя переносить между проектами.'));
      return;
    }
    // Псевдо-проект «Без проекта» — это GROUP_ID = 0, отдельной сущности нет.
    const isNoProject = projectId === 'none' || projectId === NO_PROJECT_ID;
    const projectName = isNoProject
      ? t(NO_PROJECT_NAME)
      : projects.find((project) => project.id === projectId)?.name || t('проект');
    const targetId = isNoProject ? NO_PROJECT_ID : projectId;
    try {
      // Перенос проекта не должен менять состав спринта за спиной: историю
      // membership делает экран спринтов, а общий прокси такие правки запрещает.
      if (inSprint) {
        setFieldError(t('Сначала перенесите задачу в бэклог в разделе «Спринты».'));
        return;
      }
      const undo = await moveTaskToProject(task.id, targetId);
      toast({
        title: t('Задача перенесена в «{0}»', projectName),
        tone: 'success',
        action: undo
          ? {
              label: t('Отменить'),
              onClick: () =>
                undoTaskProject(task.id, undo).catch((error) =>
                  toast({
                    title: t('Не удалось отменить'),
                    description: error instanceof Error ? error.message : undefined,
                    tone: 'danger',
                  }),
                ),
            }
          : undefined,
      });
    } catch (error) {
      setFieldError(error instanceof Error ? error.message : t('Не удалось перенести задачу'));
      return;
    }
  };

  const handleAddComment = async () => {
    const text = comment.trim();
    if (!text || isSendingComment) return;

    setComment('');
    setCommentError(null);
    setIsSendingComment(true);
    try {
      await addMentionedAsAuditors(text);
    } catch (error) {
      // Без доступа к задаче упомянутый получил бы уведомление, но открыть её не смог бы:
      // комментарий не отправляем, текст остаётся в поле.
      setComment((current) => current || text);
      setCommentError(
        error instanceof Error && error.message
          ? t('Не удалось добавить упомянутых в наблюдатели: {0}', error.message)
          : t('Не удалось добавить упомянутых в наблюдатели. Попробуйте ещё раз.'),
      );
      setIsSendingComment(false);
      return;
    }
    try {
      const saved = await addComment(task.id, text);
      if (saved)
        toast({
          title: t('Комментарий добавлен'),
          tone: 'success',
          action: {
            label: t('Отменить'),
            onClick: () => {
              const current = latestTask()?.comments.find((item) => item.id === saved.id);
              if (!current || current.text !== text) {
                undoFailed(new Error(t('Задача изменилась, отмена не применена')));
                return;
              }
              void deleteComment(task.id, saved.id).catch(undoFailed);
            },
          },
        });
    } catch {
      setComment((current) => current || text);
      setCommentError(t('Не удалось отправить комментарий. Попробуйте ещё раз.'));
    } finally {
      setIsSendingComment(false);
    }
  };

  // Упомянутый, которого нет в задаче, сначала становится наблюдателем, а потом уже видит
  // комментарий: иначе уведомление ведёт в задачу, к которой у него нет доступа.
  const addMentionedAsAuditors = async (text: string) => {
    const mentioned = [...text.matchAll(/\[USER=(\d+)\]/gi)].map((match) => match[1]);
    const members = (from: {
      creatorId?: string;
      assigneeId?: string;
      responsibleId?: string;
      accompliceIds?: string[];
      auditorIds?: string[];
    }) =>
      new Set(
        [
          from.creatorId,
          from.assigneeId,
          from.responsibleId,
          ...(from.accompliceIds || []),
          ...(from.auditorIds || []),
        ]
          .filter(Boolean)
          .map(String),
      );
    if (!mentioned.some((id) => !members(task).has(id))) return;
    // Наблюдатели в портале пишутся целым списком: берём свежий из портала, чтобы не
    // стереть тех, кого добавили после открытия карточки.
    const fresh = await fetchTaskById(task.id);
    const inTask = members(fresh);
    const missing = [...new Set(mentioned.filter((id) => !inTask.has(id)))];
    if (!missing.length) return;
    await updateTaskField(task.id, 'auditorIds', [
      ...(fresh.auditorIds || []).map(String),
      ...missing,
    ]);
  };

  const handleAddResult = async () => {
    const text = taskResultText.trim();
    if (!text || isSendingResult) return;

    setTaskResultText('');
    setResultError(null);
    setIsSendingResult(true);
    try {
      const undo = await addTaskResult(task.id, text);
      undoable(t('Результат добавлен'), () => {
        const current = latestTask()?.results?.find((item) => item.id === undo.entityId);
        if (!current || current.text !== text)
          throw new Error(t('Задача изменилась, отмена не применена'));
        return deleteTaskResult(task.id, undo.entityId);
      });
    } catch {
      setTaskResultText((current) => current || text);
      setResultError(t('Не удалось сохранить результат. Попробуйте ещё раз.'));
    } finally {
      setIsSendingResult(false);
    }
  };

  const handleUpdateResult = async (resultId: string) => {
    const text = editingResultText.trim();
    if (!text) return;
    setEditingResultId(null);
    try {
      const undo = await updateTaskResult(task.id, resultId, text);
      undoable(t('Результат изменён'), () => {
        const current = latestTask()?.results?.find((item) => item.id === resultId);
        if (!current || current.text !== text)
          throw new Error(t('Задача изменилась, отмена не применена'));
        return updateTaskResult(task.id, resultId, undo.before!.text);
      });
    } catch {
      toast({ title: t('Не удалось изменить результат'), tone: 'danger' });
    }
  };

  const handleDeleteResult = async (resultId: string) => {
    try {
      await deleteTaskResult(task.id, resultId);
      toast({ title: t('Результат удалён'), tone: 'success' });
    } catch {
      toast({ title: t('Не удалось удалить результат'), tone: 'danger' });
    }
  };

  const handleAddTime = async () => {
    if (timeHours <= 0) return;
    try {
      if (editingTimeEntryId) {
        const undo = await updateTimeEntry(task.id, editingTimeEntryId, timeHours, timeDesc);
        undoable(t('Время изменено'), () => {
          const current = latestTask()?.timeEntries.find((item) => item.id === editingTimeEntryId);
          if (!current || current.hours !== timeHours || current.description !== timeDesc)
            throw new Error(t('Задача изменилась, отмена не применена'));
          return updateTimeEntry(
            task.id,
            editingTimeEntryId,
            undo.before!.hours,
            undo.before!.description,
          );
        });
      } else {
        const undo = await addTimeEntry(task.id, timeHours, timeDesc);
        if (undo)
          undoable(t('Время записано'), () => {
            const current = latestTask()?.timeEntries.find((item) => item.id === undo.entityId);
            if (!current || current.hours !== timeHours || current.description !== timeDesc)
              throw new Error(t('Задача изменилась, отмена не применена'));
            return deleteTimeEntry(task.id, undo.entityId);
          });
      }
      setEditingTimeEntryId(null);
      setTimeHours(1);
      setTimeDesc('');
      setShowTimeEntry(false);
    } catch (error) {
      toast({
        title: editingTimeEntryId
          ? t('Не удалось изменить запись времени')
          : t('Не удалось записать время'),
        description: error instanceof Error ? error.message : undefined,
        tone: 'danger',
      });
    }
  };

  const handleDeleteTime = async (entryId: string) => {
    try {
      await deleteTimeEntry(task.id, entryId);
      toast({ title: t('Запись времени удалена'), tone: 'success' });
    } catch (error) {
      toast({
        title: t('Не удалось удалить запись времени'),
        description: error instanceof Error ? error.message : undefined,
        tone: 'danger',
      });
    }
  };

  const handleAttachFile = async (file: File | undefined) => {
    if (!file) return;
    setIsAttaching(true);
    try {
      await attachFile(task.id, file);
    } catch (error) {
      toast({
        title: t('Не удалось прикрепить файл'),
        description: error instanceof Error ? error.message : undefined,
        tone: 'danger',
      });
    } finally {
      setIsAttaching(false);
    }
  };

  const commitChecklistItemRename = async (itemId: string) => {
    const title = checklistItemDraft.trim();
    setEditingChecklistItemId(null);
    setChecklistItemDraft('');
    if (!title) return;
    try {
      const undo = await updateChecklistItem(task.id, itemId, title);
      undoable(t('Пункт чек-листа изменён'), () => {
        const current = latestTask()?.checklist?.find((item) => item.id === itemId);
        if (!current || current.title !== title)
          throw new Error(t('Задача изменилась, отмена не применена'));
        return updateChecklistItem(task.id, itemId, undo.before!.title);
      });
    } catch (error) {
      toast({
        title: t('Не удалось переименовать пункт'),
        description: error instanceof Error ? error.message : undefined,
        tone: 'danger',
      });
    }
  };

  const handleAddChecklistItem = async (parentId = activeChecklistId) => {
    const title = newChecklistItem.trim();
    if (!title) return;
    try {
      const undo = await addChecklistItem(task.id, title, parentId || undefined);
      setNewChecklistItem('');
      if (undo)
        undoable(t('Пункт чек-листа добавлен'), () => {
          const current = latestTask()?.checklist?.find((item) => item.id === undo.entityId);
          if (!current || current.title !== title)
            throw new Error(t('Задача изменилась, отмена не применена'));
          return deleteChecklistItem(task.id, undo.entityId);
        });
    } catch (error) {
      toast({
        title: t('Не удалось добавить пункт чек-листа'),
        description: error instanceof Error ? error.message : undefined,
        tone: 'danger',
      });
    }
  };

  const handleToggleChecklistItem = async (itemId: string, completed: boolean) => {
    try {
      const undo = await setChecklistItemCompleted(task.id, itemId, completed);
      undoable(t('Пункт чек-листа изменён'), () => {
        const current = latestTask()?.checklist?.find((item) => item.id === itemId);
        if (!current || current.completed !== completed)
          throw new Error(t('Задача изменилась, отмена не применена'));
        return setChecklistItemCompleted(task.id, itemId, undo.before!.completed);
      });
    } catch (error) {
      toast({
        title: t('Не удалось изменить пункт чек-листа'),
        description: error instanceof Error ? error.message : undefined,
        tone: 'danger',
      });
    }
  };

  const handleDeleteChecklistItem = async (itemId: string) => {
    try {
      await deleteChecklistItem(task.id, itemId);
      toast({ title: t('Пункт чек-листа удалён'), tone: 'success' });
    } catch (error) {
      toast({
        title: t('Не удалось удалить пункт чек-листа'),
        description: error instanceof Error ? error.message : undefined,
        tone: 'danger',
      });
    }
  };

  const handleAddSubtask = async () => {
    const title = newSubtaskTitle.trim();
    if (!title || subtaskCreatingRef.current) return;
    // Ref закрывает окно между событием и ререндером, state отключает кнопку.
    subtaskCreatingRef.current = true;
    setIsCreatingSubtask(true);
    // Битрикс не создаёт задачу без исполнителя, а без проекта подзадача
    // уехала бы в текущий выбранный проект, а не в проект родителя.
    try {
      const parentDiscovery = discoveryStatusFromTags(task.tags || []);
      const discoveryTag = DISCOVERY_STAGES.find((stage) => stage.id === parentDiscovery)?.tag;
      await createTask({
        title,
        parentId: task.id,
        projectId: task.projectId && task.projectId !== '0' ? task.projectId : undefined,
        responsibleId: task.assigneeId || currentUser.id,
        tags: discoveryTag ? [discoveryTag] : undefined,
        skipDiscovery: !parentDiscovery,
      });
      setNewSubtaskTitle('');
      setShowSubtaskAdd(false);
      void loadSubtasks(task.id);
    } catch (error) {
      setFieldError(error instanceof Error ? error.message : t('Не удалось создать подзадачу'));
    } finally {
      subtaskCreatingRef.current = false;
      setIsCreatingSubtask(false);
    }
  };

  const handleAttachExistingSubtask = async (subtaskId: string) => {
    await updateTaskField(subtaskId, 'parentId', task.id);
    setExistingSubtaskQuery('');
    setShowExistingSubtaskPicker(false);
    await loadSubtasks(task.id);
  };

  const formatDate = (dateStr: string) => (dateStr ? formatBitrixDateTime(dateStr) : '');

  // Приоритет один: тег P1..P3, как на доске и в списках. Стандартный приоритет
  // Битрикса (низкий, обычный, высокий) в интерфейсе больше не показываем.
  const prioOptions = useMemo(
    () => [{ value: '', label: '—' }, ...TASK_PRIOS.map((value) => ({ value, label: value }))],
    [locale],
  );
  const kindOptions = useMemo(
    () => [
      { value: '', label: '—' },
      ...TASK_KINDS.map((value) => ({ value, label: t(KIND_LABELS[value]) })),
    ],
    [locale],
  );

  const isOverdue = task.dueDate && new Date(task.dueDate) < new Date() && task.status !== 'done';
  const subtasksPanelId = `task-subtasks-${task.id}`;
  const detailsPanelId = `task-details-${task.id}`;
  const timePanelId = `task-time-${task.id}`;

  const projectOptions = useMemo(
    () => [
      { value: 'none', label: t('Без проекта') },
      ...projects
        // Архивный проект в список переноса не предлагаем, но текущий
        // оставляем: иначе у задачи архивного проекта поле пустое.
        .filter((project) => !project.isArchived || project.id === task.projectId)
        .map((project) => ({ value: project.id, label: project.name })),
    ],
    [projects, task.projectId, locale],
  );

  const assigneeOptions = useMemo(
    () => [
      { value: 'unassigned', label: '—' },
      ...users.map((user) => ({ value: user.id, label: userLabel(user) })),
    ],
    [users, userLabel, locale],
  );

  const memberUsers = useMemo(
    () => users.filter((user) => projectMemberIds.includes(user.id)),
    [users, projectMemberIds],
  );

  return (
    <>
      <Modal
        open
        onClose={onClose}
        title={task.title}
        closeLabel={t('Закрыть задачу')}
        size="xl"
        closeSticky
        closeOnBackdrop={!mutating}
        closeOnEscape={!mutating}
        presentation="panel"
        className="max-w-5xl"
      >
        {fieldError && (
          <div className="mb-3">
            <Notice tone="danger">{fieldError}</Notice>
          </div>
        )}
        {/* На телефоне кнопки статуса и фаза не влезали в строку и растягивали
            карточку вширь, поэтому переносим их. Крестик остаётся в правом верхнем
            углу карточки и не участвует в переносах этой строки.
            Отрицательный top равен паддингу окна: при top-0 шапка липла под паддингом,
            и над ней в щель просвечивал прокручиваемый текст. */}
        <div className="mb-4 flex flex-wrap items-center gap-2 border-b border-line px-0 py-2 sm:sticky sm:-top-8 sm:z-10 sm:-mx-8 sm:bg-canvas sm:px-8">
          <span className="text-whisper text-ink-faint">#{task.id}</span>
          <Badge tone={statusTone(task.status)} className="max-sm:hidden">
            {STATUS_LABELS[task.status] || task.status}
          </Badge>
          <div
            className={`flex shrink-0 flex-wrap items-center gap-1 max-md:order-3 ${allowedActions ? '' : 'opacity-50'}`}
            inert={!allowedActions || isService || isRnd}
            aria-busy={!allowedActions || isService || isRnd || undefined}
          >
            {/* Отложенную Битрикс не «стартует», а возвращает в «Новая» (renew)
                или завершает: раньше тут ждали start, и шапка была пустой. */}
            {task.status === 'deferred' && (
              <>
                {can('renew') && (
                  <Button size="sm" onClick={() => void handleUpdateField('status', 'new')}>
                    {t('Возобновить')}
                  </Button>
                )}
                {can('complete') && (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="max-sm:hidden"
                    onClick={() => void handleUpdateField('status', 'done')}
                  >
                    {t('Завершить')}
                  </Button>
                )}
              </>
            )}
            {task.status === 'new' && (
              <>
                {can('start') && (
                  <Button
                    size="sm"
                    className="max-sm:hidden"
                    onClick={() => void handleStartTask()}
                  >
                    {t('Начать')}
                  </Button>
                )}
                {task.status === 'new' && can('defer') && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleUpdateField('status', 'deferred')}
                  >
                    {t('Отложить')}
                  </Button>
                )}
                {/* Битрикс закрывает и «Новую» минуя «В работе»: права берём из него же. */}
                {can('complete') && (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="max-sm:hidden"
                    onClick={() => void handleUpdateField('status', 'done')}
                  >
                    {t('Завершить')}
                  </Button>
                )}
              </>
            )}
            {task.status === 'in_progress' && (
              <>
                {can('pause') && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleUpdateField('status', 'new')}
                  >
                    {t('Приостановить')}
                  </Button>
                )}
                {can('defer') && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleUpdateField('status', 'deferred')}
                  >
                    {t('Отложить')}
                  </Button>
                )}
                {can('complete') && (
                  <Button
                    size="sm"
                    className="max-sm:hidden"
                    onClick={() => void handleUpdateField('status', 'done')}
                  >
                    {t('Завершить')}
                  </Button>
                )}
              </>
            )}
            {task.status === 'testing' && (
              <>
                {can('approve') && (
                  <Button
                    size="sm"
                    className="max-sm:hidden"
                    onClick={() => void handleUpdateField('status', 'done')}
                  >
                    {t('Принять')}
                  </Button>
                )}
                {can('disapprove') && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleUpdateField('status', 'new')}
                  >
                    {t('Вернуть на доработку')}
                  </Button>
                )}
                {can('defer') && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleUpdateField('status', 'deferred')}
                  >
                    {t('Отложить')}
                  </Button>
                )}
                {can('complete') && !can('approve') && (
                  <Button
                    size="sm"
                    className="max-sm:hidden"
                    onClick={() => void handleUpdateField('status', 'done')}
                  >
                    {t('Завершить')}
                  </Button>
                )}
              </>
            )}
            {task.status === 'done' && can('renew') && (
              <Button size="sm" onClick={() => void handleUpdateField('status', 'new')}>
                {t('Возобновить')}
              </Button>
            )}
          </div>
          {projectStages.length > 0 && (
            <SelectField
              aria-label={t('Фаза задачи')}
              variant="boxed"
              size="sm"
              className="w-40 max-md:order-0 max-md:w-36"
              value={selectedStageId ?? ''}
              disabled={isService}
              onChange={(event) => {
                const stageId = event.target.value;
                if (!stageId) return;
                setMutating((count) => count + 1);
                void moveTaskToStage(task.id, stageId)
                  .then((undo) => {
                    if (undo)
                      toast({
                        title: t('Фаза изменена'),
                        tone: 'success',
                        action: {
                          label: t('Отменить'),
                          onClick: () =>
                            undoTaskStage(task.id, undo).catch((error) =>
                              toast({
                                title: t('Не удалось отменить'),
                                description: error instanceof Error ? error.message : undefined,
                                tone: 'danger',
                              }),
                            ),
                        },
                      });
                  })
                  .catch((error) =>
                    setFieldError(
                      error instanceof Error ? error.message : t('Фаза не сохранилась'),
                    ),
                  )
                  .finally(() => setMutating((count) => count - 1));
              }}
              options={projectStages.map((stage) => ({ value: stage.id, label: stage.name }))}
            />
          )}
          <div className="ml-auto flex shrink-0 flex-nowrap items-center gap-1 max-md:order-2 max-md:gap-2">
            {canNavigate && (
              <div className="flex items-center gap-2 max-sm:order-1">
                <span className="text-xs text-ink-faint">
                  {t('{0} из {1}', taskIndex + 1, taskTotal)}
                </span>
                <div className="flex items-center gap-1">
                  <IconButton
                    label={t('Предыдущая задача')}
                    variant="ghost"
                    size="sm"
                    disabled={taskIndex <= 0}
                    onClick={() => onNavigate?.(taskIds![taskIndex - 1])}
                  >
                    <ChevronLeft size={16} strokeWidth={1.7} />
                  </IconButton>
                  <IconButton
                    label={t('Следующая задача')}
                    variant="ghost"
                    size="sm"
                    disabled={taskIndex >= taskTotal - 1}
                    onClick={() => onNavigate?.(taskIds![taskIndex + 1])}
                  >
                    <ChevronRight size={16} strokeWidth={1.7} />
                  </IconButton>
                </div>
              </div>
            )}
            <FavoriteButton taskId={task.id} state={personal} />
            {/* Заголовок окна — имя задачи: править его можно только здесь,
                поэтому кнопка-карандаш стоит рядом с ним. */}
            <IconButton
              label={t('Изменить название')}
              variant="ghost"
              size="sm"
              ref={titleEditRef}
              onClick={() => {
                cancelledInlineEdit.current = false;
                setEditingField('title');
                setEditValue(task.title);
              }}
            >
              <Pencil size={14} strokeWidth={1.7} />
            </IconButton>
            <TaskActionsMenu
              taskId={task.id}
              state={personal}
              onWatchChange={() => void useKanbanStore.getState().loadTaskById(task.id)}
              onDelegate={can('delegate') ? () => setEditingField('assigneeId') : undefined}
              onRemove={!isService && can('remove') ? () => void removeTask() : undefined}
            />
          </div>
        </div>

        {editingField === 'title' && (
          <div className="mb-3">
            <TextField
              variant="boxed"
              size="lg"
              autoFocus
              value={editValue}
              onChange={(event) => setEditValue(event.target.value)}
              onBlur={() => {
                if (cancelledInlineEdit.current) return;
                void handleUpdateField('title', editValue);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  event.stopPropagation();
                  cancelledInlineEdit.current = true;
                  setEditingField(null);
                  setEditValue('');
                  window.requestAnimationFrame(() => titleEditRef.current?.focus());
                  return;
                }
                if (event.key === 'Enter') void handleUpdateField('title', editValue);
              }}
              aria-label={t('Название задачи')}
            />
          </div>
        )}

        {/* Сегмент статуса на телефоне: те же переходы, что кнопками выше,
            но одним касанием по нужной стадии. Доступность сегментов
            считается по тем же действиям Битрикса, что и кнопки. */}
        {isMobile && !isService && !isRnd && (
          <div className="mb-4 sm:hidden">
            <SegmentedControl
              label={t('Статус задачи')}
              size="md"
              wrap
              full
              className="[&_button]:px-1.5 [&_button]:leading-tight"
              value={task.status}
              disabled={!allowedActions}
              options={[
                {
                  value: 'new',
                  label: STATUS_LABELS.new,
                  disabled: !(can('renew') || can('pause') || can('disapprove')),
                },
                {
                  value: 'in_progress',
                  label: STATUS_LABELS.in_progress,
                  disabled: !can('start'),
                },
                {
                  value: 'testing',
                  label: STATUS_LABELS.testing,
                  disabled: task.status !== 'in_progress',
                },
                {
                  value: 'done',
                  label: STATUS_LABELS.done,
                  disabled: !(can('complete') || can('approve')),
                },
              ]}
              onChange={(value) => {
                if (value === 'in_progress') void handleStartTask();
                else void handleUpdateField('status', value);
              }}
            />
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {/* Main */}
          <div className="min-w-0 space-y-4 max-md:contents max-md:space-y-0 md:col-span-2">
            {/* Description */}
            <div className="max-md:order-2">
              {isRnd ? (
                // У задачи R&D описание это её поля: в трети окна «Деталей» они не читались.
                // Текст вне секций остаётся от задачи до перевода в R&D и дублирует поля,
                // поэтому он свёрнут, но не теряется.
                <>
                  <RndTaskFields task={task} />
                  {visibleDescription && (
                    <details className="mt-3 rounded-ui bg-surface-2">
                      <summary className="cursor-pointer px-3 py-2 text-whisper font-bold uppercase tracking-widest text-ink-faint">
                        {t('Исходное описание')}
                      </summary>
                      <div className="px-3 pb-3 text-sm text-ink">
                        <BitrixText text={visibleDescription} />
                      </div>
                    </details>
                  )}
                </>
              ) : (
                <>
                  <h3 className="mb-2 text-whisper font-bold uppercase tracking-widest text-ink-faint">
                    {t('Описание')}
                  </h3>
                  {editingField === 'description' && !hasRndSections ? (
                    <>
                      <TextArea
                        variant="boxed"
                        rows={3}
                        autoFocus
                        value={editValue}
                        onChange={(event) => setEditValue(event.target.value)}
                        onBlur={() => {
                          if (cancelledInlineEdit.current) return;
                          void handleUpdateField('description', editValue);
                        }}
                        onKeyDown={(event) => {
                          if (event.key !== 'Escape') return;
                          event.preventDefault();
                          event.stopPropagation();
                          cancelledInlineEdit.current = true;
                          setEditingField(null);
                          setEditValue('');
                          window.requestAnimationFrame(() => descriptionEditRef.current?.focus());
                        }}
                        aria-label={t('Описание задачи')}
                      />
                      <MarkupPreview text={editValue} />
                    </>
                  ) : (
                    <div className="relative min-h-[50px] rounded-ui bg-surface-2 p-3 text-sm text-ink">
                      <div className="relative [&_a]:relative [&_a]:z-10">
                        {visibleDescription ? (
                          <BitrixText text={visibleDescription} />
                        ) : (
                          <span className="text-ink-faint">{t('Добавить описание…')}</span>
                        )}
                      </div>
                      {!hasRndSections && (
                        <button
                          type="button"
                          ref={descriptionEditRef}
                          aria-label={`${t('Изменить')}: ${t('Описание')}`}
                          className="absolute inset-0 cursor-pointer rounded-ui focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                          onClick={() => {
                            cancelledInlineEdit.current = false;
                            setEditingField('description');
                            setEditValue(task.description);
                          }}
                        />
                      )}
                    </div>
                  )}
                </>
              )}
              {/* Вложения описания кликабельны и вне режима редактирования */}
              <FileAttachments files={task.attachments} attached />
              <div className="mt-2 flex items-center gap-2">
                <label
                  className={`inline-flex cursor-pointer items-center gap-2 rounded-ui border border-line px-3 py-1.5 text-xs text-ink-soft transition-colors hover:text-ink focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ink ${
                    isAttaching ? 'pointer-events-none opacity-60' : ''
                  }`}
                >
                  <Paperclip size={14} strokeWidth={1.7} className="text-ink-faint" />
                  {isAttaching ? t('Прикрепляем…') : t('Прикрепить файл')}
                  <input
                    type="file"
                    className="sr-only"
                    aria-label={t('Прикрепить файл к задаче')}
                    disabled={isAttaching}
                    onChange={(event) => {
                      void handleAttachFile(event.target.files?.[0]);
                      event.target.value = '';
                    }}
                  />
                </label>
              </div>
            </div>

            {isService ? (
              <Notice>
                {t(
                  'Это служебная задача спринта. Её теги и удаление управляются в разделе «Спринты».',
                )}
              </Notice>
            ) : (
              <div className="max-md:order-3">
                <h3 className="mb-2 text-whisper font-bold uppercase tracking-widest text-ink-faint">
                  {t('Теги')}
                </h3>
                <div className="flex flex-wrap items-center gap-1.5">
                  {ownTags.map((tag) =>
                    isFromText(tag) ? (
                      <Chip
                        key={tag}
                        size="md"
                        title={t('Из названия или описания: убирается правкой текста')}
                      >
                        {tag}
                      </Chip>
                    ) : (
                      <Chip
                        key={tag}
                        size="md"
                        removable
                        removeLabel={t('Убрать тег {0}', tag)}
                        onRemove={() => void removeTag(tag)}
                      >
                        {tag}
                      </Chip>
                    ),
                  )}
                  {textTags.map((tag) => (
                    <Chip
                      key={tag}
                      size="md"
                      title={t('Хэштег из названия или описания: убирается правкой текста')}
                    >
                      {tag}
                    </Chip>
                  ))}
                  <TextField
                    size="sm"
                    className="w-36"
                    value={tagDraft}
                    onChange={(event) => {
                      const value = event.target.value;
                      if (value.endsWith(',')) addTag(value);
                      else setTagDraft(value);
                    }}
                    onFocus={loadTagSuggestions}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        addTag(tagDraft);
                      }
                    }}
                    onBlur={() => tagDraft.trim() && addTag(tagDraft)}
                    list={`task-tags-${task.id}`}
                    placeholder={t('Добавить тег…')}
                    aria-label={t('Добавить тег')}
                  />
                  <datalist id={`task-tags-${task.id}`}>
                    {(tagSuggestions || [])
                      .filter((tag) => !ownTags.includes(tag))
                      .map((tag) => (
                        <option key={tag} value={tag} />
                      ))}
                  </datalist>
                </div>
              </div>
            )}

            {/* Subtasks - Collapsible */}
            <Card padding="none" className="overflow-hidden max-md:order-4">
              <Button
                onClick={() => setShowSubtasks(!showSubtasks)}
                variant="quiet"
                size="sm"
                aria-expanded={showSubtasks}
                aria-controls={showSubtasks ? subtasksPanelId : undefined}
                className="h-auto w-full justify-start gap-2 px-4 py-3"
                icon={<CheckSquare size={14} strokeWidth={1.7} className="text-ink-faint" />}
                trailing={
                  showSubtasks ? (
                    <ChevronUp size={14} strokeWidth={1.7} className="text-ink-faint" />
                  ) : (
                    <ChevronDown size={14} strokeWidth={1.7} className="text-ink-faint" />
                  )
                }
              >
                {t('Подзадачи (')}
                {taskSubtasks.length})
              </Button>

              {showSubtasks && (
                <div id={subtasksPanelId} className="space-y-2 p-3">
                  {taskSubtasks.map((sub) => (
                    <div
                      key={sub.id}
                      className="flex items-center gap-3 rounded-ui bg-surface-2 p-2"
                    >
                      <GripVertical size={14} strokeWidth={1.7} className="text-ink-faint" />
                      <Checkbox
                        checked={sub.status === 'done'}
                        onChange={() =>
                          void moveTask(sub.id, sub.status === 'done' ? 'new' : 'done')
                        }
                        ariaLabel={
                          sub.status === 'done'
                            ? t('Вернуть подзадачу в работу')
                            : t('Завершить подзадачу')
                        }
                      />
                      <span
                        className={`flex-1 text-sm ${
                          sub.status === 'done' ? 'text-ink-faint line-through' : 'text-ink'
                        }`}
                      >
                        {sub.title}
                      </span>
                      <span className="text-whisper text-ink-faint">#{sub.id}</span>
                    </div>
                  ))}

                  {showSubtaskAdd ? (
                    <div className="flex items-center gap-2 rounded-ui bg-surface-2 p-2">
                      <Square size={16} strokeWidth={1.7} className="text-ink-faint" />
                      <TextField
                        variant="underline"
                        size="sm"
                        className="flex-1"
                        value={newSubtaskTitle}
                        onChange={(event) => setNewSubtaskTitle(event.target.value)}
                        placeholder={t('Название подзадачи…')}
                        aria-label={t('Название подзадачи')}
                        autoFocus
                        onKeyDown={(event) => {
                          if (event.key !== 'Enter') return;
                          event.preventDefault();
                          if (!isCreatingSubtask) void handleAddSubtask();
                        }}
                      />
                      <IconButton
                        label={t('Добавить подзадачу')}
                        variant="ghost"
                        size="sm"
                        disabled={!newSubtaskTitle.trim() || isCreatingSubtask}
                        onClick={() => void handleAddSubtask()}
                      >
                        <Plus size={14} strokeWidth={1.7} />
                      </IconButton>
                      <IconButton
                        label={t('Отменить')}
                        variant="ghost"
                        size="sm"
                        onClick={() => setShowSubtaskAdd(false)}
                      >
                        <X size={14} strokeWidth={1.7} />
                      </IconButton>
                    </div>
                  ) : showExistingSubtaskPicker ? (
                    <div className="relative rounded-ui bg-surface-2 p-2">
                      <TextField
                        variant="underline"
                        size="sm"
                        value={existingSubtaskQuery}
                        onChange={(event) => setExistingSubtaskQuery(event.target.value)}
                        placeholder={t('Найти существующую задачу…')}
                        aria-label={t('Найти существующую задачу')}
                        autoFocus
                      />
                      {existingSubtaskQuery && (
                        <div className="mt-2 max-h-40 overflow-y-auto rounded-ui border border-line bg-canvas p-1">
                          {existingSubtaskResults
                            .filter(
                              (candidate) =>
                                candidate.id !== task.id &&
                                candidate.id !== task.parentId &&
                                candidate.parentId !== task.id,
                            )
                            .slice(0, 10)
                            .map((candidate) => (
                              <Button
                                key={candidate.id}
                                variant="quiet"
                                size="sm"
                                className="h-auto w-full justify-start px-2 py-1.5 text-left"
                                onClick={() => void handleAttachExistingSubtask(candidate.id)}
                              >
                                #{candidate.id}, {candidate.title}
                              </Button>
                            ))}
                        </div>
                      )}
                      <Button
                        onClick={() => {
                          setExistingSubtaskQuery('');
                          setShowExistingSubtaskPicker(false);
                        }}
                        variant="quiet"
                        size="sm"
                        className="mt-1 h-auto w-full justify-start text-xs"
                      >
                        {t('Отмена')}
                      </Button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        onClick={() => setShowExistingSubtaskPicker(true)}
                        variant="secondary"
                        size="sm"
                        className="flex-1"
                        icon={<Plus size={14} strokeWidth={1.7} />}
                      >
                        {t('Выбрать существующую')}
                      </Button>
                      <Button
                        onClick={() => setShowSubtaskAdd(true)}
                        variant="quiet"
                        size="sm"
                        className="flex-1"
                        icon={<Plus size={14} strokeWidth={1.7} />}
                      >
                        {t('Создать новую')}
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </Card>

            <Card padding="none" className="overflow-hidden max-md:order-5">
              <div className="flex items-center justify-between gap-2 border-b border-line bg-surface-2 px-4 py-2">
                <h3 className="flex items-center gap-2 text-sm font-bold text-ink">
                  <CheckSquare size={14} strokeWidth={1.7} className="text-ink-faint" />
                  {t('Чек-лист (')}
                  {task.checklist?.filter((item) => item.completed).length || 0}/
                  {task.checklist?.length || 0})
                </h3>
              </div>
              <div className="space-y-3 p-3">
                {task.checklist
                  ?.filter((item) => item.parentId === '0')
                  .map((list) => (
                    <div key={list.id} className="rounded-ui border border-line bg-surface-2 p-2">
                      <div className="px-1 text-sm font-bold text-ink">{list.title}</div>
                      {task.checklist
                        ?.filter((item) => item.parentId === list.id)
                        .map((item) => (
                          <div
                            key={item.id}
                            className="flex items-center gap-2 rounded-ui px-1 py-1 hover:bg-surface"
                          >
                            <Checkbox
                              checked={item.completed}
                              ariaLabel={
                                item.completed
                                  ? t('Отметить незавершённым')
                                  : t('Отметить выполненным')
                              }
                              onChange={() =>
                                void handleToggleChecklistItem(item.id, !item.completed)
                              }
                            />
                            {editingChecklistItemId === item.id ? (
                              <TextField
                                variant="underline"
                                size="sm"
                                autoFocus
                                className="min-w-0 flex-1"
                                value={checklistItemDraft}
                                aria-label={t('Название пункта чек-листа')}
                                onChange={(event) => setChecklistItemDraft(event.target.value)}
                                onBlur={() => {
                                  if (cancelledInlineEdit.current) return;
                                  void commitChecklistItemRename(item.id);
                                }}
                                onKeyDown={(event) => {
                                  if (event.key === 'Escape') {
                                    event.preventDefault();
                                    event.stopPropagation();
                                    cancelledInlineEdit.current = true;
                                    const row = event.currentTarget.parentElement;
                                    setEditingChecklistItemId(null);
                                    setChecklistItemDraft('');
                                    window.requestAnimationFrame(() =>
                                      row
                                        ?.querySelector<HTMLButtonElement>(
                                          '[data-checklist-rename]',
                                        )
                                        ?.focus(),
                                    );
                                    return;
                                  }
                                  if (event.key === 'Enter')
                                    void commitChecklistItemRename(item.id);
                                }}
                              />
                            ) : (
                              <button
                                type="button"
                                data-checklist-rename
                                title={t('Переименовать пункт')}
                                className={`min-w-0 flex-1 text-left text-sm ${
                                  item.completed ? 'text-ink-faint line-through' : 'text-ink'
                                }`}
                                onClick={() => {
                                  cancelledInlineEdit.current = false;
                                  setEditingChecklistItemId(item.id);
                                  setChecklistItemDraft(item.title);
                                }}
                              >
                                {item.title}
                              </button>
                            )}
                            <IconButton
                              label={t('Удалить пункт')}
                              variant="ghost"
                              size="sm"
                              onClick={() => void handleDeleteChecklistItem(item.id)}
                            >
                              <Trash2 size={14} strokeWidth={1.7} />
                            </IconButton>
                          </div>
                        ))}
                      <div className="mt-2 flex gap-2">
                        <TextField
                          variant="underline"
                          size="sm"
                          value={activeChecklistId === list.id ? newChecklistItem : ''}
                          onFocus={() => setActiveChecklistId(list.id)}
                          onChange={(event) => {
                            setActiveChecklistId(list.id);
                            setNewChecklistItem(event.target.value);
                          }}
                          placeholder={t('Добавить пункт…')}
                          aria-label={t('Добавить пункт чек-листа')}
                          onKeyDown={(event) =>
                            event.key === 'Enter' && void handleAddChecklistItem()
                          }
                        />
                        <Button
                          size="sm"
                          onClick={() => void handleAddChecklistItem(list.id)}
                          disabled={activeChecklistId !== list.id || !newChecklistItem.trim()}
                        >
                          {t('Добавить')}
                        </Button>
                      </div>
                    </div>
                  ))}
                <div className="flex gap-2 border-t border-line pt-3">
                  <TextField
                    variant="underline"
                    size="sm"
                    value={activeChecklistId === null ? newChecklistItem : ''}
                    onFocus={() => setActiveChecklistId(null)}
                    onChange={(event) => {
                      setActiveChecklistId(null);
                      setNewChecklistItem(event.target.value);
                    }}
                    placeholder={t('Название нового чек-листа…')}
                    aria-label={t('Название нового чек-листа')}
                    onKeyDown={(event) => event.key === 'Enter' && void handleAddChecklistItem()}
                  />
                  <Button
                    size="sm"
                    onClick={() => void handleAddChecklistItem(null)}
                    disabled={activeChecklistId !== null || !newChecklistItem.trim()}
                  >
                    {t('Создать')}
                  </Button>
                </div>
              </div>
            </Card>

            <Card padding="none" className="overflow-hidden max-md:order-6">
              <div className="flex items-center justify-between gap-2 border-b border-line bg-surface-2 px-3 py-1.5">
                <h3 className="flex items-center gap-2 text-sm font-bold text-ink">
                  <ClipboardCheck size={14} strokeWidth={1.7} className="text-ink-faint" />{' '}
                  {t('Результаты')}
                </h3>
                <Badge tone="neutral" className="tabular-nums">
                  {(task.results || []).length}
                </Badge>
              </div>
              <div className="max-h-72 space-y-2 overflow-y-auto bg-surface-2/40 p-3">
                {(task.results || []).length === 0 ? (
                  <p className="py-3 text-center text-sm text-ink-soft">
                    {t('Результатов пока нет в этой вкладке.')}
                    <br />
                    {t('Полную историю смотрите в Битриксе — список из приложения не читается.')}
                  </p>
                ) : (
                  (task.results || []).map((resultItem) => (
                    <article
                      key={resultItem.id}
                      className="flex gap-2 rounded-ui border border-line bg-canvas p-2.5 shadow-rest"
                    >
                      <Avatar name={resultItem.authorName} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="mb-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <span className="text-sm font-bold text-ink">
                            {resultItem.authorName}
                          </span>
                          {resultItem.createdAt && (
                            <time className="text-whisper text-ink-faint">
                              {formatDate(resultItem.createdAt)}
                            </time>
                          )}
                        </div>
                        {editingResultId === resultItem.id ? (
                          <div className="space-y-2">
                            <TextArea
                              variant="boxed"
                              autoFocus
                              value={editingResultText}
                              onChange={(event) => setEditingResultText(event.target.value)}
                              rows={3}
                              onKeyDown={(event) => {
                                if (event.key !== 'Escape') return;
                                event.preventDefault();
                                event.stopPropagation();
                                setEditingResultId(null);
                                setEditingResultText('');
                                window.requestAnimationFrame(() =>
                                  document
                                    .querySelector<HTMLButtonElement>(
                                      `[data-result-edit="${resultItem.id}"]`,
                                    )
                                    ?.focus(),
                                );
                              }}
                              aria-label={t('Изменить результат')}
                            />
                            <MarkupPreview text={editingResultText} />
                            <div className="flex gap-2">
                              <Button
                                size="sm"
                                onClick={() => void handleUpdateResult(resultItem.id)}
                              >
                                {t('Сохранить')}
                              </Button>
                              <Button
                                size="sm"
                                variant="quiet"
                                onClick={() => setEditingResultId(null)}
                              >
                                {t('Отмена')}
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <div className="break-words text-sm leading-relaxed text-ink">
                            <BitrixText text={resultItem.text} />
                          </div>
                        )}
                      </div>
                      {resultItem.authorId === currentUser.id &&
                        editingResultId !== resultItem.id && (
                          <div className="flex shrink-0 gap-1">
                            <IconButton
                              label={t('Изменить результат')}
                              variant="ghost"
                              size="sm"
                              data-result-edit={resultItem.id}
                              onClick={() => {
                                setEditingResultId(resultItem.id);
                                setEditingResultText(resultItem.text);
                              }}
                            >
                              <Pencil size={14} strokeWidth={1.7} />
                            </IconButton>
                            <IconButton
                              label={t('Удалить результат')}
                              variant="ghost"
                              size="sm"
                              onClick={() => void handleDeleteResult(resultItem.id)}
                            >
                              <Trash2 size={14} strokeWidth={1.7} />
                            </IconButton>
                          </div>
                        )}
                    </article>
                  ))
                )}
              </div>
              <div className="border-t border-line p-3">
                <div className="flex items-end gap-2">
                  <div className="min-w-0 flex-1">
                    <TextArea
                      variant="boxed"
                      value={taskResultText}
                      onChange={(event) => setTaskResultText(event.target.value)}
                      onKeyDown={(event) => {
                        if (
                          event.key === 'Enter' &&
                          event.shiftKey &&
                          !event.nativeEvent.isComposing
                        ) {
                          event.preventDefault();
                          void handleAddResult();
                        }
                      }}
                      placeholder={t('Что сделано… Shift+Enter — сохранить')}
                      aria-label={t('Новый результат')}
                      rows={2}
                      className="w-full"
                    />
                    <MarkupPreview text={taskResultText} />
                  </div>
                  <Button
                    onClick={() => void handleAddResult()}
                    disabled={!taskResultText.trim() || isSendingResult}
                    className="h-9 shrink-0 self-end gap-2"
                    icon={
                      isSendingResult ? (
                        <Spinner size="md" />
                      ) : (
                        <ClipboardCheck size={16} strokeWidth={1.7} />
                      )
                    }
                    aria-label={t('Сохранить результат')}
                  >
                    <span className="hidden sm:inline">{t('Сохранить')}</span>
                  </Button>
                </div>
                {resultError && <p className="mt-2 text-sm text-danger-text">{resultError}</p>}
              </div>
            </Card>

            <Card padding="none" className="overflow-hidden max-md:order-7">
              <div className="flex items-center justify-between gap-2 border-b border-line bg-surface-2 px-3 py-1.5">
                <h3 className="flex items-center gap-2 text-sm font-bold text-ink">
                  <MessageSquare size={14} strokeWidth={1.7} className="text-ink-faint" />{' '}
                  {t('Комментарии')}
                </h3>
                <div className="flex items-center gap-2">
                  {task.chatId && (
                    <Link
                      href={`/messenger?dialog=chat${task.chatId}`}
                      className="text-xs text-ink-soft transition-colors duration-fast hover:text-ink hover:underline"
                    >
                      {t('Обсудить в чате')}
                    </Link>
                  )}
                  <Badge tone="neutral" className="tabular-nums">
                    {task.comments.length}
                  </Badge>
                </div>
              </div>
              <div
                ref={commentsRef}
                className="max-h-72 space-y-2 overflow-y-auto bg-surface-2/40 p-3"
              >
                <TaskCommentList comments={task.comments} isLoading={isLoadingTask} />
              </div>
              <div className="border-t border-line p-3">
                <div className="flex items-end gap-2">
                  <div className="relative min-w-0 flex-1">
                    <TextArea
                      ref={commentRef}
                      variant="boxed"
                      value={comment}
                      onChange={(event) => setComment(event.target.value)}
                      onKeyDown={(event) => {
                        if (
                          event.key === 'Enter' &&
                          event.shiftKey &&
                          !event.nativeEvent.isComposing
                        ) {
                          event.preventDefault();
                          void handleAddComment();
                        }
                      }}
                      placeholder={t(
                        'Написать комментарий… Shift+Enter — отправить, @ — упомянуть',
                      )}
                      aria-label={t('Комментарий')}
                      rows={2}
                    />
                    <MarkupPreview text={comment} />
                    {mentionUsers.length > 0 && (
                      <div className="absolute bottom-full left-0 z-menu mb-1 w-full rounded-ui border border-line bg-canvas p-1 shadow-overlay">
                        {mentionUsers.map((user) => (
                          <Button
                            key={user.id}
                            variant="quiet"
                            size="sm"
                            className="h-auto w-full justify-start px-2 py-1.5"
                            onClick={() => {
                              restoreCommentFocus.current = true;
                              setComment((text) =>
                                text.replace(/@[^\s]*$/, `[USER=${user.id}]${user.name}[/USER] `),
                              );
                            }}
                          >
                            {user.name}
                          </Button>
                        ))}
                      </div>
                    )}
                  </div>
                  <Button
                    onClick={() => void handleAddComment()}
                    disabled={!comment.trim() || isSendingComment}
                    className="h-9 shrink-0 self-end gap-2"
                    icon={
                      isSendingComment ? (
                        <Spinner size="md" />
                      ) : (
                        <Send size={16} strokeWidth={1.7} />
                      )
                    }
                    // На узком экране остаётся одна иконка — подпись нужна вслух.
                    aria-label={t('Отправить комментарий')}
                  >
                    <span className="hidden sm:inline">{t('Отправить')}</span>
                  </Button>
                </div>
                {commentError && <p className="mt-2 text-sm text-danger-text">{commentError}</p>}
              </div>
            </Card>
          </div>

          {/* Sidebar */}
          <div className="min-w-0 space-y-4 max-md:contents max-md:space-y-0">
            {/* Properties - Collapsible */}
            <Card padding="none" className="overflow-hidden max-md:order-1">
              <Button
                onClick={() => setShowDetails(!showDetails)}
                variant="quiet"
                size="sm"
                aria-expanded={showDetails}
                aria-controls={showDetails ? detailsPanelId : undefined}
                className="h-auto w-full justify-start gap-2 px-4 py-3"
                icon={<Layers size={14} strokeWidth={1.7} className="text-ink-faint" />}
                trailing={
                  showDetails ? (
                    <ChevronUp size={14} strokeWidth={1.7} className="text-ink-faint" />
                  ) : (
                    <ChevronDown size={14} strokeWidth={1.7} className="text-ink-faint" />
                  )
                }
              >
                {t('Детали')}
              </Button>

              {showDetails && (
                <div
                  id={detailsPanelId}
                  className="space-y-4 p-4 max-md:grid max-md:grid-cols-2 max-md:gap-x-3 max-md:gap-y-4 max-md:space-y-0"
                >
                  <div className="space-y-4 max-md:order-30 max-md:col-span-2 empty:hidden">
                    <SprintTaskFields task={task} />
                    <ReleaseTaskFields task={task} />
                    <DiscoveryTaskFields task={task} />
                    {!isRnd && <TaskWorkflowFields task={task} />}
                  </div>
                  <div className="max-md:col-span-2 max-md:order-5">
                    <p className="mb-1.5 flex items-center gap-1.5 text-whisper font-bold uppercase tracking-widest text-ink-faint">
                      <Layers size={12} strokeWidth={1.7} /> {t('Проект')}
                    </p>
                    <SelectField
                      variant="boxed"
                      aria-label={t('Проект')}
                      value={task.projectId || 'none'}
                      disabled={isService || inSprint}
                      onChange={(event) => {
                        void handleMoveProject(event.target.value);
                      }}
                      options={projectOptions}
                    />
                    {inSprint && (
                      <Button
                        variant="text"
                        size="sm"
                        className="mt-2"
                        onClick={() => {
                          onClose();
                          router.push('/sprints?tab=backlog');
                        }}
                      >
                        {t('Открыть спринты')}
                      </Button>
                    )}
                  </div>

                  {/* Постановщик принимает задачу и получает о ней уведомления: его меняют,
                      когда задача переходит к другому руководителю. Пустым он не бывает. */}
                  <div className="max-md:col-span-1 max-md:order-2">
                    <p className="mb-1.5 flex items-center gap-1.5 text-whisper font-bold uppercase tracking-widest text-ink-faint">
                      <UserPen size={12} strokeWidth={1.7} /> {t('Постановщик')}
                    </p>
                    {editingField === 'creatorId' ? (
                      <SelectField
                        variant="boxed"
                        aria-label={t('Постановщик')}
                        value={task.creatorId || ''}
                        onChange={(event) =>
                          event.target.value &&
                          void handleUpdateField('creatorId', event.target.value)
                        }
                        options={users.map((user) => ({ value: user.id, label: userLabel(user) }))}
                      />
                    ) : (
                      <button
                        type="button"
                        className="task-prop-btn -mx-1 block cursor-pointer rounded-ui px-1 py-0.5 text-left text-sm font-medium text-ink hover:bg-surface-2"
                        onClick={() => setEditingField('creatorId')}
                      >
                        {task.creatorName ||
                          directory.find((user) => user.id === task.creatorId)?.name ||
                          t('Не указан')}
                      </button>
                    )}
                  </div>

                  {/* Assignee */}
                  <div className="max-md:col-span-1 max-md:order-1">
                    <p className="mb-1.5 flex items-center gap-1.5 text-whisper font-bold uppercase tracking-widest text-ink-faint">
                      <User size={12} strokeWidth={1.7} /> {t('Исполнитель')}
                    </p>
                    {editingField === 'assigneeId' ? (
                      <SelectField
                        variant="boxed"
                        aria-label={t('Исполнитель')}
                        value={task.assigneeId || 'unassigned'}
                        onChange={(event) =>
                          void changeAssignee(
                            event.target.value === 'unassigned' ? '' : event.target.value,
                          )
                        }
                        options={assigneeOptions}
                      />
                    ) : (
                      <button
                        type="button"
                        aria-label={`${t('Изменить')}: ${t('Исполнитель')}`}
                        className="task-prop-btn -mx-1 block min-h-6 cursor-pointer rounded-ui px-1 py-0.5 text-left text-sm font-medium text-ink hover:bg-surface-2 max-sm:min-h-11 touch:min-h-11"
                        onClick={() => setEditingField('assigneeId')}
                      >
                        {task.assigneeName || '—'}
                      </button>
                    )}
                  </div>

                  {!isService && (
                    <div className="max-md:col-span-2 max-md:order-8">
                      <p className="mb-1.5 flex items-center gap-1.5 text-whisper font-bold uppercase tracking-widest text-ink-faint">
                        <Clock size={12} strokeWidth={1.7} /> {t('Размер задачи')}
                      </p>
                      <SelectField
                        variant="boxed"
                        aria-label={t('Размер задачи')}
                        value={sizeFromTags(task.tags || []) || ''}
                        onChange={(event) =>
                          void handleUpdateField('tags', null, () =>
                            setTaskSize(task.id, (event.target.value || null) as TaskSize | null),
                          )
                        }
                        options={[
                          { value: '', label: '—' },
                          // XL только у задачи вне спринта: в спринт её не пускают.
                          ...(inSprint ? SPRINT_SIZES : TASK_SIZES).map((size) => ({
                            value: size,
                            label: size === 'XL' ? t('XL (разбить)') : size,
                          })),
                        ]}
                      />
                      <p className="mt-1 text-xs text-ink-soft">
                        {t('XL в спринт не попадает: разбейте задачу или поставьте размер меньше.')}
                      </p>
                    </div>
                  )}

                  <div className="max-md:order-30 max-md:col-span-2">
                    <p className="mb-1.5 flex items-center gap-1.5 text-whisper font-bold uppercase tracking-widest text-ink-faint">
                      <Users size={12} strokeWidth={1.7} /> {t('Соисполнители')}
                    </p>
                    <div className="mb-2 flex flex-wrap gap-1">
                      {(task.accompliceIds || []).map((id) => (
                        <Chip
                          key={id}
                          size="md"
                          removable
                          removeLabel={t('Удалить соисполнителя')}
                          onRemove={() =>
                            void handleUpdateField(
                              'accompliceIds',
                              (task.accompliceIds || []).filter((item) => item !== id),
                            )
                          }
                        >
                          {directory.find((user) => user.id === id)?.name || `#${id}`}
                        </Chip>
                      ))}
                    </div>
                    <Popover
                      placement="bottom"
                      className="w-full"
                      onOpenChange={(open) => {
                        if (open) void ensureProjectMembers();
                      }}
                      trigger={
                        <Button variant="secondary" size="sm" className="w-full justify-start">
                          {t('Выбрать соисполнителей…')}
                        </Button>
                      }
                    >
                      <div className="flex max-h-56 flex-col gap-1 overflow-y-auto">
                        {membersLoading && (
                          <p className="px-2 py-1 text-xs text-ink-soft">{t('Загрузка…')}</p>
                        )}
                        {memberUsers.map((user) => (
                          <Checkbox
                            key={user.id}
                            checked={(task.accompliceIds || []).includes(user.id)}
                            onChange={(event) =>
                              void handleUpdateField(
                                'accompliceIds',
                                event.target.checked
                                  ? [...new Set([...(task.accompliceIds || []), user.id])]
                                  : (task.accompliceIds || []).filter((id) => id !== user.id),
                              )
                            }
                          >
                            {userLabel(user)}
                          </Checkbox>
                        ))}
                      </div>
                    </Popover>
                  </div>

                  <div className="max-md:order-30 max-md:col-span-2">
                    <p className="mb-1.5 flex items-center gap-1.5 text-whisper font-bold uppercase tracking-widest text-ink-faint">
                      <Eye size={12} strokeWidth={1.7} /> {t('Наблюдатели')}
                    </p>
                    <div className="mb-2 flex flex-wrap gap-1">
                      {(task.auditorIds || []).map((id) => (
                        <Chip
                          key={id}
                          size="md"
                          removable
                          removeLabel={t('Удалить наблюдателя')}
                          onRemove={() =>
                            void handleUpdateField(
                              'auditorIds',
                              (task.auditorIds || []).filter((item) => item !== id),
                            )
                          }
                        >
                          {directory.find((user) => user.id === id)?.name || `#${id}`}
                        </Chip>
                      ))}
                    </div>
                    <Popover
                      placement="bottom"
                      className="w-full"
                      onOpenChange={(open) => {
                        if (open) void ensureProjectMembers();
                      }}
                      trigger={
                        <Button variant="secondary" size="sm" className="w-full justify-start">
                          {t('Выбрать наблюдателей…')}
                        </Button>
                      }
                    >
                      <div className="flex max-h-56 flex-col gap-1 overflow-y-auto">
                        {membersLoading && (
                          <p className="px-2 py-1 text-xs text-ink-soft">{t('Загрузка…')}</p>
                        )}
                        {memberUsers.map((user) => (
                          <Checkbox
                            key={user.id}
                            checked={(task.auditorIds || []).includes(user.id)}
                            onChange={(event) =>
                              void handleUpdateField(
                                'auditorIds',
                                event.target.checked
                                  ? [...new Set([...(task.auditorIds || []), user.id])]
                                  : (task.auditorIds || []).filter((id) => id !== user.id),
                              )
                            }
                          >
                            {userLabel(user)}
                          </Checkbox>
                        ))}
                      </div>
                    </Popover>
                  </div>

                  {/* Priority */}
                  <div className="max-md:col-span-1 max-md:order-3">
                    <p className="mb-1.5 flex items-center gap-1.5 text-whisper font-bold uppercase tracking-widest text-ink-faint">
                      <Flag size={12} strokeWidth={1.7} /> {t('Приоритет')}
                    </p>
                    <SelectField
                      variant="boxed"
                      aria-label={t('Приоритет')}
                      value={prioFromTags(task.tags || []) || ''}
                      onChange={(event) =>
                        void handleUpdateField('tags', null, () =>
                          setTaskPrio(task.id, (event.target.value || null) as TaskPrio | null),
                        )
                      }
                      options={prioOptions}
                    />
                  </div>

                  {/* Type */}
                  <div className="max-md:col-span-1 max-md:order-4">
                    <p className="mb-1.5 flex items-center gap-1.5 text-whisper font-bold uppercase tracking-widest text-ink-faint">
                      <Tag size={12} strokeWidth={1.7} /> {t('Тип')}
                    </p>
                    <SelectField
                      variant="boxed"
                      aria-label={t('Тип')}
                      value={kindFromTags(task.tags || []) || ''}
                      onChange={(event) =>
                        void handleUpdateField('tags', null, () =>
                          setTaskKind(task.id, (event.target.value || null) as TaskKind | null),
                        )
                      }
                      options={kindOptions}
                    />
                  </div>

                  {/* Deadline */}
                  <div className="max-md:col-span-2 max-md:order-6">
                    <p className="mb-1.5 flex items-center gap-1.5 text-whisper font-bold uppercase tracking-widest text-ink-faint">
                      <Calendar size={12} strokeWidth={1.7} /> {t('Дедлайн')}
                    </p>
                    {editingField === 'deadline' ? (
                      <DateField
                        variant="boxed"
                        withTime
                        value={toLocalInputValue(task.dueDate, 'datetime')}
                        onChange={(value) =>
                          void handleUpdateField(
                            'deadline',
                            value ? new Date(value).toISOString() : '',
                          )
                        }
                        onBlur={() => setEditingField(null)}
                        aria-label={t('Дедлайн')}
                        autoFocus
                      />
                    ) : (
                      <button
                        type="button"
                        aria-label={`${t('Изменить')}: ${t('Дедлайн')}`}
                        className={`task-prop-btn -mx-1 block min-h-6 cursor-pointer rounded-ui px-1 py-0.5 text-left text-sm font-medium hover:bg-surface-2 max-sm:min-h-11 touch:min-h-11 ${isOverdue ? 'text-danger-text' : 'text-ink'}`}
                        onClick={() => setEditingField('deadline')}
                      >
                        {task.dueDate ? formatDate(task.dueDate) : t('Без дедлайна')}
                        {isOverdue && (
                          <AlertTriangle size={12} strokeWidth={1.7} className="ml-1 inline" />
                        )}
                      </button>
                    )}
                  </div>

                  {/* Parent task */}
                  <div className="max-md:order-30 max-md:col-span-2">
                    <p className="mb-1.5 flex items-center gap-1.5 text-whisper font-bold uppercase tracking-widest text-ink-faint">
                      <Layers size={12} strokeWidth={1.7} /> {t('Родительская задача')}
                    </p>
                    {task.parentId && (
                      <div className="mb-2 flex items-center justify-between rounded-ui border border-line bg-surface-2 px-2 py-1 text-sm">
                        <span className="truncate">
                          <ParentTitle
                            id={task.parentId}
                            known={
                              tasks.find((candidate) => candidate.id === task.parentId)?.title ||
                              allTasks.find((candidate) => candidate.id === task.parentId)?.title
                            }
                          />
                        </span>
                        <IconButton
                          label={t('Убрать родительскую задачу')}
                          variant="ghost"
                          size="sm"
                          onClick={() => void handleUpdateField('parentId', '')}
                        >
                          <X size={14} strokeWidth={1.7} />
                        </IconButton>
                      </div>
                    )}
                    <div className="relative">
                      <TextField
                        variant="underline"
                        value={parentQuery}
                        onChange={(event) => setParentQuery(event.target.value)}
                        placeholder={t('Найти задачу по названию или ID…')}
                        aria-label={t('Найти задачу по названию или ID')}
                      />
                      {parentQuery && (
                        <div className="absolute z-menu mt-1 max-h-48 w-full overflow-y-auto rounded-ui border border-line bg-canvas p-1 shadow-overlay">
                          {parentSearchResults
                            .filter(
                              (candidate) =>
                                candidate.id !== task.id &&
                                !taskSubtasks.some((subtask) => subtask.id === candidate.id),
                            )
                            .slice(0, 10)
                            .map((candidate) => (
                              <Button
                                key={candidate.id}
                                variant="quiet"
                                size="sm"
                                className="h-auto w-full justify-start px-2 py-1.5 text-left"
                                onClick={() => {
                                  void handleUpdateField('parentId', candidate.id);
                                  setParentQuery('');
                                }}
                              >
                                #{candidate.id}, {candidate.title}
                              </Button>
                            ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="space-y-4 max-md:order-40 max-md:col-span-2">
                    <MemoTaskRelations taskId={task.id} projectId={task.projectId} />
                    <TaskCrmLinks taskId={task.id} state={personal} />
                  </div>
                </div>
              )}
            </Card>

            {/* Time Tracking */}
            <Card padding="none" className="overflow-hidden max-md:order-8">
              <Button
                onClick={() => setShowTimeEntry(!showTimeEntry)}
                variant="quiet"
                size="sm"
                aria-expanded={showTimeEntry}
                aria-controls={showTimeEntry ? timePanelId : undefined}
                className="h-auto w-full justify-start gap-2 px-4 py-3"
                icon={<Clock size={14} strokeWidth={1.7} className="text-ink-faint" />}
                trailing={
                  showTimeEntry ? (
                    <ChevronUp size={14} strokeWidth={1.7} className="text-ink-faint" />
                  ) : (
                    <ChevronDown size={14} strokeWidth={1.7} className="text-ink-faint" />
                  )
                }
              >
                {t('Время')}
              </Button>

              {showTimeEntry && (
                <div id={timePanelId} className="space-y-3 p-4">
                  <TextField
                    variant="underline"
                    type="number"
                    step="0.5"
                    min="0.5"
                    placeholder={t('Часы (ч)')}
                    aria-label={t('Часы (ч)')}
                    value={timeHours}
                    onChange={(event) => setTimeHours(Number(event.target.value))}
                  />
                  <TextField
                    variant="underline"
                    type="text"
                    placeholder={t('Что вы сделали?')}
                    aria-label={t('Что вы сделали?')}
                    value={timeDesc}
                    onChange={(event) => setTimeDesc(event.target.value)}
                  />
                  <Button full onClick={() => void handleAddTime()}>
                    {editingTimeEntryId ? t('Сохранить время') : t('Записать время')}
                  </Button>
                  {editingTimeEntryId && (
                    <Button
                      full
                      variant="quiet"
                      onClick={() => {
                        setEditingTimeEntryId(null);
                        setTimeHours(1);
                        setTimeDesc('');
                        setShowTimeEntry(false);
                      }}
                    >
                      {t('Отмена')}
                    </Button>
                  )}
                </div>
              )}

              <div className="space-y-2 p-4">
                {task.timeEntries.map((entry) => (
                  <div key={entry.id} className="rounded-ui bg-surface-2 p-2 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-info-text">
                        {entry.hours} {t('ч')}
                      </span>
                      <span className="text-whisper text-ink-faint">{entryDate(entry.date)}</span>
                      <span className="flex items-center gap-1">
                        <IconButton
                          label={t('Изменить запись времени')}
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setEditingTimeEntryId(entry.id);
                            setTimeHours(entry.hours);
                            setTimeDesc(entry.description);
                            setShowTimeEntry(true);
                          }}
                        >
                          <Pencil size={13} strokeWidth={1.7} />
                        </IconButton>
                        <IconButton
                          label={t('Удалить запись времени')}
                          variant="ghost"
                          size="sm"
                          onClick={() => void handleDeleteTime(entry.id)}
                        >
                          <Trash2 size={13} strokeWidth={1.7} />
                        </IconButton>
                      </span>
                    </div>
                    {entry.description && (
                      <p className="mt-1 text-whisper text-ink-faint">{entry.description}</p>
                    )}
                  </div>
                ))}

                <div className="space-y-1 border-t border-line pt-2">
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <span className="text-ink-soft">{t('План, ч:')}</span>
                    {editingField === 'estimate' ? (
                      <TextField
                        variant="underline"
                        size="sm"
                        type="number"
                        min="0"
                        step="0.5"
                        className="w-24 [&_input]:text-right"
                        aria-label={t('План, ч')}
                        value={editValue}
                        onChange={(event) => setEditValue(event.target.value)}
                        onBlur={() =>
                          void handleUpdateField('estimate', parseFloat(editValue) || 0)
                        }
                        onKeyDown={(event) => {
                          if (event.key === 'Enter')
                            void handleUpdateField('estimate', parseFloat(editValue) || 0);
                        }}
                        autoFocus
                      />
                    ) : (
                      <button
                        type="button"
                        className="font-medium text-ink hover:underline"
                        onClick={() => {
                          setEditValue(String(task.estimate));
                          setEditingField('estimate');
                        }}
                      >
                        {task.estimate} {t('ч')}
                      </button>
                    )}
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-ink-soft">{t('Факт, ч:')}</span>
                    <span
                      className={`font-medium ${
                        task.actualTime > task.estimate ? 'text-danger-text' : 'text-success-text'
                      }`}
                    >
                      {task.actualTime} {t('ч')}
                    </span>
                  </div>
                </div>
              </div>
            </Card>
          </div>
        </div>

        <MemoTaskHistory key={task.id} taskId={task.id} />
      </Modal>
    </>
  );
}
