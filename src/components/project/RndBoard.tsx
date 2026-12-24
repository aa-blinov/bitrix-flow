'use client';

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import type { BxTask } from '@/types/bitrix';
import { convertBxTask, useKanbanStore } from '@/store/kanban';
import { useTaskUrl } from '@/hooks/useTaskUrl';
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
import { useIsMobile } from '@/hooks/useIsMobile';
import { Badge } from '@/components/monos/Badge';
import { Button } from '@/components/monos/Button';
import { Drawer } from '@/components/monos/Drawer';
import { Notice } from '@/components/monos/Notice';
import { EmptyState } from '@/components/monos/EmptyState';
import { SelectField } from '@/components/monos/SelectField';
import { SearchField } from '@/components/monos/SearchField';
import { TaskCard } from '@/components/kanban/TaskCard';
import { useTaskToasts } from '@/components/monos/toast';
import {
  RND_DECISIONS,
  RND_MISSING_LABELS,
  RND_SOURCES,
  RND_STATES,
  isRndConfirmed,
  parseRndDescription,
  rndKindFromTags,
  rndMissingFor,
  rndNextState,
  type RndDecision,
  type RndSource,
  type RndState,
  RND_DECISION_LABELS as DECISION_LABELS,
  RND_KIND_LABELS,
  RND_SOURCE_LABELS as SOURCE_LABELS,
  RND_STATE_LABELS as STATE_LABELS,
} from '@/lib/workflow-shared';
import { SPRINT_CAPACITY_HOURS, prioFromTags } from '@/lib/sprint-shared';
import { t } from '@/lib/i18n';

// «Отложено» стоит сбоку от этапов: туда задача уходит из любой колонки.
const STATES: RndState[] = [...RND_STATES];
const PRIO_ORDER: Record<string, number> = { P1: 0, P2: 1, P3: 2 };
const ARCHIVE_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

type UserOption = { id: string; name: string };

function RndCard({
  task,
  users,
  dragging,
  onOpen,
  onDragStart,
  onDragEnd,
  onMoveToState,
}: {
  task: BxTask;
  users: UserOption[];
  dragging: boolean;
  onOpen: (taskId: string) => void;
  onDragStart: (event: DragEvent, taskId: string) => void;
  onDragEnd: () => void;
  onMoveToState: (task: BxTask, state: RndState) => void;
}) {
  const state = (task.rndState || 'queue') as RndState;
  const tags = task.tags || [];
  const kind = rndKindFromTags(tags);
  const name = (id?: string) => (id ? users.find((user) => user.id === id)?.name || `#${id}` : '');
  const acceptorName = name(task.rndAcceptorId);
  const next = rndNextState(state, tags);
  const missing = next
    ? rndMissingFor(next, tags, parseRndDescription(task.description || ''))
        .filter((item) => item !== 'confirmed' && item !== 'decision')
        .map((item) => t(RND_MISSING_LABELS[item]))
    : [];
  // Чей ход: на подтверждении и приёмке ждут инициатора, на остальных этапах работает R&D.
  const initiatorTurn = (state === 'confirm' && !isRndConfirmed(tags)) || state === 'review';
  const turn =
    state === 'done' || state === 'parked'
      ? ''
      : initiatorTurn
        ? name(task.rndInitiatorId)
        : task.assigneeName || '';
  const avatarUrl = task.assigneeId
    ? (users.find((user) => user.id === task.assigneeId) as { icon?: string } | undefined)?.icon
    : undefined;
  return (
    <TaskCard
      task={task}
      avatarUrl={avatarUrl}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onClick={() => onOpen(task.id)}
      isDragging={dragging}
      stages={STATES.map((item) => ({ id: item, name: t(STATE_LABELS[item]) }))}
      currentMoveId={state}
      moveLabel={t('Переместить в статус R&D')}
      onMoveToStage={(id, target) => onMoveToState(task, target as RndState)}
      showQuickEdit={false}
      showMoveMenu={false}
      extra={
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink-soft">
            {task.rndDecision && (
              <Badge tone="neutral">{t(DECISION_LABELS[task.rndDecision as RndDecision])}</Badge>
            )}
            {kind && <Badge tone="neutral">{t(RND_KIND_LABELS[kind])}</Badge>}
            {task.rndSource && <span>{t(SOURCE_LABELS[task.rndSource as RndSource])}</span>}
            {task.rndLimit ? <span>{t('Лимит: {0} ч', task.rndLimit)}</span> : null}
            {turn && <span>{t('Ход: {0}', turn)}</span>}
            {acceptorName && <span>{t('Принимает: {0}', acceptorName)}</span>}
            {task.client && <span>{task.client}</span>}
          </div>
          {missing.length > 0 && (
            <p className="text-xs text-warning-text">
              {t('Не заполнено: {0}', missing.join(', '))}
            </p>
          )}
        </div>
      }
    />
  );
}

export default function RndBoard() {
  const projects = useKanbanStore((state) => state.projects);
  const users = useKanbanStore((state) => state.users);
  const allTasks = useKanbanStore((state) => state.allTasks);
  const selectedTaskId = useKanbanStore((state) => state.selectedTaskId);
  const setSelectedTask = useKanbanStore((state) => state.setSelectedTask);
  const tasksVersion = useKanbanStore((state) => state.tasksVersion);
  const updateRndTask = useKanbanStore((state) => state.updateRndTask);
  const searchParams = useSearchParams();
  const rememberTask = useKanbanStore((state) => state.rememberTask);
  const { openTask, closeTask } = useTaskUrl();
  const toasts = useTaskToasts();
  const [tasks, setTasks] = useState<BxTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [projectId, setProjectId] = useState('all');
  const [client, setClient] = useState('all');
  const [assigneeId, setAssigneeId] = useState('all');
  const [source, setSource] = useState('all');
  const [decisionFilter, setDecisionFilter] = useState<'all' | RndDecision>('all');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const isMobile = useIsMobile();
  const [showArchive, setShowArchive] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<RndState | null>(null);
  // Дата отсечения архива фиксируется при открытии доски: Date.now() в рендере
  // нарушает чистоту компонента и ломает lint.
  const [archiveCutoff] = useState(() => Date.now() - ARCHIVE_AFTER_MS);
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
    return { load, limit, queue, people: assigned, activeCount: active.length };
  }, [tasks]);

  const userName = useCallback(
    (id: string) => users.find((user) => user.id === id)?.name || `#${id}`,
    [users],
  );
  const overloaded = capacity.people.filter(([, hours]) => hours > SPRINT_CAPACITY_HOURS);
  const capacityText =
    capacity.activeCount === 0
      ? t('R&D: активных исследований нет, очередь {0} ч', capacity.queue)
      : capacity.people.length === 0
        ? t('R&D: активные исследования без исполнителя, очередь {0} ч', capacity.queue)
        : t('R&D: {0} из {1} ч, очередь {2} ч', capacity.load, capacity.limit, capacity.queue);

  const doneAll = (grouped.get('done') || []).filter(
    (task) => decisionFilter === 'all' || task.rndDecision === decisionFilter,
  );
  const isArchived = (task: BxTask) => {
    const time = new Date(task.updatedDate || '').getTime();
    return Number.isFinite(time) && time < archiveCutoff;
  };
  const doneActive = doneAll.filter((task) => !isArchived(task));
  const doneArchive = doneAll.filter(isArchived);

  const dragStart = (event: DragEvent, taskId: string) => {
    event.dataTransfer.setData('text/plain', taskId);
    event.dataTransfer.effectAllowed = 'move';
    setDragId(taskId);
  };
  const endDrag = () => {
    setDragId(null);
    setOver(null);
  };
  const moveToState = async (task: BxTask, state: RndState) => {
    if ((task.rndState || 'queue') === state) return;
    try {
      await updateRndTask(task.id, {
        state,
        // Решение относится только к завершённой неделе: при выходе из «Завершено»
        // оно больше не действует, иначе карточка в работе показывала бы старый бейдж.
        ...(state !== 'done' ? { decision: null } : {}),
      });
      toasts.saved(t('Статус R&D изменён'));
    } catch (dropError) {
      toasts.failed(t('Не удалось изменить статус R&D'), dropError);
      // Переход требует заполненных полей: открываем карточку, чтобы было что исправить.
      openTask(task.id);
    }
  };
  const dropOn = async (state: RndState) => {
    const task = tasks.find((item) => item.id === dragId);
    const from = dragId;
    setDragId(null);
    setOver(null);
    if (!task || !from) return;
    await moveToState(task, state);
  };
  const dropProps = (state: RndState) => ({
    onDragOver: (event: DragEvent) => {
      if (!dragId) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      if (over !== state) setOver(state);
    },
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      void dropOn(state);
    },
  });
  const renderCard = (task: BxTask) => (
    <RndCard
      key={task.id}
      task={task}
      users={users}
      dragging={dragId === task.id}
      onOpen={openTask}
      onDragStart={dragStart}
      onDragEnd={endDrag}
      onMoveToState={(moved, state) => void moveToState(moved, state)}
    />
  );
  const renderDoneGroups = (list: BxTask[]) => (
    <>
      {([...RND_DECISIONS, ''] as Array<RndDecision | ''>).map((decision) => {
        const group = list.filter((task) => (task.rndDecision || '') === decision);
        if (!group.length) return null;
        return (
          <Fragment key={decision || 'none'}>
            <p className="pt-1 text-whisper font-bold uppercase tracking-widest text-ink-faint">
              {decision ? t(DECISION_LABELS[decision]) : t('Без решения')}
            </p>
            {group.map(renderCard)}
          </Fragment>
        );
      })}
    </>
  );

  const selectedTask =
    tasks.find((task) => task.id === selectedTaskId) ||
    allTasks.find((task) => task.id === selectedTaskId) ||
    null;
  const orderedIds = STATES.flatMap((state) => (grouped.get(state) || []).map((task) => task.id));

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
      <SelectField
        variant="boxed"
        size="sm"
        aria-label={t('Решение в завершённых')}
        value={decisionFilter}
        onChange={(event) => setDecisionFilter(event.target.value as 'all' | RndDecision)}
        options={[
          { value: 'all', label: t('Все решения') },
          ...RND_DECISIONS.map((value) => ({ value, label: t(DECISION_LABELS[value]) })),
        ]}
      />
    </>
  );
  const activeFilterCount = [projectId, client, assigneeId, source, decisionFilter].filter(
    (value) => value !== 'all',
  ).length;

  const rowRef = useRef<HTMLDivElement>(null);
  const [activeStageIdx, setActiveStageIdx] = useState(0);
  const stateCount = (state: RndState) =>
    state === 'done'
      ? showArchive
        ? doneAll.length
        : doneActive.length
      : grouped.get(state)?.length || 0;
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

  return (
    <div className="flex min-h-[calc(100dvh-var(--page-header-h,0px)-2rem)] flex-col bg-canvas">
      <BoardHeader
        leadingFullRowOnMobile
        leading={
          <BoardSwitch
            items={[
              { href: '/discovery', label: t('Discovery') },
              { href: '/rnd', label: t('R&D'), active: true },
            ]}
          />
        }
        loading={loading}
        meta={
          <>
            {capacityText}
            {overloaded.length
              ? ` · ${t(
                  'Перегруз: {0}',
                  overloaded
                    .map(
                      ([id, hours]) =>
                        `${userName(id)} ${hours} ${t('ч')} ${t('из')} ${SPRINT_CAPACITY_HOURS} ${t('ч')}`,
                    )
                    .join(', '),
                )}`
              : ''}
          </>
        }
        search={
          <SearchField
            value={query}
            onChange={setQuery}
            placeholder={t('Поиск в R&D')}
            label={t('Поиск в R&D')}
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
        <LoadingState label={t('Загружаем R&D…')} />
      ) : tasks.length === 0 ? (
        <EmptyState
          className="flex-1"
          title={t('Пока нет задач')}
          description={t('Создайте первую или переведите инициативу в R&D.')}
        />
      ) : (
        <>
          <MobileStageChips
            className="lg:hidden"
            stages={STATES.map((state) => ({
              id: state,
              name: t(STATE_LABELS[state]),
              count: stateCount(state),
            }))}
            activeIndex={activeStageIdx}
            onSelect={selectStage}
          />
          <div ref={rowRef} onScroll={onRowScroll} className={`${BOARD_ROW_CLASS} min-h-0 flex-1`}>
            {STATES.map((state) => {
              const count = stateCount(state);
              return (
                <BoardColumn
                  key={state}
                  aria-label={t(STATE_LABELS[state])}
                  {...dropProps(state)}
                  dragOver={over === state}
                  title={t(STATE_LABELS[state])}
                  count={count}
                  className={BOARD_COLUMN_CLASS}
                >
                  {state === 'done' ? (
                    <>
                      {doneActive.length > 0
                        ? renderDoneGroups(doneActive)
                        : doneAll.length === 0 && (
                            <p className="text-xs text-ink-soft">
                              {t('Завершённых исследований нет')}
                            </p>
                          )}
                      {doneArchive.length > 0 && (
                        <>
                          <Button
                            size="sm"
                            variant="quiet"
                            onClick={() => setShowArchive((current) => !current)}
                          >
                            {showArchive
                              ? t('Скрыть архив ({0})', doneArchive.length)
                              : t('Показать архив ({0})', doneArchive.length)}
                          </Button>
                          {showArchive && (
                            <>
                              <p className="pt-1 text-whisper font-bold uppercase tracking-widest text-ink-faint">
                                {t('Архив старше 30 дней')}
                              </p>
                              {renderDoneGroups(doneArchive)}
                            </>
                          )}
                        </>
                      )}
                    </>
                  ) : (
                    (grouped.get(state) || []).map(renderCard)
                  )}
                </BoardColumn>
              );
            })}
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
