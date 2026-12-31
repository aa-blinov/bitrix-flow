'use client';
import { forgetPendingProject, useKanbanStore } from '@/store/kanban';
import { useShallow } from 'zustand/react/shallow';
import { cn, pluralRu, toLocalInputValue } from '@/lib/utils';
import { NO_PROJECT_ID, NO_PROJECT_NAME } from '@/lib/no-project';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import ArrowTo from '@/components/ArrowTo';
import { CalendarRange, ChevronRight, Ellipsis, FolderKanban, Settings, Users } from 'lucide-react';
import { fetchTaskGridPage } from '@/lib/task-grid-page';
import type { TaskGridPageQuery } from '@/components/TaskGrid';
import { useConfirm } from '@/components/monos/confirm-dialog';
import { Tabs } from '@/components/monos/Tabs';
import { Badge } from '@/components/monos/Badge';
import { Button } from '@/components/monos/Button';
import { DateField } from '@/components/monos/DateField';
import { IconButton } from '@/components/monos/IconButton';
import { Modal } from '@/components/monos/Modal';
import { SelectField } from '@/components/monos/SelectField';
import { TextArea } from '@/components/monos/TextArea';
import { TextField } from '@/components/monos/TextField';
import LoadingState from '@/components/LoadingState';
import QuickCreateTask from '@/components/QuickCreateTask';
import { Skeleton } from '@/components/monos/Skeleton';
import {
  addProjectMember,
  deleteProject,
  fetchProjectMembers,
  removeProjectMember,
  setProjectMemberRole,
  setProjectOwner,
  type ProjectRole,
} from '@/lib/bitrix24';
import { Menu } from '@/components/monos/Menu';
import { dateFormat, t } from '@/lib/i18n';

// Лоадеры видов держим рядом: по ним же греем код после загрузки страницы и
// при наведении на вкладку, чтобы переключение не ждало скачивания чанка.
const VIEW_LOADERS = {
  kanban: () => import('@/components/KanbanBoard'),
  grid: () => import('@/components/TaskGrid'),
  deadlines: () => import('@/components/project/DeadlineBoard'),
  calendar: () => import('@/components/project/ProjectCalendar'),
  gantt: () => import('@/components/project/ProjectGantt'),
  feed: () => import('@/components/project/ProjectFeed'),
};
const loadingView = () => <LoadingState />;
const KanbanBoard = dynamic(VIEW_LOADERS.kanban, { loading: loadingView });
const TaskGrid = dynamic(VIEW_LOADERS.grid, { loading: loadingView });
const DeadlineBoard = dynamic(VIEW_LOADERS.deadlines, { loading: loadingView });
const ProjectCalendar = dynamic(VIEW_LOADERS.calendar, { loading: loadingView });
const ProjectFeed = dynamic(VIEW_LOADERS.feed, { loading: loadingView });
const ProjectGantt = dynamic(VIEW_LOADERS.gantt, { loading: loadingView });

const PROJECT_DAY = dateFormat({ day: 'numeric', month: 'short', year: 'numeric' });
const PROJECT_DAY_SHORT = dateFormat({ day: 'numeric', month: 'short' });

// День из портала (гггг-мм-дд) собираем в местной полуночи: new Date('2026-03-01')
// это полночь UTC, и западнее Гринвича показалось бы 28 февраля.
function formatProjectDay(day: string, withYear = true): string {
  const [year, month, date] = day.split('-').map(Number);
  return (withYear ? PROJECT_DAY : PROJECT_DAY_SHORT).format(new Date(year, month - 1, date));
}

function projectPeriodLabel(start?: string, finish?: string): ReactNode {
  // Год у обеих дат одного года повторялся и переносил шапку телефона на лишнюю строку.
  if (start && finish)
    return (
      <>
        {formatProjectDay(start, start.slice(0, 4) !== finish.slice(0, 4))}
        <ArrowTo />
        {formatProjectDay(finish)}
      </>
    );
  if (start) return t('с {0}', formatProjectDay(start));
  if (finish) return t('до {0}', formatProjectDay(finish));
  return t('Сроки не заданы');
}

// Переключатель вида живёт в панели над доской и над списком, поэтому список
// вкладок набора рисуется без панели: содержимое панели — это сам вид.
const VIEW_TABS = [
  {
    id: 'kanban',
    get label() {
      return t('Канбан');
    },
  },
  {
    id: 'grid',
    get label() {
      return t('Список');
    },
  },
  {
    id: 'deadlines',
    get label() {
      return t('Сроки');
    },
  },
  {
    id: 'calendar',
    get label() {
      return t('Календарь');
    },
  },
  {
    id: 'gantt',
    get label() {
      return t('Гант');
    },
  },
  {
    id: 'feed',
    get label() {
      return t('Лента');
    },
  },
];
const VIEW_IDS = VIEW_TABS.map((tab) => tab.id);

export default function ProjectPage() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const confirm = useConfirm();
  const projectId = (params?.id as string) || '0';
  const notificationTaskId = searchParams.get('task');
  const initialStatus = searchParams.get('status') || 'all';
  const requestedView = searchParams.get('view') || '';
  const routeView = VIEW_IDS.includes(requestedView) ? requestedView : 'kanban';
  // Вид переключаем локальным состоянием и правим адрес через history: router.replace
  // гонял серверный рендер на каждый клик, и вкладка открывалась заметно медленнее.
  const [view, setViewState] = useState(routeView);
  const tabsFocusRef = useRef(false);
  const prefetchView = useCallback((next: string) => {
    const load = VIEW_LOADERS[next as keyof typeof VIEW_LOADERS];
    if (load) void load().catch(() => {});
  }, []);
  useEffect(() => {
    setViewState(routeView);
  }, [routeView]);
  useEffect(() => {
    const onPop = () => {
      const next = new URLSearchParams(window.location.search).get('view') || 'kanban';
      setViewState(VIEW_IDS.includes(next) ? next : 'kanban');
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      for (const load of Object.values(VIEW_LOADERS)) void load().catch(() => {});
    }, 1500);
    return () => window.clearTimeout(timer);
  }, []);
  const setView = (nextView: string) => {
    if (nextView === view) return;
    // После смены вида вкладки монтируются заново: возвращаем фокус на выбранную,
    // чтобы и стрелки, и клик не роняли его в body.
    tabsFocusRef.current = true;
    prefetchView(nextView);
    setViewState(nextView);
    // Ссылка вида чистая: фильтры списка не переезжают в адреса других видов.
    const params = new URLSearchParams();
    if (nextView !== 'kanban') params.set('view', nextView);
    const task = new URLSearchParams(window.location.search).get('task');
    if (task) params.set('task', task);
    const next = params.toString();
    window.history.replaceState(
      null,
      '',
      next ? `${window.location.pathname}?${next}` : window.location.pathname,
    );
  };
  useEffect(() => {
    if (!requestedView || VIEW_IDS.includes(requestedView)) return;
    const params = new URLSearchParams(window.location.search);
    params.delete('view');
    const next = params.toString();
    router.replace(next ? `${window.location.pathname}?${next}` : window.location.pathname, {
      scroll: false,
    });
  }, [requestedView, router]);
  // У задач без проекта нет ни доски, ни стадий, поэтому только список.
  const effectiveView = projectId === NO_PROJECT_ID ? 'grid' : view;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [startDate, setStartDate] = useState('');
  const [finishDate, setFinishDate] = useState('');
  const [settingsError, setSettingsError] = useState('');
  const [membersOpen, setMembersOpen] = useState(false);
  const [members, setMembers] = useState<{ id: string; role: ProjectRole }[]>([]);
  const memberIds = useMemo(() => members.map((member) => member.id), [members]);
  const {
    projects,
    selectedProjectId,
    setSelectedProject,
    setSelectedTask,
    loadTaskById,
    tasks,
    isRehydrated,
    updateProject,
    users,
    isLoading,
    projectsError,
    projectDatesAvailable,
    tasksVersion,
  } = useKanbanStore(
    useShallow((s) => ({
      projects: s.projects,
      selectedProjectId: s.selectedProjectId,
      setSelectedProject: s.setSelectedProject,
      setSelectedTask: s.setSelectedTask,
      loadTaskById: s.loadTaskById,
      tasks: s.tasks,
      isRehydrated: s.isRehydrated,
      updateProject: s.updateProject,
      users: s.users,
      isLoading: s.isLoadingProjects,
      projectsError: s.projectsError,
      projectDatesAvailable: s.projectDatesAvailable,
      tasksVersion: s.tasksVersion,
    })),
  );

  useEffect(() => {
    const state = useKanbanStore.getState();
    if (isRehydrated && state.projects.length === 0 && !state.isLoadingProjects) {
      void state.loadProjects();
    }
  }, [isRehydrated]);

  useEffect(() => {
    if (isRehydrated && projectId && projectId !== selectedProjectId) {
      // Холодную доску стадии приходят вместе с колонками. Остальным видам
      // и прогретому кэшу нужен обычный запрос, чтобы не задержать открытие.
      // Стадии нужны списку. Канбан получает их своим bootstrap, а остальные
      // виды не должны ждать отдельный task.stages.get на каждом открытии.
      setSelectedProject(projectId, { deferStages: effectiveView !== 'grid' });
    }
  }, [isRehydrated, projectId, selectedProjectId, setSelectedProject, effectiveView]);

  // Computed values
  // Задачи вне проектов Bitrix никуда не показывает, а их 69 штук. Даём им
  // собственную страницу с тем же списком: настоящего проекта с id 0 нет,
  // поэтому подставляем псевдо-проект.
  const isNoProject = projectId === NO_PROJECT_ID;
  const currentProject = isNoProject
    ? ({
        id: NO_PROJECT_ID,
        name: t(NO_PROJECT_NAME),
        description: t('Задачи, не привязанные ни к одному проекту'),
        membersCount: 0,
        isArchived: false,
      } as (typeof projects)[number])
    : projects.find((p) => p.id === projectId);
  const projectTasks = useMemo(
    () => tasks.filter((t) => t.projectId === projectId),
    [tasks, projectId],
  );
  useEffect(() => {
    // Без задачи в адресе выбор не трогаем: карточку закрывает сама доска
    // (и её очистка при уходе со страницы). Сбрасывать здесь означало закрыть
    // только что открытую карточку в момент, когда адрес ещё не обновился.
    if (!notificationTaskId) return;
    const openTask = async () => {
      // Задача уже открыта — не ходим за ней на портал снова. Проверка стоит
      // до loadTaskById: эффект перезапускается при каждом обновлении списка
      // задач, и иначе карточка перечитывалась бы из портала по несколько раз.
      if (useKanbanStore.getState().selectedTaskId === notificationTaskId) return;
      const task =
        projectTasks.find((item) => item.id === notificationTaskId) ||
        (await loadTaskById(notificationTaskId));
      if (!task || task.projectId !== projectId) return;
      if (useKanbanStore.getState().selectedTaskId === notificationTaskId) return;
      setSelectedTask(notificationTaskId);
    };
    void openTask();
  }, [loadTaskById, notificationTaskId, projectId, projectTasks, setSelectedTask]);

  // Clear any stale modal state when the user leaves this project page so the
  // back button restores the project view without a stuck modal.
  useEffect(() => {
    return () => {
      setSelectedTask(null);
    };
  }, [projectId, setSelectedTask]);
  // У проекта свой заголовок вместо PageHeader — вкладку подписываем здесь.
  useEffect(() => {
    if (currentProject?.name) document.title = `${currentProject.name} — BitrixFlow`;
  }, [currentProject?.name]);

  const loadGridPage = useCallback(
    (request: TaskGridPageQuery, signal?: AbortSignal) =>
      fetchTaskGridPage(request, { projectId }, signal),
    [projectId],
  );
  // Счётчики считает сервер по всему проекту: доска и список грузят только
  // свою страницу, а выбирать ради шапки все задачи из Битрикса — вторая
  // загрузка тех же данных.
  const [stats, setStats] = useState<{
    total: number;
    done: number;
    overdue: number;
    unassigned: number;
    estimateHours: number;
    actualHours: number;
  } | null>(null);
  const [statsError, setStatsError] = useState(false);
  const [statsAttempt, setStatsAttempt] = useState(0);
  const statsProjectRef = useRef('');
  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    // При смене проекта старые цифры не показываем, а после правки задачи
    // оставляем их до ответа, чтобы шапка не мигала скелетоном.
    if (statsProjectRef.current !== projectId) {
      statsProjectRef.current = projectId;
      setStats(null);
    }
    setStatsError(false);
    // Счётчики шапки не блокируют контент: на телефоне они отбирали main thread
    // у первого рендера вида проекта.
    const timer = window.setTimeout(() => {
      void fetch(`/api/tasks/stats?projectId=${encodeURIComponent(projectId)}`)
        .then((response) => {
          if (!response.ok) throw new Error();
          return response.json();
        })
        .then((data) => {
          if (!data || typeof data.total !== 'number') throw new Error();
          if (!cancelled) setStats(data);
        })
        .catch(() => {
          if (!cancelled) setStatsError(true);
        });
    }, 1500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [projectId, statsAttempt, tasksVersion]);
  const completedTasks = stats?.done;
  const totalEstimate = stats?.estimateHours;
  const totalActual = stats?.actualHours;
  const overdueTasks = stats?.overdue ?? 0;
  // Срок проекта прошёл, а проект не в архиве: красим период, как просрочку задач.
  const projectOverdue =
    !!currentProject?.finishDate &&
    !currentProject.isArchived &&
    currentProject.finishDate < toLocalInputValue(new Date().toISOString(), 'date');
  const unassignedTasks = stats?.unassigned ?? 0;

  const [membersLoading, setMembersLoading] = useState(false);
  const [membersLoadError, setMembersLoadError] = useState(false);
  const [membersAttempt, setMembersAttempt] = useState(0);
  useEffect(() => {
    if (!membersOpen || !currentProject) return;
    let cancelled = false;
    setMembers([]);
    setMembersLoading(true);
    setMembersLoadError(false);
    void fetchProjectMembers(currentProject.id)
      .then((result) => {
        if (cancelled) return;
        setMembers(
          (Array.isArray(result) ? result : []).map((item: unknown) => {
            if (item && typeof item === 'object') {
              const value = item as Record<string, unknown>;
              const role = String(value.ROLE ?? 'K');
              return {
                id: String(value.USER_ID ?? value.userId ?? ''),
                role: (['A', 'E'].includes(role) ? role : 'K') as ProjectRole,
              };
            }
            return { id: String(item), role: 'K' as ProjectRole };
          }),
        );
      })
      .catch(() => {
        if (!cancelled) setMembersLoadError(true);
      })
      .finally(() => {
        if (!cancelled) setMembersLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [currentProject?.id, membersOpen, membersAttempt]);

  const memberOptions = useMemo(
    () =>
      users
        .filter((user) => !memberIds.includes(user.id))
        .map((user) => ({ value: user.id, label: user.name })),
    [users, memberIds],
  );

  async function addMember(userId: string) {
    if (!currentProject) return;
    setMembersError('');
    try {
      await addProjectMember(currentProject.id, userId);
      setMembers((list) => [...list, { id: userId, role: 'K' }]);
      await useKanbanStore.getState().loadProjects(true);
    } catch (error) {
      setMembersError(error instanceof Error ? error.message : t('Не удалось добавить участника'));
    }
  }

  async function removeMember(userId: string) {
    if (!currentProject) return;
    const userName = users.find((user) => user.id === userId)?.name;
    const agreed = await confirm({
      title: userName
        ? t('Удалить участника {0} из проекта?', userName)
        : t('Удалить участника из проекта?'),
      description: t('Он потеряет доступ к задачам проекта в Битрикс24.'),
      confirmLabel: t('Удалить'),
      destructive: true,
    });
    if (!agreed) return;
    setMembersError('');
    try {
      await removeProjectMember(currentProject.id, userId);
      setMembers((list) => list.filter((member) => member.id !== userId));
      await useKanbanStore.getState().loadProjects(true);
    } catch (error) {
      setMembersError(error instanceof Error ? error.message : t('Не удалось удалить участника'));
    }
  }

  const [membersError, setMembersError] = useState('');
  async function changeRole(userId: string, role: ProjectRole) {
    if (!currentProject) return;
    const userName = users.find((user) => user.id === userId)?.name || `#${userId}`;
    if (role === 'A') {
      const agreed = await confirm({
        title: t('Сделать владельцем {0}?', userName),
        description: t('Владелец у проекта один: прежний станет обычным участником.'),
        confirmLabel: t('Передать'),
      });
      if (!agreed) return;
    }
    setMembersError('');
    try {
      if (role === 'A') await setProjectOwner(currentProject.id, userId);
      else await setProjectMemberRole(currentProject.id, userId, role);
      setMembers((list) =>
        list.map((member) =>
          member.id === userId
            ? { ...member, role }
            : role === 'A' && member.role === 'A'
              ? { ...member, role: 'K' }
              : member,
        ),
      );
    } catch (error) {
      setMembersError(error instanceof Error ? error.message : t('Не удалось сменить роль'));
    }
  }

  async function removeProject() {
    if (!currentProject) return;
    const agreed = await confirm({
      title: t('Удалить проект «{0}»?', currentProject.name),
      description: t(
        'Битрикс24 удалит проект насовсем вместе с его лентой и Диском со всеми файлами. Вернуть их будет нельзя. Если проект просто закончился, лучше отправить его в архив.',
      ),
      confirmLabel: t('Удалить навсегда'),
      destructive: true,
    });
    if (!agreed) return;
    try {
      await deleteProject(currentProject.id);
      forgetPendingProject(currentProject.id);
      setSettingsOpen(false);
      await useKanbanStore.getState().loadProjects(true);
      router.push('/');
    } catch (error) {
      setSettingsError(error instanceof Error ? error.message : t('Не удалось удалить проект'));
    }
  }

  async function saveProject() {
    if (!currentProject || !name.trim()) return;
    if (startDate && finishDate && startDate > finishDate) {
      setSettingsError(t('Дата окончания не может быть раньше даты начала.'));
      return;
    }
    try {
      await updateProject(currentProject.id, {
        name: name.trim(),
        description,
        ...(projectDatesAvailable ? { startDate, finishDate } : {}),
      });
      setSettingsOpen(false);
    } catch (error) {
      setSettingsError(error instanceof Error ? error.message : t('Не удалось сохранить'));
    }
  }

  function openSettings() {
    if (!currentProject) return;
    setName(currentProject.name);
    setDescription(currentProject.description);
    setStartDate(currentProject.startDate || '');
    setFinishDate(currentProject.finishDate || '');
    setSettingsError('');
    setSettingsOpen(true);
  }

  async function toggleArchive() {
    if (!currentProject) return;
    const agreed = await confirm({
      title: currentProject.isArchived ? t('Вернуть проект из архива?') : t('Архивировать проект?'),
      description: currentProject.isArchived
        ? t('Проект снова появится в активных списках.')
        : t('Проект уедет в архив: он останется доступен, но пропадёт из основных списков.'),
      confirmLabel: currentProject.isArchived ? t('Вернуть') : t('Архивировать'),
    });
    if (!agreed) return;
    setSettingsError('');
    try {
      await updateProject(currentProject.id, { archived: !currentProject.isArchived });
      setSettingsOpen(false);
    } catch (error) {
      setSettingsError(error instanceof Error ? error.message : t('Не удалось изменить архив'));
    }
  }

  if (!isNoProject && projects.length === 0 && (!isRehydrated || isLoading)) {
    return <LoadingState />;
  }

  if (!currentProject) {
    // Пока список проектов ещё грузится, «не найден» — ложь: показаем загрузку,
    // а не тупик с кнопкой «На главную».
    return (
      <div className="flex min-h-dvh items-center justify-center bg-canvas">
        <div className="text-center">
          <p className="mb-4 text-ink-soft">
            {projectsError && projects.length === 0
              ? t('Не удалось загрузить проекты.')
              : t('Проект не найден')}
          </p>
          {projectsError && projects.length === 0 ? (
            <Button onClick={() => void useKanbanStore.getState().loadProjects(true)}>
              {t('Повторить')}
            </Button>
          ) : (
            <Button onClick={() => router.push('/')}>{t('На главную')}</Button>
          )}
        </div>
      </div>
    );
  }

  const createTaskAction = (
    <div data-desktop-only className="max-sm:hidden">
      <QuickCreateTask defaultProjectId={projectId === NO_PROJECT_ID ? undefined : projectId} />
    </div>
  );
  const viewTabs = (
    <div
      className="min-w-0 max-w-full"
      onPointerOver={(event) => {
        const tab = (event.target as HTMLElement).closest('[role="tab"]');
        const id = tab?.id.replace('project-view-tab-', '');
        if (id) prefetchView(id);
      }}
      onFocusCapture={(event) => {
        const tab = (event.target as HTMLElement).closest('[role="tab"]');
        const id = tab?.id.replace('project-view-tab-', '');
        if (id) prefetchView(id);
      }}
    >
      <Tabs
        items={VIEW_TABS}
        value={effectiveView}
        onChange={setView}
        label={t('Вид проекта')}
        variant="pill"
        autoFocus={tabsFocusRef.current}
        idPrefix="project-view"
        panelId="project-view-panel"
      />
    </div>
  );

  return (
    <div className="min-h-dvh overflow-x-clip bg-canvas" suppressHydrationWarning>
      {/* Project Header */}
      <div className="border-b border-line bg-canvas">
        {/* Крошки на телефоне съедали 44px высоты ради дублирующего заголовок имени:
            назад ведёт таб-бар и кнопка «Меню», проект подписан своим h1 ниже. */}
        <div className="px-4 pt-3 pb-2 max-sm:hidden lg:px-6">
          <div className="flex items-center gap-1 overflow-x-auto text-xs text-ink-faint scrollbar-hide">
            <Button
              variant="quiet"
              size="sm"
              onClick={() => router.push('/')}
              className="h-auto min-h-0 max-sm:min-h-11 px-0 py-0 text-xs"
            >
              {t('Главная')}
            </Button>
            <ChevronRight size={12} strokeWidth={1.7} />
            <span className="font-medium text-ink">{currentProject.name}</span>
          </div>
        </div>

        <div className="px-4 pb-4 max-sm:py-2 lg:px-6">
          <div className="flex items-start justify-between gap-4 max-sm:items-center max-sm:gap-1">
            <div className="min-w-0">
              <h1 className="flex min-w-0 items-center gap-2 text-xl font-bold text-ink max-sm:text-lg">
                <span className="shrink-0 rounded-ui bg-accent/10 p-2 text-accent-text max-sm:hidden">
                  <FolderKanban size={20} strokeWidth={1.7} />
                </span>
                <span className="truncate">{currentProject.name}</span>
                {currentProject.isArchived && <Badge tone="neutral">{t('Архив')}</Badge>}
              </h1>
              <div
                className={cn(
                  'mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-soft max-sm:mt-0 max-sm:-mb-2 max-sm:gap-x-1 max-sm:gap-y-0 max-sm:text-xs',
                  // У «Без проекта» на телефоне виден один пункт: дефис перед ним был бы лишним.
                  isNoProject
                    ? "sm:[&>*+*]:before:mr-2 sm:[&>*+*]:before:font-normal sm:[&>*+*]:before:text-ink-faint sm:[&>*+*]:before:content-['-']"
                    : "[&>*+*]:before:mr-2 [&>*+*]:before:font-normal [&>*+*]:before:text-ink-faint [&>*+*]:before:content-['-'] max-sm:[&>*+*]:before:mr-1 [&>button]:gap-0 [&>button:first-child]:gap-1",
                )}
              >
                {!isNoProject && (
                  <Button
                    variant="quiet"
                    size="sm"
                    onClick={() => setMembersOpen(true)}
                    className="h-auto min-h-0 max-sm:-mr-1 max-sm:min-h-11 gap-1 px-0 py-0 text-sm max-sm:text-xs"
                    icon={<Users size={14} strokeWidth={1.7} />}
                  >
                    {currentProject.membersCount || 0}{' '}
                    <span className="max-sm:sr-only">
                      {pluralRu(currentProject.membersCount || 0, [
                        t('участник'),
                        t('участника'),
                        t('участников'),
                      ])}
                    </span>
                  </Button>
                )}
                {!isNoProject && projectDatesAvailable && (
                  <Button
                    variant="quiet"
                    size="sm"
                    onClick={openSettings}
                    title={t('Сроки проекта')}
                    className={cn(
                      'h-auto min-h-0 max-sm:min-h-11 gap-1 px-0 py-0 text-sm max-sm:text-xs',
                      projectOverdue && 'font-medium text-danger-text',
                    )}
                    icon={
                      <CalendarRange size={14} strokeWidth={1.7} className="mr-1 max-sm:hidden" />
                    }
                  >
                    <span className="max-sm:hidden">
                      {projectPeriodLabel(currentProject.startDate, currentProject.finishDate)}
                    </span>
                    {/* На телефоне хватает конца срока: полный период выталкивал просрочку на третью строку. */}
                    <span className="sm:hidden">
                      {projectPeriodLabel(
                        currentProject.finishDate ? undefined : currentProject.startDate,
                        currentProject.finishDate,
                      )}
                    </span>
                  </Button>
                )}
                {statsError ? (
                  <span role="alert" className="flex items-center gap-2 text-danger-text">
                    {t('Не удалось загрузить статистику.')}
                    <Button
                      variant="quiet"
                      size="sm"
                      className="h-auto min-h-0 px-1 py-0 text-sm"
                      onClick={() => setStatsAttempt((attempt) => attempt + 1)}
                    >
                      {t('Повторить')}
                    </Button>
                  </span>
                ) : stats ? (
                  <>
                    {/* На телефоне остаются сигналы: общие счётчики занимали третью строку шапки. */}
                    <span className="max-sm:hidden">
                      {t('Задач:')} {stats.total}
                    </span>
                    <span className="text-success-text max-sm:hidden">
                      {t('Завершено:')} {completedTasks}
                    </span>
                    {/* Сигналы — в той же строке, что и счётчики: отдельной строкой
                        мелким шрифтом просрочка читалась как сноска. */}
                    {overdueTasks > 0 && (
                      <span className="font-medium text-danger-text">
                        {t('Просрочено:')} {overdueTasks}
                      </span>
                    )}
                    {unassignedTasks > 0 && (
                      <span className="max-sm:hidden">
                        {t('Без исполнителя:')} {unassignedTasks}
                      </span>
                    )}
                  </>
                ) : (
                  <span
                    role="status"
                    aria-busy="true"
                    aria-label={t('Загрузка статистики')}
                    className="inline-block"
                  >
                    <Skeleton width="14rem" height="0.9rem" />
                  </span>
                )}
              </div>
            </div>

            <div className="ml-auto flex shrink-0 items-center gap-2 max-sm:gap-0 lg:gap-4">
              <div className="hidden gap-4 text-sm md:flex">
                <div className="text-center">
                  <p className="text-xs text-ink-faint">{t('План')}</p>
                  <p className="font-bold">
                    {stats ? (
                      <>
                        {totalEstimate?.toFixed(1)} {t('ч')}
                      </>
                    ) : statsError ? (
                      '—'
                    ) : (
                      <Skeleton width="3.5rem" height="1rem" />
                    )}
                  </p>
                </div>
                <div className="text-center">
                  <p className="text-xs text-ink-faint">{t('Факт')}</p>
                  <p className="font-bold">
                    {stats ? (
                      <>
                        {totalActual?.toFixed(1)} {t('ч')}
                      </>
                    ) : statsError ? (
                      '—'
                    ) : (
                      <Skeleton width="3.5rem" height="1rem" />
                    )}
                  </p>
                </div>
              </div>
              <div className="sm:hidden">
                <QuickCreateTask
                  defaultProjectId={projectId === NO_PROJECT_ID ? undefined : projectId}
                  iconOnlyOnMobile
                />
              </div>
              {/* У псевдо-проекта нечего настраивать: это не сущность Bitrix */}
              <IconButton
                label={t('Настройки проекта')}
                variant="ghost"
                size="md"
                className={cn(isNoProject && 'hidden', 'max-sm:size-11')}
                onClick={openSettings}
              >
                <Settings className="size-4" strokeWidth={1.7} />
              </IconButton>
            </div>
          </div>
        </div>
      </div>

      <Modal
        open={membersOpen}
        onClose={() => setMembersOpen(false)}
        title={t('Участники проекта')}
        size="md"
      >
        <SelectField
          value=""
          disabled={membersLoading || membersLoadError}
          onChange={(event) => {
            const value = event.target.value;
            if (!value) return;
            void addMember(value);
          }}
          options={memberOptions}
          placeholder={t('Добавить участника')}
          variant="boxed"
          size="md"
          aria-label={t('Добавить участника')}
        />
        {membersLoading && <LoadingState compact />}
        {membersLoadError && (
          <div role="alert" className="mt-4 space-y-2 text-sm text-danger-text">
            <p>{t('Не удалось загрузить участников проекта.')}</p>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setMembersAttempt((attempt) => attempt + 1)}
            >
              {t('Повторить')}
            </Button>
          </div>
        )}
        <ul aria-label={t('Участники проекта')} className="mt-4 max-h-80 space-y-1 overflow-y-auto">
          {members.map(({ id, role }) => {
            const name = users.find((item) => item.id === id)?.name || t('Пользователь #{0}', id);
            return (
              <li
                key={id}
                className="flex items-center justify-between gap-2 rounded-ui px-2 py-1.5 text-sm"
              >
                <span className="min-w-0 truncate">{name}</span>
                <span className="ml-auto shrink-0 text-xs text-ink-soft">
                  {role === 'A' ? t('владелец') : role === 'E' ? t('модератор') : ''}
                </span>
                {/* Владельца не удалить и не понизить: сначала роль передают другому. */}
                {role !== 'A' && (
                  <Menu
                    portal
                    align="end"
                    width="auto"
                    label={t('Действия с участником {0}', name)}
                    trigger={
                      <IconButton
                        label={t('Действия с участником {0}', name)}
                        variant="ghost"
                        size="sm"
                      >
                        <Ellipsis className="size-4" strokeWidth={1.7} />
                      </IconButton>
                    }
                    items={[
                      role === 'E'
                        ? {
                            value: 'K',
                            label: t('Сделать участником'),
                            onSelect: () => void changeRole(id, 'K'),
                          }
                        : {
                            value: 'E',
                            label: t('Сделать модератором'),
                            onSelect: () => void changeRole(id, 'E'),
                          },
                      {
                        value: 'A',
                        label: t('Сделать владельцем'),
                        onSelect: () => void changeRole(id, 'A'),
                      },
                      { value: 'sep', label: '', separator: true },
                      {
                        value: 'remove',
                        label: t('Удалить из проекта'),
                        danger: true,
                        onSelect: () => void removeMember(id),
                      },
                    ]}
                  />
                )}
              </li>
            );
          })}
        </ul>
        {membersError && (
          <p role="alert" className="mt-2 text-sm text-danger-text">
            {membersError}
          </p>
        )}
      </Modal>

      <Modal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        title={t('Настройки проекта')}
        size="md"
        footer={
          <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
              <Button variant="secondary" onClick={() => void toggleArchive()}>
                {currentProject.isArchived ? t('Разархивировать') : t('Архивировать')}
              </Button>
              <Button variant="danger" onClick={() => void removeProject()}>
                {t('Удалить проект')}
              </Button>
            </div>
            <Button
              className="max-sm:w-full"
              onClick={() => void saveProject()}
              disabled={!name.trim()}
            >
              {t('Сохранить')}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <TextField
            label={t('Название')}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={t('Название проекта')}
          />
          <TextArea
            label={t('Описание')}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder={t('Описание')}
          />
          <div className={cn('grid gap-4 sm:grid-cols-2', !projectDatesAvailable && 'hidden')}>
            <DateField
              label={t('Дата начала')}
              variant="boxed"
              value={startDate}
              onChange={(value) => {
                setStartDate(value);
                setSettingsError('');
              }}
            />
            <DateField
              label={t('Дата окончания')}
              variant="boxed"
              value={finishDate}
              onChange={(value) => {
                setFinishDate(value);
                setSettingsError('');
              }}
            />
          </div>
          {settingsError && (
            <p role="alert" className="text-sm text-danger-text">
              {settingsError}
            </p>
          )}
        </div>
      </Modal>

      <div className="w-full min-w-0 pb-6">
        <div
          id={isNoProject ? undefined : 'project-view-panel'}
          role={isNoProject ? undefined : 'tabpanel'}
          aria-labelledby={isNoProject ? undefined : `project-view-tab-${effectiveView}`}
          tabIndex={isNoProject ? undefined : 0}
          className="outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
        >
          {effectiveView === 'deadlines' ? (
            <DeadlineBoard
              projectId={projectId}
              toolbar={viewTabs}
              createAction={createTaskAction}
            />
          ) : effectiveView === 'calendar' ? (
            <ProjectCalendar
              projectId={projectId}
              toolbar={viewTabs}
              createAction={createTaskAction}
            />
          ) : effectiveView === 'gantt' ? (
            <ProjectGantt
              projectId={projectId}
              toolbar={viewTabs}
              createAction={createTaskAction}
            />
          ) : effectiveView === 'feed' ? (
            <ProjectFeed projectId={projectId} toolbar={viewTabs} createAction={createTaskAction} />
          ) : effectiveView === 'kanban' ? (
            // Пока стор не переключился на проект из адреса, доска успевала запросить
            // теги и колонки прошлого проекта.
            selectedProjectId === projectId ? (
              <KanbanBoard toolbar={viewTabs} />
            ) : (
              <LoadingState />
            )
          ) : (
            <TaskGrid
              initialGroupBy="stage"
              initialStatus={initialStatus}
              layoutScope="projects"
              title={null}
              loadPage={loadGridPage}
              tagsProjectId={projectId}
              filterScope={`project:${projectId}`}
              toolbarLeading={isNoProject ? null : viewTabs}
              toolbarAction={createTaskAction}
            />
          )}
        </div>
      </div>
    </div>
  );
}
