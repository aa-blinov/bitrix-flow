'use client';
import { useKanbanStore } from '@/store/kanban';
import { useShallow } from 'zustand/react/shallow';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  CalendarOff,
  ListChecks,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { Card } from '@/components/monos/Card';
import { Progress } from '@/components/monos/Progress';
import { SelectField } from '@/components/monos/SelectField';
import { TextField } from '@/components/monos/TextField';
import { cn, getProjectInitials, pluralRu } from '@/lib/utils';
import PageHeader from '@/components/PageHeader';
import { NO_PROJECT_ID, NO_PROJECT_NAME } from '@/lib/no-project';
import { Notice } from '@/components/monos/Notice';
import { Skeleton } from '@/components/monos/Skeleton';
import { Button } from '@/components/monos/Button';
import { t } from '@/lib/i18n';
import { FONT } from '@/components/monos/scale';

const DASHBOARDS_INTRO_KEY = 'bitrix-flow-dashboards-intro';

export default function DashboardPage() {
  // Плашка о новом разделе: пока не закрыли и не перешли. Сервер рисует её сразу,
  // а inline-скрипт в layout скрывает до первой отрисовки, если человек уже закрыл.
  const [dashboardsIntro, setDashboardsIntro] = useState(true);
  const hideDashboardsIntro = () => {
    setDashboardsIntro(false);
    try {
      localStorage.setItem(DASHBOARDS_INTRO_KEY, '1');
      document.documentElement.setAttribute('data-dashboards-intro', 'hidden');
    } catch {}
  };

  const { projects, allTasks, isLoading, isRehydrated, projectsError, loadProjects } =
    useKanbanStore(
      useShallow((s) => ({
        projects: s.projects,
        allTasks: s.allTasks,
        isLoading: s.isLoadingProjects,
        isRehydrated: s.isRehydrated,
        projectsError: s.projectsError,
        loadProjects: s.loadProjects,
      })),
    );
  const [searchQuery, setSearchQuery] = useState('');
  // Числа на карточках и в сводке считает сервер по всему зеркалу: клиент
  // держит только первую страницу задач, и раньше главная показывала её срез.
  // null — пока сервер не ответил: нули на карточках читались как «всё чисто».
  const [stats, setStats] = useState<{
    projects: Record<string, { total: number; done: number; overdue: number }>;
    totals: { attention: number; inProgress: number; week: number; noDeadline: number };
  } | null>(null);
  const [statsFailed, setStatsFailed] = useState(false);
  const [statsAttempt, setStatsAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setStatsFailed(false);
    void fetch('/api/tasks/stats?byProject=true')
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok || !Array.isArray(data.projects))
          throw new Error(`HTTP_${response.status}`);
        return data;
      })
      .then((data) => {
        if (cancelled) return;
        setStats({
          projects: Object.fromEntries(
            data.projects.map((item: { id: string }) => [item.id, item]),
          ),
          totals: data.totals || { attention: 0, inProgress: 0, week: 0, noDeadline: 0 },
        });
      })
      .catch(() => {
        if (!cancelled) setStatsFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [statsAttempt]);
  const [archiveFilter, setArchiveFilter] = useState<'active' | 'archived' | 'all'>('active');
  const hasBootstrapped = useRef(false);
  useEffect(() => {
    if (hasBootstrapped.current) return;
    hasBootstrapped.current = true;
    const params = new URLSearchParams(window.location.search);
    const memberId = params.get('member_id');
    if (memberId) {
      localStorage.setItem('bitrix_member_id', memberId);
    }
    if (params.get('install') === 'success' || params.get('oauth') === 'success') {
      window.history.replaceState({}, '', '/');
    }

    // Проверку подключения, member_id из сессии и загрузку проектов делают
    // layout и сайдбар. Раньше главная повторяла это своим /api/oauth/check:
    // второй запрос, второй выбор первого проекта (и двойная загрузка его
    // фаз), а при неподключённом Битриксе — спор двух редиректов.
  }, []);

  // Спиннер во весь экран прятал и шапку: страница оставалась без заголовка,
  // пока грузились проекты. Каркас рисуем сразу, спиннер — на месте списка.
  // Раньше главная ради этого выбирала первый проект, а выбор тянул из портала его фазы
  // и перечитывал его задачи на каждое событие. Ждём только список проектов.
  const isBootstrapping = !isRehydrated || (isLoading && projects.length === 0);
  const projectsFailed = Boolean(projectsError) && projects.length === 0;
  // Статистика меняет порядок проектов. До её ответа держим строки-заглушки,
  // иначе готовый список переставляется под читателем и даёт CLS.
  const showProjectSkeletons = isBootstrapping || (!stats && !statsFailed);

  // «Без проекта» — такой же вход, как в левой панели: у портала 69 задач вне
  // групп, и без этой карточки с главной до них было не добраться.
  const projectsWithStats = useMemo(() => {
    const localStats = new Map<string, { total: number; done: number; inProgress: number }>();
    for (const task of allTasks) {
      const row = localStats.get(task.projectId) || { total: 0, done: 0, inProgress: 0 };
      row.total += 1;
      if (task.status === 'done') row.done += 1;
      if (task.status === 'in_progress') row.inProgress += 1;
      localStats.set(task.projectId, row);
    }
    const noProject = {
      id: NO_PROJECT_ID,
      name: t(NO_PROJECT_NAME),
      description: '',
      membersCount: 0,
      isArchived: false,
    };
    return [noProject, ...projects].map((project) => {
      const row = stats?.projects[project.id];
      const local = localStats.get(project.id);
      return {
        ...project,
        taskCount: row?.total ?? local?.total ?? 0,
        completed: row?.done ?? local?.done ?? 0,
        overdue: row?.overdue ?? 0,
        inProgress: local?.inProgress ?? 0,
      };
    });
  }, [allTasks, projects, stats]);

  const filteredProjects = useMemo(
    () =>
      projectsWithStats
        .filter(
          (project) =>
            (archiveFilter === 'all' ||
              (archiveFilter === 'archived') === Boolean(project.isArchived)) &&
            project.name.toLocaleLowerCase('ru').includes(searchQuery.toLocaleLowerCase('ru')),
        )
        // Проблемные проекты — наверх: главная для контроля, и проект с 22
        // просрочек не должен теряться посреди списка. Остальные — как были.
        .sort((left, right) => right.overdue - left.overdue),
    [projectsWithStats, archiveFilter, searchQuery],
  );

  const totals = stats?.totals;

  return (
    <div className="min-h-full bg-canvas">
      <PageHeader title={t('Главная')} description={t('Обзор проектов, задач и сроков')} />

      <div className="px-4 py-4 lg:px-6 lg:py-5">
        {dashboardsIntro && (
          <Notice
            tone="info"
            title={t('Новое: дашборды')}
            className="dashboard-intro mb-4"
            dismissible
            onDismiss={hideDashboardsIntro}
          >
            {t(
              'Сроки, просрочка, часы и поток задач на одном экране, по клику на число открываются задачи. Раздел «Контроль» в меню.',
            )}
            <Link
              href="/dashboards"
              onClick={hideDashboardsIntro}
              className="mt-1.5 flex min-h-7 w-fit items-center font-semibold text-ink underline underline-offset-4 max-lg:min-h-11"
            >
              {t('Открыть дашборды')}
            </Link>
          </Notice>
        )}
        {statsFailed && (
          <Notice tone="danger" className="mb-4">
            {t('Не удалось загрузить сводку.')}{' '}
            <Button size="sm" variant="text" onClick={() => setStatsAttempt((n) => n + 1)}>
              {t('Повторить')}
            </Button>
          </Notice>
        )}
        {projectsFailed && (
          <Notice tone="danger" className="mb-4">
            {t('Не удалось загрузить проекты')}.{' '}
            <Button size="sm" variant="text" onClick={() => void loadProjects(true)}>
              {t('Повторить')}
            </Button>
          </Notice>
        )}
        {/* Stats */}
        <div className="mb-4 grid auto-rows-fr grid-cols-2 gap-3 xl:grid-cols-4">
          <StatCard
            href="/all-tasks?status=attention"
            icon={AlertTriangle}
            label={t('Требуют внимания')}
            value={totals?.attention}
            alarm
          />
          <StatCard
            href="/all-tasks?status=in_progress"
            icon={ListChecks}
            label={t('В работе')}
            value={totals?.inProgress}
          />
          <StatCard
            href="/all-tasks?status=week"
            icon={CalendarDays}
            label={t('Дедлайн на неделе')}
            value={totals?.week}
          />
          <StatCard
            href="/all-tasks?status=no_deadline"
            icon={CalendarOff}
            label={t('Без дедлайна')}
            value={totals?.noDeadline}
          />
        </div>

        {/* Projects list */}
        <Card padding="none">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4">
            <p className="text-sm font-bold text-ink">{t('Проекты')}</p>
            <div className="flex items-center gap-2">
              <TextField
                variant="boxed"
                size="sm"
                placeholder={t('Поиск…')}
                aria-label={t('Найти проект')}
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                className="w-40 sm:w-64 xl:w-80"
              />
              <SelectField
                size="sm"
                variant="boxed"
                value={archiveFilter}
                onChange={(event) => setArchiveFilter(event.target.value as typeof archiveFilter)}
                options={[
                  { value: 'active', label: t('Активные') },
                  { value: 'archived', label: t('Архив') },
                  { value: 'all', label: t('Все') },
                ]}
                aria-label={t('Проекты')}
                className="w-28"
              />
            </div>
          </div>

          <div className="grid xl:grid-cols-2">
            {showProjectSkeletons
              ? Array.from({ length: Math.max(1, projects.length + 1) }, (_, index) => (
                  <div
                    key={index}
                    className="flex h-[65px] items-center gap-4 border-b border-line px-5 py-3.5 xl:odd:border-r"
                  >
                    <Skeleton width="2.25rem" height="2.25rem" />
                    <div className="min-w-0 flex-1 space-y-2">
                      <Skeleton width="10rem" height="0.875rem" />
                      <Skeleton width="7rem" height="0.75rem" />
                    </div>
                  </div>
                ))
              : filteredProjects.map((project) => {
                  const progressPercent =
                    project.taskCount > 0
                      ? Math.round((project.completed / project.taskCount) * 100)
                      : 0;

                  return (
                    <Link
                      key={project.id}
                      href={`/projects/${project.id}`}
                      // Без этого Next подтягивал все страницы проектов вперёд:
                      // на портале их 51, и вход стоил 67 запросов.
                      prefetch={false}
                      // min-w-0 обязателен: элемент сетки по умолчанию не уже
                      // своего контента, и длинное название проекта тянуло
                      // колонку за край экрана вместо обрезки с многоточием.
                      className="group flex min-w-0 items-center gap-4 border-b border-line px-5 py-3.5 transition-colors duration-fast hover:bg-surface xl:odd:border-r"
                    >
                      {/* Метка проекта: в наборе цвет означает состояние, поэтому
                        проект помечается инициалами, а не радугой цветов. */}
                      <div
                        className="flex size-9 shrink-0 items-center justify-center rounded-ui bg-surface-2 text-xs font-bold text-ink-soft"
                        aria-hidden="true"
                      >
                        {getProjectInitials(project.name)}
                      </div>

                      <div className="min-w-0 flex-1">
                        <h2 className="truncate text-sm font-medium text-ink">{project.name}</h2>
                        <div className="mt-0.5 flex items-center gap-3 text-xs text-ink-soft">
                          {/* Пока серверная статистика не пришла, локальный счётчик
                            по первой странице задач врал («Нет задач» у проекта
                            с 30 задачами). До ответа показываем заглушку. */}
                          {stats ? (
                            <>
                              <span>
                                {project.taskCount > 0
                                  ? t(
                                      '{0} {1}',
                                      project.taskCount,
                                      pluralRu(project.taskCount, ['задача', 'задачи', 'задач']),
                                    )
                                  : t('Нет задач')}
                              </span>
                              {project.overdue > 0 && (
                                <span className="font-medium text-danger-text">
                                  {t('Просрочено:')} {project.overdue}
                                </span>
                              )}
                            </>
                          ) : (
                            <Skeleton width="7rem" height="0.85rem" />
                          )}
                        </div>
                      </div>

                      {/* Пустая полоса у проекта без задач — шум: место держим, рисуем только при задачах. */}
                      <div className="hidden w-48 items-center gap-3 md:flex">
                        {stats && project.taskCount > 0 && (
                          <>
                            <Progress
                              value={progressPercent}
                              label={t('Готовность проекта «{0}»', project.name)}
                              tone={progressPercent === 100 ? 'success' : 'accent'}
                              className="flex-1"
                            />
                            <span className="w-9 text-right text-xs font-medium tabular-nums text-ink-soft">
                              {progressPercent}%
                            </span>
                          </>
                        )}
                      </div>

                      <ArrowRight
                        size={16}
                        className="text-ink-faint transition-colors duration-fast group-hover:text-ink"
                      />
                    </Link>
                  );
                })}

            {!showProjectSkeletons &&
              !projectsFailed &&
              (filteredProjects.length === 0 ||
                (projects.length === 0 && !searchQuery && archiveFilter !== 'archived')) && (
                <div className="py-12 text-center text-sm text-ink-soft xl:col-span-2">
                  {filteredProjects.length === 0 && (searchQuery || archiveFilter === 'archived')
                    ? t('Проекты не найдены')
                    : t('Проектов пока нет')}
                </div>
              )}
          </div>
        </Card>
      </div>
    </div>
  );
}

// Цвет у счётчика — только сигнал: «Требуют внимания» загорается, когда есть
// что разбирать. Остальные карточки нейтральные, иначе сигнал тонет.
function StatCard({
  icon: Icon,
  label,
  value,
  href,
  alarm = false,
}: {
  icon: LucideIcon;
  label: string;
  value: number | undefined;
  href: string;
  alarm?: boolean;
}) {
  const lit = alarm && Boolean(value);
  return (
    <Link href={href} className="block h-full rounded-ui">
      <Card padding="none" className="h-full transition duration-fast hover:bg-surface">
        <div className="flex h-full items-center justify-between gap-3 px-4 py-3 max-sm:flex-col max-sm:items-start max-sm:justify-center max-sm:gap-1">
          <p className="flex min-w-0 items-center gap-1.5 text-xs text-ink-soft">
            <Icon
              size={14}
              aria-hidden="true"
              className={cn('shrink-0', lit && 'text-warning-text')}
            />
            <span className="truncate">{label}</span>
          </p>
          <p
            className={cn(
              FONT.metric,
              lit ? 'text-warning-text' : 'text-ink',
              value === 0 && 'text-ink-faint',
            )}
          >
            {/* Пока статистика не пришла — пульсирующая заглушка вместо
                прочерка: прочерк читался как «здесь точно ноль». */}
            {value === undefined ? <Skeleton width="3rem" height="1.75rem" /> : value}
          </p>
        </div>
      </Card>
    </Link>
  );
}
