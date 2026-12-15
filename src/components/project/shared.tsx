'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import LazyTaskModal from '@/components/LazyTaskModal';
import { EMPTY_FILTERS } from '@/lib/task-filters';
import { fetchTaskGridPage } from '@/lib/task-grid-page';
import { useKanbanStore } from '@/store/kanban';
import type { BxTask } from '@/types/bitrix';

// Сервер отдаёт по 100 задач: пять страниц покрывают любой живой проект.
const MAX_PAGES = 5;

// Вид проекта размонтируется при переключении вкладок, поэтому задачи кэшируются
// на уровне модуля по ключу проекта: возврат на «Сроки» или «Календарь» не тянет
// те же страницы из API заново. Инвалидируется сменой tasksVersion после правок.
const projectTasksCache = new Map<
  string,
  { version: number; tasks: BxTask[]; truncated: boolean }
>();

/** Открытые задачи проекта для видов «Сроки» и «Календарь»: из зеркала, как список. */
export function useProjectTasks(
  projectId: string,
  options: { roadmap?: boolean; client?: string } = {},
) {
  const tasksVersion = useKanbanStore((state) => state.tasksVersion);
  const cacheKey = `${projectId}|${options.roadmap ? 'root' : ''}|${options.client || 'all'}`;
  const cachedInitial = projectTasksCache.get(cacheKey);
  const [tasks, setTasks] = useState<BxTask[] | null>(() =>
    cachedInitial && cachedInitial.version === tasksVersion ? cachedInitial.tasks : null,
  );
  const [failed, setFailed] = useState(false);
  const [truncated, setTruncated] = useState(() =>
    cachedInitial && cachedInitial.version === tasksVersion ? cachedInitial.truncated : false,
  );
  const activeRequest = useRef<AbortController | null>(null);
  const previousKey = useRef(cacheKey);

  const load = useCallback(async () => {
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    const { signal } = controller;
    // Прошлые задачи остаются на экране, пока идёт фоновое обновление.
    setFailed(false);
    const fetchPage = (page: number) =>
      fetchTaskGridPage(
        {
          page,
          limit: 100,
          query: '',
          sorts: [{ key: 'deadline', direction: 'asc' }],
          filters: { ...EMPTY_FILTERS, hideDone: 'on' },
          hierarchy: false,
          groupBy: 'none',
        },
        {
          ...(projectId === 'all' ? {} : { projectId }),
          ...(options.roadmap ? { kind: 'root' } : {}),
          ...(options.client && options.client !== 'all' ? { client: options.client } : {}),
        },
        signal,
      );
    try {
      const first = await fetchPage(1);
      if (signal.aborted) return;
      const all = [...first.tasks];
      // Первую страницу показываем сразу, остальные догружаем в фоне:
      // раньше вид ждал все пять запросов и пустой экран держался до секунды.
      setTasks(all);
      setTruncated(all.length < first.total);
      if (first.tasks.length && all.length < first.total) {
        const remaining = Math.min(MAX_PAGES - 1, Math.ceil((first.total - all.length) / 100));
        const rest = await Promise.all(
          Array.from({ length: remaining }, (_, index) => fetchPage(index + 2)),
        );
        if (signal.aborted) return;
        for (const result of rest) {
          all.push(...result.tasks);
          if (all.length >= first.total || !result.tasks.length) break;
        }
      }
      setTasks(all);
      setTruncated(all.length < first.total);
      setFailed(false);
      projectTasksCache.set(cacheKey, {
        version: tasksVersion,
        tasks: all,
        truncated: all.length < first.total,
      });
    } catch {
      if (signal.aborted) return;
      controller.abort();
      setFailed(true);
    }
  }, [projectId, options.roadmap, options.client, cacheKey, tasksVersion]);

  // tasksVersion растёт после правок в карточке: срок, поменявшийся там, сразу виден здесь.
  useEffect(() => {
    const keyChanged = previousKey.current !== cacheKey;
    previousKey.current = cacheKey;
    const cached = projectTasksCache.get(cacheKey);
    if (cached && cached.version === tasksVersion) {
      setTasks(cached.tasks);
      setTruncated(cached.truncated);
      setFailed(false);
      return () => activeRequest.current?.abort();
    }
    if (keyChanged) {
      setTasks(null);
      setTruncated(false);
    }
    void load();
    return () => activeRequest.current?.abort();
  }, [cacheKey, load, tasksVersion]);

  return { tasks, setTasks, failed, truncated, reload: load };
}

/** Карточка задачи поверх вида: задача кладётся в общий стор, чтобы карточка могла её править. */
export function useTaskModal(known?: BxTask[] | null) {
  const [taskId, setTaskId] = useState<string | null>(null);
  const task = useKanbanStore((state) =>
    taskId ? state.tasks.find((item) => item.id === taskId) : undefined,
  );
  const open = useCallback(
    async (id: string) => {
      // Задача вида уже есть: окно открывается сразу, права и детали догружает само.
      // Раньше ждали задачу из портала, и окно появлялось через 0,3–1 с после клика.
      const found = known?.find((item) => item.id === id);
      if (found) useKanbanStore.getState().rememberTask(found);
      else await useKanbanStore.getState().loadTaskById(id);
      // В зеркале нет комментариев, времени, чек-листа и подзадач: карточка
      // открытая прямо со спринт-доски тоже должна их догрузить.
      void useKanbanStore.getState().loadTaskDetails(id);
      setTaskId(id);
    },
    [known],
  );
  const taskIds = useMemo(() => known?.map((item) => item.id) || [], [known]);
  const modal = (
    <LazyTaskModal
      task={task || null}
      onClose={() => {
        setTaskId(null);
        useKanbanStore.getState().bumpTasksVersion();
      }}
      taskIds={taskIds}
      onNavigate={(id) => void open(id)}
    />
  );
  return { open, modal };
}
