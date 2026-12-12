'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import Link from 'next/link';
import type { BxTask } from '@/types/bitrix';
import { convertBxTask, useKanbanStore } from '@/store/kanban';
import { useIsMobile } from '@/hooks/useIsMobile';
import { useTaskUrl } from '@/hooks/useTaskUrl';
import { TaskCard } from '@/components/kanban/TaskCard';
import LazyTaskModal from '@/components/LazyTaskModal';
import RefreshButton from '@/components/RefreshButton';
import { Button } from '@/components/monos/Button';
import { Notice } from '@/components/monos/Notice';
import { SelectField } from '@/components/monos/SelectField';
import { Spinner } from '@/components/monos/Spinner';
import { TextField } from '@/components/monos/TextField';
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

  const renderColumn = (stage: (typeof DISCOVERY_STAGES)[number], mobile: boolean) => {
    const column = columns[stage.id];
    return (
      <section
        key={stage.id}
        aria-label={t(stage.label)}
        data-discovery-stage={stage.id}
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
        className={
          mobile
            ? 'min-w-0 rounded-ui border border-line bg-surface-2 p-3'
            : `flex h-full min-h-0 w-[20rem] shrink-0 flex-col rounded-ui border bg-surface-2 lg:w-auto lg:flex-[1_0_14rem] lg:max-w-[22rem] ${
                dragOver === stage.id ? 'border-accent bg-accent/10' : 'border-line'
              }`
        }
      >
        <header className="mb-3 flex items-center justify-between gap-2 px-1">
          <h2 className="min-w-0 truncate text-sm font-bold text-ink" title={t(stage.label)}>
            {t(stage.label)}
          </h2>
          <span className="shrink-0 text-xs text-ink-faint">{column.total}</span>
        </header>
        <div className={mobile ? 'space-y-2' : 'min-h-0 flex-1 space-y-2 overflow-y-auto pr-1'}>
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
              variant="secondary"
              size="sm"
              className="w-full"
              icon={<Plus size={14} strokeWidth={1.7} />}
              onClick={() => void loadMore(stage.id).catch(() => void load())}
            >
              {t('Показать ещё')}
            </Button>
          )}
        </div>
        {column.error && (
          <div className="mt-2">
            <Notice tone="danger">{column.error}</Notice>
          </div>
        )}
      </section>
    );
  };

  return (
    <div className="flex min-h-[calc(100dvh-var(--page-header-h,0px)-2rem)] flex-col bg-canvas">
      <div className="sticky top-[var(--page-header-h,0px)] z-10 border-b border-line bg-canvas/95 px-4 py-2 backdrop-blur lg:px-6">
        <div className="flex flex-wrap items-center gap-2">
          <TextField
            variant="boxed"
            size="sm"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('Поиск в Discovery')}
            aria-label={t('Поиск в Discovery')}
            className="min-w-48 flex-1"
          />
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
          {/* Обновление сразу за поиском: в конце строки на телефоне оно оставалось сиротой на отдельной строке. */}
          <RefreshButton onRefresh={load} busy={loading} />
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
          <Link
            href="/rnd"
            className="inline-flex h-9 items-center rounded-ui border border-line px-3 text-xs font-medium text-ink-soft hover:text-ink"
          >
            {t('R&D')}
          </Link>
        </div>
      </div>

      {loading && total === 0 ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-sm text-ink-soft">
          <Spinner size="sm" /> {t('Загружаем Discovery…')}
        </div>
      ) : total === 0 && !Object.values(columns).some((column) => column.error) ? (
        <div className="px-4 pt-8 sm:px-6">
          <Notice>
            {t(
              'В Discovery пока нет задач. Создайте первую или выберите статус в карточке задачи.',
            )}
          </Notice>
        </div>
      ) : isMobile === null ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-sm text-ink-soft">
          <Spinner size="sm" /> {t('Загрузка…')}
        </div>
      ) : isMobile ? (
        <div className="space-y-3 p-3">
          {DISCOVERY_STAGES.filter((stage) => stage.id !== 'rnd').map((stage) =>
            renderColumn(stage, true),
          )}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto p-4 xl:gap-4">
          {DISCOVERY_STAGES.filter((stage) => stage.id !== 'rnd').map((stage) =>
            renderColumn(stage, false),
          )}
        </div>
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
