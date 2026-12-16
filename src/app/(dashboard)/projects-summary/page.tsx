'use client';

import Link from 'next/link';
import { useKanbanStore } from '@/store/kanban';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Users } from 'lucide-react';
import { Badge } from '@/components/monos/Badge';
import { DateField } from '@/components/monos/DateField';
import { Button } from '@/components/monos/Button';
import RefreshButton from '@/components/RefreshButton';
import { Card } from '@/components/monos/Card';
import { Progress } from '@/components/monos/Progress';
import { SelectField } from '@/components/monos/SelectField';
import { Table, type TableColumn } from '@/components/monos/Table';
import { TextField } from '@/components/monos/TextField';
import { toolbarControl } from '@/components/monos/toolbar';
import { useSSE } from '@/hooks/useSSE';
import { useIsMobile } from '@/hooks/useIsMobile';
import LoadingState from '@/components/LoadingState';
import PageHeader from '@/components/PageHeader';
import { downloadCsv } from '@/lib/csv';
import { pluralRu } from '@/lib/utils';
import { dateFormat, numberFormat, t } from '@/lib/i18n';

type ProjectSummary = {
  id: string;
  name: string;
  membersCount: number;
  taskCount: number;
  parentTaskCount: number;
  leafTaskCount: number;
  completed: number;
  inProgress: number;
  overdue: number;
  noDeadline: number;
  comments: number;
  plannedHours: number;
  actualHours: number;
  progress: number;
  changedAt: string | null;
};

const TASK_FORMS = ['задачи', 'задач', 'задач'] as const; // «из 1 задачи, из 5 задач»
const messages = (count: number) =>
  t('{0} {1}', count, pluralRu(count, ['сообщение', 'сообщения', 'сообщений']));

const CHANGED_FORMAT = dateFormat({ dateStyle: 'short', timeStyle: 'short' });
const HOURS_FORMAT = numberFormat({ maximumFractionDigits: 1 });
const hours = (value: number) => t('{0} ч', HOURS_FORMAT.format(value));

export default function ProjectsSummaryPage() {
  const isMobile = useIsMobile();
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [query, setQuery] = useState('');
  // Проекты без задач на сводке только шумят: 7 нулевых строк прятали три рабочих.
  const [showEmpty, setShowEmpty] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  // Пересборка идёт на сервере в фоне: признак приходит с ответом и переживает перезагрузку.
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState('');
  const [calculatedAt, setCalculatedAt] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [dateField, setDateField] = useState<'changed' | 'created'>('changed');
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const filtersRef = useRef({ fromDate, toDate, dateField });
  filtersRef.current = { fromDate, toDate, dateField };
  const request = useRef<{ id: number; controller: AbortController } | null>(null);

  // member_id берём из стора: в localStorage он появляется только после
  // OAuth-редиректа, и на свежем устройстве страница зависала в «Загрузка…»,
  // потому что выход по !memberId не снимал флаг.
  const memberId = useKanbanStore((state) => state.memberId);
  const load = useCallback(
    async (force = false, silent = false): Promise<boolean> => {
      if (!memberId) {
        setIsLoading(false);
        return false;
      }
      const filters = filtersRef.current;
      if (filters.fromDate && filters.toDate && filters.fromDate > filters.toDate) {
        request.current?.controller.abort();
        setError(t('Дата начала позже даты окончания.'));
        setIsLoading(false);
        return false;
      }
      const id = (request.current?.id || 0) + 1;
      request.current?.controller.abort();
      const controller = new AbortController();
      request.current = { id, controller };
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      if (!silent) setIsLoading(true);
      setError('');
      try {
        const params = new URLSearchParams();
        if (force) params.set('refresh', '1');
        if (filters.fromDate) params.set('from', filters.fromDate);
        if (filters.toDate) params.set('to', filters.toDate);
        params.set('date_field', filters.dateField);
        const response = await fetch(`/api/projects/summary?${params}`, {
          headers: { 'X-Member-Id': memberId },
          signal: controller.signal,
        });
        const data = await response.json();
        if (request.current?.id !== id) return false;
        if (!response.ok) throw new Error(data.message || t('Не удалось получить сводку'));
        setProjects(data.projects || []);
        setCalculatedAt(data.calculatedAt || '');
        setRefreshing(Boolean(data.refreshing));
        setRefreshError(data.refreshError ? t('Не удалось обновить сводку из Битрикса') : '');
        if (data.refreshing) {
          refreshTimer.current = setTimeout(() => {
            void load(false, true);
          }, 3000);
        }
        return true;
      } catch (reason) {
        if (request.current?.id !== id) return false;
        setError(reason instanceof Error ? reason.message : t('Не удалось получить сводку'));
        return false;
      } finally {
        if (request.current?.id === id) setIsLoading(false);
      }
    },
    [memberId],
  );

  useEffect(() => {
    void load();
    return () => {
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      if (request.current) request.current.id += 1;
      request.current?.controller.abort();
    };
  }, [load]);
  const refreshFromEvent = useCallback(() => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => {
      void load(false, true);
    }, 1200);
  }, [load]);
  useSSE(memberId, refreshFromEvent);
  const matching = useMemo(
    () =>
      projects.filter((project) =>
        project.name.toLocaleLowerCase('ru').includes(query.toLocaleLowerCase('ru')),
      ),
    [projects, query],
  );
  const emptyCount = matching.filter((project) => project.taskCount === 0).length;
  // Что просрочено и горит, то выше: сводку открывают за этим.
  const shown = useMemo(
    () =>
      matching
        .filter((project) => showEmpty || query || project.taskCount > 0)
        .sort(
          (a, b) =>
            b.overdue - a.overdue ||
            b.inProgress - a.inProgress ||
            a.name.localeCompare(b.name, 'ru'),
        ),
    [matching, showEmpty, query],
  );
  const totals = useMemo(
    () => ({
      overdue: shown.reduce((sum, project) => sum + project.overdue, 0),
      overdueProjects: shown.filter((project) => project.overdue > 0).length,
      inProgress: shown.reduce((sum, project) => sum + project.inProgress, 0),
    }),
    [shown],
  );

  const statusBadges = (project: ProjectSummary) => (
    <div className="flex flex-wrap gap-x-3 gap-y-1">
      {project.overdue > 0 ? (
        <Link
          className="max-sm:inline-flex max-sm:min-h-11 max-sm:items-center"
          href={`/projects/${project.id}?view=grid&status=overdue`}
        >
          <Badge tone="danger">
            {t('Просрочено:')} {project.overdue}
          </Badge>
        </Link>
      ) : null}
      {project.inProgress > 0 ? (
        <Link
          className="max-sm:inline-flex max-sm:min-h-11 max-sm:items-center"
          href={`/projects/${project.id}?view=grid&status=active`}
        >
          <Badge tone="accent">
            {project.inProgress} {t('в работе')}
          </Badge>
        </Link>
      ) : null}
      {project.noDeadline > 0 ? (
        <Link
          className="max-sm:inline-flex max-sm:min-h-11 max-sm:items-center"
          href={`/projects/${project.id}?view=grid&status=no_deadline`}
        >
          <Badge tone="neutral">
            {project.noDeadline} {t('без срока')}
          </Badge>
        </Link>
      ) : null}
    </div>
  );

  const columns: TableColumn[] = [
    {
      key: 'name',
      label: t('Проект'),
      cell: (row) => {
        const project = row as unknown as ProjectSummary;
        return (
          <>
            <Link className="font-medium hover:underline" href={`/projects/${project.id}`}>
              {project.name}
            </Link>
            <div className="mt-1 flex gap-3 text-xs text-ink-soft">
              <span className="inline-flex items-center gap-1" title={t('Участников')}>
                <Users size={12} strokeWidth={1.7} />
                {project.membersCount}
              </span>
              {project.comments > 0 ? <span>{messages(project.comments)}</span> : null}
            </div>
          </>
        );
      },
    },
    {
      key: 'hours',
      label: t('Часы'),
      cell: (row) => {
        const project = row as unknown as ProjectSummary;
        return (
          <>
            <div className="text-sm tabular-nums">
              <span className="font-medium">{hours(project.plannedHours)}</span>
              <span className="mx-1 text-ink-soft">/</span>
              <span className="font-medium">{hours(project.actualHours)}</span>
            </div>
            <div className="text-xs text-ink-soft">{t('план / факт')}</div>
          </>
        );
      },
    },
    {
      key: 'progress',
      label: t('Прогресс'),
      cell: (row) => {
        const project = row as unknown as ProjectSummary;
        return (
          <>
            <div className="flex items-center gap-2">
              <Progress
                value={project.progress}
                label={t('Прогресс проекта «{0}»', project.name)}
                tone={project.progress === 100 ? 'success' : 'accent'}
                className="w-16"
              />
              <span className="text-xs font-medium tabular-nums">{project.progress}%</span>
            </div>
            <div className="text-xs text-ink-soft">
              {project.completed} {t('из')} {project.leafTaskCount} {t('выполнено')}
            </div>
          </>
        );
      },
    },
    {
      key: 'tasks',
      label: t('Задачи'),
      cell: (row) => {
        const project = row as unknown as ProjectSummary;
        return (
          <>
            <div className="text-xs">
              <span className="font-medium tabular-nums">{project.taskCount}</span>
              <span className="ml-1 text-ink-soft">{t('всего')}</span>
            </div>
            {/* Тут стояло «N исполнителей», хотя выводилось число задач без
                подзадач. Показываем то, что есть на самом деле. */}
            {project.parentTaskCount > 0 ? (
              <div className="text-xs text-ink-soft">
                {project.parentTaskCount} {t('с подзадачами')}
              </div>
            ) : null}
          </>
        );
      },
    },
    {
      key: 'status',
      label: t('Статус'),
      cell: (row) => statusBadges(row as unknown as ProjectSummary),
    },
    {
      key: 'changedAt',
      label: t('Изменения'),
      cell: (row) => {
        const project = row as unknown as ProjectSummary;
        return (
          <span className="text-xs text-ink-soft">
            {project.changedAt
              ? CHANGED_FORMAT.format(new Date(project.changedAt))
              : t('Нет задач')}
          </span>
        );
      },
    },
  ];

  // Выгружаем то, что видно в таблице: фильтр по названию и дате уже применён.
  const exportCsv = () =>
    downloadCsv(`projects-summary-${new Date().toISOString().slice(0, 10)}.csv`, [
      [
        t('Проект'),
        t('Участников'),
        t('Задач'),
        t('Выполнено'),
        t('В работе'),
        t('Просрочено'),
        t('Без срока'),
        t('Комментариев'),
        t('План, ч'),
        t('Факт, ч'),
        t('Прогресс, %'),
        t('Последнее изменение'),
      ],
      ...shown.map((project) => [
        project.name,
        project.membersCount,
        project.taskCount,
        project.completed,
        project.inProgress,
        project.overdue,
        project.noDeadline,
        project.comments,
        project.plannedHours,
        project.actualHours,
        project.progress,
        project.changedAt || '',
      ]),
    ]);

  const datesEmpty = !fromDate && !toDate;
  const emptyLabel = query.trim()
    ? t('Проекты не найдены')
    : datesEmpty
      ? t('Проектов пока нет')
      : t('Нет данных за период');
  return (
    <div className="min-h-dvh bg-canvas pb-12">
      <PageHeader
        title={t('Сводка по проектам')}
        description={
          // Без дат sums идут по всему периоду: подпись отделяет их от «списаний нет».
          datesEmpty
            ? t('План, факт и операционный статус по задачам проектов — за всё время')
            : t('План, факт и операционный статус по задачам проектов')
        }
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={exportCsv}
              disabled={!shown.length}
              title={t('Выгрузить в CSV проекты, которые сейчас в таблице')}
              icon={<Download size={14} strokeWidth={1.7} />}
            >
              <span className="hidden sm:inline">CSV</span>
            </Button>
            <RefreshButton
              label={t('Обновить')}
              doneText={t('Обновление запущено')}
              busy={isLoading || refreshing}
              onRefresh={async () => {
                if (!(await load(true))) throw new Error('refresh failed');
              }}
            />
          </div>
        }
      />
      <div className="space-y-3 px-4 py-4 lg:px-6">
        <Card padding="none">
          <div className="flex flex-wrap items-center gap-2 p-3">
            <TextField
              variant="boxed"
              size="sm"
              className="w-full sm:w-56 lg:w-auto lg:min-w-64 lg:flex-1"
              placeholder={t('Найти проект…')}
              aria-label={t('Найти проект')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <div className="flex items-center gap-1.5 text-xs">
              <span className="shrink-0 text-ink-soft">{t('По дате:')}</span>
              <SelectField
                size="sm"
                variant="boxed"
                className="w-32"
                value={dateField}
                onChange={(event) => setDateField(event.target.value as 'changed' | 'created')}
                options={[
                  { value: 'changed', label: t('изменения') },
                  { value: 'created', label: t('создания') },
                ]}
                aria-label={t('Считать по дате')}
              />
            </div>
            <div className="flex w-full flex-col gap-1 text-xs sm:w-auto sm:flex-row sm:items-center sm:gap-1.5">
              <span className="shrink-0 text-ink-soft">{t('Период:')}</span>
              <div className="grid w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-1 sm:w-auto sm:grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)]">
                <label htmlFor="summary-date-from" className="text-ink-soft">
                  {t('с')}
                </label>
                <DateField
                  id="summary-date-from"
                  variant="boxed"
                  size="sm"
                  value={fromDate}
                  onChange={setFromDate}
                  className="w-full min-w-0 sm:w-40"
                  aria-label={t('Начальная дата периода')}
                />
                <label htmlFor="summary-date-to" className="text-ink-soft">
                  {t('по')}
                </label>
                <DateField
                  id="summary-date-to"
                  variant="boxed"
                  size="sm"
                  value={toDate}
                  onChange={setToDate}
                  className="w-full min-w-0 sm:w-40"
                  aria-label={t('Конечная дата периода')}
                />
              </div>
            </div>
            <Button
              variant="secondary"
              size="sm"
              className={toolbarControl}
              onClick={() => void load(false)}
              disabled={isLoading}
            >
              {t('Применить')}
            </Button>
            {/* Сброс периода ничего не удаляет — красный тут пугал зря. */}
            <Button
              variant="quiet"
              size="sm"
              className={toolbarControl}
              disabled={!fromDate && !toDate}
              onClick={() => {
                setFromDate('');
                setToDate('');
                filtersRef.current = { fromDate: '', toDate: '', dateField };
                void load(false);
              }}
            >
              {t('Сбросить')}
            </Button>
          </div>
          {!isLoading && !error ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line px-3 py-2 text-xs">
              <span className="text-ink-soft">
                {t('Просрочено:')}{' '}
                <span
                  className={`font-bold tabular-nums ${totals.overdue > 0 ? 'text-danger-text' : 'text-ink'}`}
                >
                  {totals.overdue}
                </span>
                {totals.overdueProjects > 0 ? ` ${t('в проектах:')} ${totals.overdueProjects}` : ''}
              </span>
              <span className="text-ink-soft">
                {t('В работе:')}{' '}
                <span className="font-bold tabular-nums text-ink">{totals.inProgress}</span>
              </span>
              {emptyCount > 0 || showEmpty ? (
                <Button
                  variant="quiet"
                  size="sm"
                  className="sm:ml-auto"
                  aria-pressed={showEmpty}
                  onClick={() => setShowEmpty((value) => !value)}
                >
                  {showEmpty
                    ? t('Скрыть проекты без задач')
                    : t('Показать проекты без задач ({0})', emptyCount)}
                </Button>
              ) : null}
            </div>
          ) : null}
          {refreshError && !error ? (
            <p className="px-6 pt-4 text-sm text-danger-text">{refreshError}</p>
          ) : null}
          {error ? (
            <p className="p-6 text-sm text-danger-text">{error}</p>
          ) : isLoading || isMobile === null ? (
            <LoadingState />
          ) : (
            <>
              {shown.length === 0 ? (
                <p className="px-6 py-10 text-center text-sm text-ink-soft">{emptyLabel}</p>
              ) : isMobile ? (
                <div className="divide-y divide-line">
                  {shown.map((project) => (
                    <article
                      key={project.id}
                      className="space-y-3 py-3 [content-visibility:auto] [contain-intrinsic-size:auto_220px]"
                    >
                      <div>
                        <Link
                          className="inline-block py-3 font-medium leading-snug hover:underline md:py-0"
                          href={`/projects/${project.id}`}
                        >
                          {project.name}
                        </Link>
                        <div className="mt-1 flex gap-2 text-xs text-ink-soft">
                          <span className="inline-flex items-center gap-1">
                            <Users size={12} strokeWidth={1.7} />
                            {project.membersCount}
                          </span>
                          {project.comments > 0 ? <span>{messages(project.comments)}</span> : null}
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-3 text-sm">
                        <div>
                          <p className="font-medium">
                            {hours(project.plannedHours)} / {hours(project.actualHours)}
                          </p>
                          <p className="text-xs text-ink-soft">{t('план / факт')}</p>
                        </div>
                        <div>
                          <p className="font-medium">
                            {project.progress}
                            {t('% выполнено')}
                          </p>
                          <p className="text-xs text-ink-soft">
                            {project.completed} {t('из')} {project.leafTaskCount}{' '}
                            {pluralRu(project.leafTaskCount, TASK_FORMS)}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1">{statusBadges(project)}</div>
                    </article>
                  ))}
                </div>
              ) : (
                <Table
                  columns={columns}
                  rows={shown as unknown as Record<string, unknown>[]}
                  rowKey={(row) => (row as unknown as ProjectSummary).id}
                  emptyLabel={emptyLabel}
                />
              )}
            </>
          )}
        </Card>
        {calculatedAt ? (
          <p className="text-xs text-ink-soft">
            {t('Рассчитано:')}{' '}
            {/* <time>, чтобы скриншот-тесты могли маскировать текущее время как остальные даты. */}
            <time dateTime={new Date(calculatedAt).toISOString()}>
              {dateFormat({ timeStyle: 'medium' }).format(new Date(calculatedAt))}
            </time>
          </p>
        ) : null}
      </div>
    </div>
  );
}
