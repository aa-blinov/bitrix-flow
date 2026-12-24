'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BxTask } from '@/types/bitrix';
import { convertBxTask, useKanbanStore } from '@/store/kanban';
import { useIsMobile } from '@/hooks/useIsMobile';
import { useTaskUrl } from '@/hooks/useTaskUrl';
import { TaskCard } from '@/components/kanban/TaskCard';
import LazyTaskModal from '@/components/LazyTaskModal';
import RefreshButton from '@/components/RefreshButton';
import BoardHeader, {
  BOARD_COLUMN_CLASS,
  BOARD_ROW_CLASS,
  BoardColumn,
  BoardSwitch,
  MobileStageChips,
} from '@/components/BoardHeader';
import LoadingState from '@/components/LoadingState';
import { Filter } from 'lucide-react';
import { Button } from '@/components/monos/Button';
import { Badge } from '@/components/monos/Badge';
import { Drawer } from '@/components/monos/Drawer';
import { Notice } from '@/components/monos/Notice';
import { EmptyState } from '@/components/monos/EmptyState';
import { SelectField } from '@/components/monos/SelectField';
import { SearchField } from '@/components/monos/SearchField';
import {
  DISCOVERY_STAGES,
  discoveryStatusFromTags,
  hasDiscoveryStatusTag,
  type DiscoveryStatus,
} from '@/lib/discovery-shared';
import { useTaskToasts } from '@/components/monos/toast';
import { t } from '@/lib/i18n';

type ColumnState = {
  tasks: BxTask[];
  total: number;
  nextOffset: number | null;
  error: string | null;
};

const emptyColumns = (): Record<DiscoveryStatus, ColumnState> => ({
  initiative: { tasks: [], total: 0, nextOffset: null, error: null },
  rnd: { tasks: [], total: 0, nextOffset: null, error: null },
  requirements: { tasks: [], total: 0, nextOffset: null, error: null },
  uiux: { tasks: [], total: 0, nextOffset: null, error: null },
  ready: { tasks: [], total: 0, nextOffset: null, error: null },
});

const uniqueTasks = (current: BxTask[], incoming: BxTask[]) => {
  const ids = new Set(current.map((task) => task.id));
  return [...current, ...incoming.filter((task) => !ids.has(task.id))];
};

export default function DiscoveryBoard() {
  const projects = useKanbanStore((state) => state.projects);
  const users = useKanbanStore((state) => state.users);
  const allTasks = useKanbanStore((state) => state.allTasks);
  const tasks = useKanbanStore((state) => state.tasks);
  const selectedTaskId = useKanbanStore((state) => state.selectedTaskId);
  const tasksVersion = useKanbanStore((state) => state.tasksVersion);
  const rememberTask = useKanbanStore((state) => state.rememberTask);
  const updateDiscoveryTask = useKanbanStore((state) => state.updateDiscoveryTask);
  const { openTask, closeTask } = useTaskUrl();
  const toasts = useTaskToasts();
  const isMobile = useIsMobile();

  const [columns, setColumns] = useState(emptyColumns);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [projectId, setProjectId] = useState('all');
  const [client, setClient] = useState('all');
  const [assigneeId, setAssigneeId] = useState('all');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<DiscoveryStatus | null>(null);
  const requestSeq = useRef(0);
  const moveGenerations = useRef(new Map<string, number>());
  const clients = [
    ...new Set(projects.map((project) => project.client).filter(Boolean)),
  ] as string[];

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  const params = useCallback(() => {
    const value = new URLSearchParams({ board: '1', discovery: '1', limit: '100' });
    if (debouncedQuery) value.set('query', debouncedQuery);
    if (projectId !== 'all') value.set('projectId', projectId);
    if (client !== 'all') value.set('client', client);
    if (assigneeId !== 'all') value.set('assigneeId', assigneeId);
    value.set(
      'columns',
      JSON.stringify(
        DISCOVERY_STAGES.filter((stage) => stage.id !== 'rnd').map((stage) => ({
          id: stage.id,
          discoveryStage: stage.id,
          ...(stage.id === 'initiative' ? { includeDiscoveryConflicts: true } : {}),
        })),
      ),
    );
    return value;
  }, [assigneeId, client, debouncedQuery, projectId]);

  const load = useCallback(async () => {
    const seq = ++requestSeq.current;
    setLoading(true);
    try {
      const response = await fetch(`/api/tasks/all?${params().toString()}`);
      const data = await response.json().catch(() => null);
      if (!response.ok)
        throw new Error(data?.message || data?.error || t('Не удалось загрузить Discovery'));
      if (seq !== requestSeq.current) return;
      const next = emptyColumns();
      for (const column of data.columns || []) {
        const status = column.id as DiscoveryStatus;
        if (!next[status]) continue;
        const mapped = (column.tasks || []).map(convertBxTask) as BxTask[];
        mapped.forEach(rememberTask);
        next[status] = {
          tasks: mapped,
          total: Number(column.total) || 0,
          nextOffset: column.nextOffset ?? null,
          error: null,
        };
      }
      setColumns(next);
    } catch (error) {
      if (seq !== requestSeq.current) return;
      const message = error instanceof Error ? error.message : t('Не удалось загрузить Discovery');
      setColumns(
        (current) =>
          Object.fromEntries(
            Object.entries(current).map(([key, value]) => [key, { ...value, error: message }]),
          ) as Record<DiscoveryStatus, ColumnState>,
      );
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [params, rememberTask]);

  useEffect(() => {
    void load();
  }, [load, tasksVersion]);

  const loadMore = useCallback(
    async (status: DiscoveryStatus) => {
      const current = columns[status];
      if (!current.nextOffset) return;
      const seq = requestSeq.current;
      const requestKey = params().toString();
      const value = params();
      value.delete('board');
      value.delete('columns');
      value.set('discoveryStatus', status);
      if (status === 'initiative') value.set('includeDiscoveryConflicts', '1');
      value.set('offset', String(current.nextOffset));
      const response = await fetch(`/api/tasks/all?${value.toString()}`);
      const data = await response.json().catch(() => null);
      if (seq !== requestSeq.current || requestKey !== params().toString()) return;
      if (!response.ok)
        throw new Error(data?.message || data?.error || t('Не удалось загрузить задачи'));
      const mapped = (data.tasks || []).map(convertBxTask) as BxTask[];
      mapped.forEach(rememberTask);
      setColumns((prev) => ({
        ...prev,
        [status]: {
          ...prev[status],
          tasks: uniqueTasks(prev[status].tasks, mapped),
          nextOffset: data.nextOffset ?? null,
          error: null,
        },
      }));
    },
    [columns, params, rememberTask],
  );

  const move = useCallback(
    async (task: BxTask, target: DiscoveryStatus) => {
      const source =
        (Object.entries(columns).find(([, column]) =>
          column.tasks.some((item) => item.id === task.id),
        )?.[0] as DiscoveryStatus | undefined) || discoveryStatusFromTags(task.tags || []);
      if (!source || source === target) return;
      const generation = (moveGenerations.current.get(task.id) || 0) + 1;
      moveGenerations.current.set(task.id, generation);
      setColumns((current) => {
        const next = Object.fromEntries(
          Object.entries(current).map(([key, value]) => [
            key,
            { ...value, tasks: value.tasks.filter((item) => item.id !== task.id) },
          ]),
        ) as Record<DiscoveryStatus, ColumnState>;
        next[target] = {
          ...next[target],
          tasks: [task, ...next[target].tasks],
          total: next[target].total + 1,
        };
        if (next[source].total > 0) next[source].total -= 1;
        return next;
      });
      try {
        const result = await updateDiscoveryTask(task.id, { status: target });
        if (moveGenerations.current.get(task.id) !== generation) return;
        if (result.transitioned) {
          toasts.saved(t('Задача передана в Delivery Backlog'));
          setColumns(
            (current) =>
              Object.fromEntries(
                Object.entries(current).map(([key, value]) => [
                  key,
                  {
                    ...value,
                    tasks: value.tasks.filter((item) => item.id !== task.id),
                    total: key === target ? Math.max(0, value.total - 1) : value.total,
                  },
                ]),
              ) as Record<DiscoveryStatus, ColumnState>,
          );
        }
      } catch (error) {
        if (moveGenerations.current.get(task.id) !== generation) return;
        const message = error instanceof Error ? error.message : t('Не удалось переместить задачу');
        const state = useKanbanStore.getState();
        const fresh =
          state.tasks.find((item) => item.id === task.id) ||
          state.allTasks.find((item) => item.id === task.id);
        const rollbackStatus = fresh ? discoveryStatusFromTags(fresh.tags || []) : source;
        setColumns((current) => {
          const next = Object.fromEntries(
            Object.entries(current).map(([key, value]) => [
              key,
              {
                ...value,
                tasks: value.tasks.filter((item) => item.id !== task.id),
                total: key === target ? Math.max(0, value.total - 1) : value.total,
              },
            ]),
          ) as Record<DiscoveryStatus, ColumnState>;
          if (rollbackStatus)
            next[rollbackStatus] = {
              ...next[rollbackStatus],
              tasks: [fresh || task, ...next[rollbackStatus].tasks],
              total: next[rollbackStatus].total + 1,
              error: message,
            };
          return next;
        });
        void load();
      } finally {
        if (moveGenerations.current.get(task.id) === generation)
          moveGenerations.current.delete(task.id);
      }
    },
    [columns, load, toasts, updateDiscoveryTask],
  );

  const orderedIds = useMemo(
    () => DISCOVERY_STAGES.flatMap((stage) => columns[stage.id].tasks.map((task) => task.id)),
    [columns],
  );
  const selectedTask = [...tasks, ...allTasks].find((task) => task.id === selectedTaskId) || null;
  const avatars = useMemo(() => new Map(users.map((user) => [user.id, user.icon])), [users]);
  const total = Object.values(columns).reduce((sum, column) => sum + column.total, 0);

  // Пейджер стадий для узких экранов (колонки w-full до lg): чипы листают колонки
  // по клику и подсвечивают текущую при свайпе, иначе без свайпа стадии не найти.
  const rowRef = useRef<HTMLDivElement>(null);
  const [activeStageIdx, setActiveStageIdx] = useState(0);
  const visibleStages = useMemo(() => DISCOVERY_STAGES.filter((stage) => stage.id !== 'rnd'), []);
  const selectStage = (index: number) => {
    setActiveStageIdx(index);
    const row = rowRef.current;
    const column = row?.children[index] as HTMLElement | undefined;
    if (row && column)
      row.scrollTo({ left: Math.max(0, column.offsetLeft - 16), behavior: 'smooth' });
  };
  const onRowScroll = () => {
    const row = rowRef.current;
    if (!row) return;
    let best = 0;
    let bestDistance = Infinity;
    for (let i = 0; i < row.children.length; i += 1) {
      const child = row.children[i] as HTMLElement;
      const distance = Math.abs(child.offsetLeft - 16 - row.scrollLeft);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = i;
      }
    }
    setActiveStageIdx(best);
  };

  const renderColumn = (stage: (typeof DISCOVERY_STAGES)[number]) => {
    const column = columns[stage.id];
    return (
      <BoardColumn
        key={stage.id}
        aria-label={t(stage.label)}
        data-discovery-stage={stage.id}
        dragOver={dragOver === stage.id}
        onDragOver={(event) => {
          event.preventDefault();
          setDragOver(stage.id);
        }}
        onDragLeave={() => setDragOver((current) => (current === stage.id ? null : current))}
        onDrop={(event) => {
          event.preventDefault();
          setDragOver(null);
          const id = event.dataTransfer.getData('text/plain') || draggingId;
          const task = Object.values(columns)
            .flatMap((item) => item.tasks)
            .find((item) => item.id === id);
          if (task) void move(task, stage.id);
        }}
        title={t(stage.label)}
        count={column.total}
        className={BOARD_COLUMN_CLASS}
      >
        {column.tasks.map((task) => (
          <TaskCard
            key={task.id}
            task={task}
            avatarUrl={task.assigneeId ? avatars.get(task.assigneeId) : undefined}
            onDragStart={(event, id) => {
              event.dataTransfer.setData('text/plain', id);
              event.dataTransfer.effectAllowed = 'move';
              setDraggingId(id);
            }}
            onDragEnd={() => {
              setDraggingId(null);
              setDragOver(null);
            }}
            onClick={() => openTask(task.id)}
            isDragging={draggingId === task.id}
            stages={DISCOVERY_STAGES.map((item) => ({ id: item.id, name: t(item.label) }))}
            currentMoveId={discoveryStatusFromTags(task.tags || []) || undefined}
            statusWarning={
              hasDiscoveryStatusTag(task.tags || []) && !discoveryStatusFromTags(task.tags || [])
                ? t('Конфликт статуса Discovery')
                : undefined
            }
            moveLabel={t('Переместить в статус Discovery')}
            quickEditFields={['title', 'status', 'assignee', 'prio', 'size', 'deadline']}
            onMoveToStage={(id, target) => {
              const moved = column.tasks.find((item) => item.id === id);
              if (moved) void move(moved, target as DiscoveryStatus);
            }}
          />
        ))}
        {column.nextOffset && (
          <Button
            variant="quiet"
            size="md"
            full
            onClick={() => void loadMore(stage.id).catch(() => void load())}
          >
            {t('Показать ещё')}
          </Button>
        )}
        {column.error && <Notice tone="danger">{column.error}</Notice>}
      </BoardColumn>
    );
  };

  // Селекты фильтров: на компьютере в тулбаре, на телефоне в нижней шторке.
  const filterSelects = (
    <>
      <SelectField
        variant="boxed"
        size="sm"
        aria-label={t('Проект')}
        value={projectId}
        onChange={(event) => setProjectId(event.target.value)}
        options={[
          { value: 'all', label: t('Все проекты') },
          ...projects.map((project) => ({ value: project.id, label: project.name })),
        ]}
      />
      <SelectField
        variant="boxed"
        size="sm"
        aria-label={t('Клиент')}
        value={client}
        onChange={(event) => setClient(event.target.value)}
        options={[
          { value: 'all', label: t('Все клиенты') },
          { value: 'none', label: t('Без клиента') },
          ...clients.map((value) => ({ value, label: value })),
        ]}
      />
      <SelectField
        variant="boxed"
        size="sm"
        aria-label={t('Исполнитель')}
        value={assigneeId}
        onChange={(event) => setAssigneeId(event.target.value)}
        options={[
          { value: 'all', label: t('Все исполнители') },
          { value: 'none', label: t('Не назначен') },
          ...users.map((user) => ({ value: user.id, label: user.name })),
        ]}
      />
    </>
  );
  const activeFilterCount = [projectId, client, assigneeId].filter(
    (value) => value !== 'all',
  ).length;

  return (
    <div className="flex min-h-[calc(100dvh-var(--page-header-h,0px)-2rem)] flex-col bg-canvas">
      <BoardHeader
        leadingFullRowOnMobile
        leading={
          <BoardSwitch
            items={[
              { href: '/discovery', label: t('Discovery'), active: true },
              { href: '/rnd', label: t('R&D') },
            ]}
          />
        }
        loading={loading}
        search={
          <SearchField
            value={query}
            onChange={setQuery}
            placeholder={t('Поиск в Discovery')}
            label={t('Поиск в Discovery')}
            size="sm"
            className="w-full"
          />
        }
        filters={
          <>
            <div className="max-sm:hidden sm:contents">{filterSelects}</div>
            <Button
              variant="secondary"
              size="sm"
              className="h-11 sm:hidden"
              aria-pressed={activeFilterCount > 0}
              onClick={() => setFiltersOpen(true)}
            >
              <Filter size={16} strokeWidth={1.7} className="shrink-0" aria-hidden="true" />
              <span className="sr-only">{t('Фильтры')}</span>
            </Button>
          </>
        }
        actions={<RefreshButton onRefresh={load} busy={loading} />}
      />

      {isMobile && (
        <Drawer
          open={filtersOpen}
          onClose={() => setFiltersOpen(false)}
          side="bottom"
          title={t('Фильтры')}
          className="lg:hidden"
        >
          <div className="flex flex-col gap-3 [&_[data-slot=select-trigger]]:h-11 [&_button]:w-full">
            {filterSelects}
          </div>
        </Drawer>
      )}

      {loading && total === 0 ? (
        <LoadingState label={t('Загружаем Discovery…')} />
      ) : total === 0 && !Object.values(columns).some((column) => column.error) ? (
        <EmptyState
          className="flex-1"
          title={t('Пока нет задач')}
          description={t('Создайте первую или выберите статус в карточке задачи.')}
        />
      ) : isMobile === null ? (
        <LoadingState />
      ) : (
        <>
          <MobileStageChips
            className="lg:hidden"
            stages={visibleStages.map((stage) => ({
              id: stage.id,
              name: t(stage.label),
              count: columns[stage.id]?.total ?? columns[stage.id]?.tasks.length ?? 0,
            }))}
            activeIndex={activeStageIdx}
            onSelect={selectStage}
          />
          <div ref={rowRef} onScroll={onRowScroll} className={`${BOARD_ROW_CLASS} min-h-0 flex-1`}>
            {visibleStages.map((stage) => renderColumn(stage))}
          </div>
        </>
      )}

      <LazyTaskModal
        task={selectedTask}
        onClose={closeTask}
        taskIds={orderedIds}
        onNavigate={openTask}
      />
    </div>
  );
}
