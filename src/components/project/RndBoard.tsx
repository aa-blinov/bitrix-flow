'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import type { BxTask } from '@/types/bitrix';
import { convertBxTask, useKanbanStore } from '@/store/kanban';
import { useTaskUrl } from '@/hooks/useTaskUrl';
import LazyTaskModal from '@/components/LazyTaskModal';
import RefreshButton from '@/components/RefreshButton';
import { Badge } from '@/components/monos/Badge';
import { Button } from '@/components/monos/Button';
import { Notice } from '@/components/monos/Notice';
import { SelectField } from '@/components/monos/SelectField';
import { Spinner } from '@/components/monos/Spinner';
import { TextField } from '@/components/monos/TextField';
import { TaskTypePriority } from '@/components/TaskTypePriority';
import { RND_SOURCES, type RndSource, type RndState } from '@/lib/workflow-shared';
import { SPRINT_CAPACITY_HOURS, prioFromTags } from '@/lib/sprint-shared';
import { t } from '@/lib/i18n';

const STATES: RndState[] = ['queue', 'active', 'review', 'done', 'parked'];
const STATE_LABELS: Record<RndState, string> = {
  queue: 'В очереди',
  active: 'В работе',
  review: 'На приёмке',
  done: 'Завершено',
  parked: 'Отложено',
};
const SOURCE_LABELS: Record<RndSource, string> = {
  product: 'Продукт',
  market: 'Рынок и клиенты',
  tech: 'Технологии',
};
const PRIO_ORDER: Record<string, number> = { P1: 0, P2: 1, P3: 2 };

export default function RndBoard() {
  const projects = useKanbanStore((state) => state.projects);
  const users = useKanbanStore((state) => state.users);
  const allTasks = useKanbanStore((state) => state.allTasks);
  const selectedTaskId = useKanbanStore((state) => state.selectedTaskId);
  const setSelectedTask = useKanbanStore((state) => state.setSelectedTask);
  const tasksVersion = useKanbanStore((state) => state.tasksVersion);
  const searchParams = useSearchParams();
  const rememberTask = useKanbanStore((state) => state.rememberTask);
  const { openTask, closeTask } = useTaskUrl();
  const [tasks, setTasks] = useState<BxTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [projectId, setProjectId] = useState('all');
  const [client, setClient] = useState('all');
  const [assigneeId, setAssigneeId] = useState('all');
  const [source, setSource] = useState('all');
  const requestSeq = useRef(0);
  const clients = [
    ...new Set(projects.map((project) => project.client).filter(Boolean)),
  ] as string[];

  useEffect(() => {
    const taskId = searchParams.get('task');
    if (taskId) setSelectedTask(taskId);
  }, [searchParams, setSelectedTask]);

  const load = useCallback(async () => {
    const seq = ++requestSeq.current;
    setLoading(true);
    setError('');
    try {
      const all: BxTask[] = [];
      let offset = 0;
      let total = Infinity;
      while (offset < total) {
        const params = new URLSearchParams({
          discovery: '1',
          discoveryStatus: 'rnd',
          limit: '100',
          offset: String(offset),
          sorts: 'created:asc',
        });
        if (query.trim()) params.set('query', query.trim());
        if (projectId !== 'all') params.set('projectId', projectId);
        if (client !== 'all') params.set('client', client);
        if (assigneeId !== 'all') params.set('assigneeId', assigneeId);
        if (source !== 'all') params.set('rndSource', source);
        const response = await fetch(`/api/tasks/all?${params.toString()}`);
        const data = await response.json().catch(() => null);
        if (!response.ok)
          throw new Error(data?.message || data?.error || t('Не удалось загрузить R&D'));
        const page = (data.tasks || []).map(convertBxTask) as BxTask[];
        page.forEach(rememberTask);
        all.push(...page);
        total = Number(data.total) || all.length;
        if (!page.length) break;
        offset += page.length;
      }
      if (seq === requestSeq.current) setTasks(all);
    } catch (loadError) {
      if (seq === requestSeq.current)
        setError(loadError instanceof Error ? loadError.message : t('Не удалось загрузить R&D'));
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [assigneeId, client, projectId, query, rememberTask, source]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 250);
    return () => window.clearTimeout(timer);
  }, [load, tasksVersion]);

  const grouped = useMemo(() => {
    const map = new Map<RndState, BxTask[]>(STATES.map((state) => [state, []]));
    for (const task of tasks) {
      const state = (task.rndState || 'queue') as RndState;
      map.get(state)?.push(task);
    }
    for (const list of map.values())
      list.sort(
        (a, b) =>
          (PRIO_ORDER[prioFromTags(a.tags || []) || ''] ?? 3) -
            (PRIO_ORDER[prioFromTags(b.tags || []) || ''] ?? 3) ||
          (a.rndLimit || 0) - (b.rndLimit || 0),
      );
    return map;
  }, [tasks]);

  const capacity = useMemo(() => {
    const active = tasks.filter(
      (task) => !task.parentId && (task.rndState === 'active' || task.rndState === 'review'),
    );
    const people = new Map<string, number>();
    for (const task of active)
      people.set(
        task.assigneeId || 'unassigned',
        (people.get(task.assigneeId || 'unassigned') || 0) + (task.rndLimit || 0),
      );
    const assigned = [...people.entries()].filter(([id]) => id !== 'unassigned');
    const load = assigned.reduce((sum, [, hours]) => sum + hours, 0);
    const limit = assigned.length * SPRINT_CAPACITY_HOURS;
    const queue = tasks
      .filter((task) => !task.parentId && task.rndState === 'queue')
      .reduce((sum, task) => sum + (task.rndLimit || 0), 0);
    return { load, limit, queue, people: assigned };
  }, [tasks]);

  const selectedTask =
    tasks.find((task) => task.id === selectedTaskId) ||
    allTasks.find((task) => task.id === selectedTaskId) ||
    null;
  const orderedIds = STATES.flatMap((state) => (grouped.get(state) || []).map((task) => task.id));

  return (
    <div className="flex min-h-[calc(100dvh-var(--page-header-h,0px)-2rem)] flex-col bg-canvas">
      <div className="sticky top-[var(--page-header-h,0px)] z-10 space-y-2 border-b border-line bg-canvas/95 px-4 py-2 backdrop-blur lg:px-6">
        <div className="flex flex-wrap items-center gap-2">
          <TextField
            variant="boxed"
            size="sm"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('Поиск в R&D')}
            aria-label={t('Поиск в R&D')}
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
          <SelectField
            variant="boxed"
            size="sm"
            aria-label={t('Источник исследования')}
            value={source}
            onChange={(event) => setSource(event.target.value)}
            options={[
              { value: 'all', label: t('Все источники') },
              ...RND_SOURCES.map((value) => ({ value, label: t(SOURCE_LABELS[value]) })),
            ]}
          />
          <RefreshButton onRefresh={load} busy={loading} />
        </div>
        <p className="text-xs text-ink-soft">
          {t('R&D: {0} из {1} ч, очередь {2} ч', capacity.load, capacity.limit, capacity.queue)}
          {capacity.people.some(([, hours]) => hours > SPRINT_CAPACITY_HOURS)
            ? ` · ${t('Есть перегруз')}`
            : ''}
        </p>
      </div>

      {error ? (
        <div className="p-4">
          <Notice tone="danger">
            {error}{' '}
            <Button size="sm" variant="text" onClick={() => void load()}>
              {t('Повторить')}
            </Button>
          </Notice>
        </div>
      ) : loading && tasks.length === 0 ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-sm text-ink-soft">
          <Spinner size="sm" /> {t('Загружаем R&D…')}
        </div>
      ) : tasks.length === 0 ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <Notice>
            {t('В очереди R&D пока нет задач. Создайте первую или переведите инициативу в R&D.')}
          </Notice>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto p-4">
          {STATES.map((state) => (
            <section
              key={state}
              aria-label={t(STATE_LABELS[state])}
              className="w-72 shrink-0 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-ink">{t(STATE_LABELS[state])}</h2>
                <Badge tone="neutral">{grouped.get(state)?.length || 0}</Badge>
              </div>
              {(grouped.get(state) || []).map((task) => (
                <button
                  key={task.id}
                  type="button"
                  onClick={() => openTask(task.id)}
                  className="block w-full space-y-2 rounded-ui border border-line bg-surface p-3 text-left hover:border-line-strong"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="min-w-0 flex-1 text-sm font-medium text-ink">
                      {task.title}
                    </span>
                    <TaskTypePriority tags={task.tags} />
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-ink-soft">
                    {task.rndSource && <span>{t(SOURCE_LABELS[task.rndSource as RndSource])}</span>}
                    {task.rndLimit ? <span>{t('Лимит: {0} ч', task.rndLimit)}</span> : null}
                    {task.assigneeName && <span>{task.assigneeName}</span>}
                    {task.client && <span>{task.client}</span>}
                  </div>
                </button>
              ))}
            </section>
          ))}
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
