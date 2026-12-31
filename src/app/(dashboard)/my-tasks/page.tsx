'use client';

import { Suspense, useCallback, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { useKanbanStore } from '@/store/kanban';
import type { TaskGridPageQuery } from '@/components/TaskGrid';
import LoadingState from '@/components/LoadingState';
import { Notice } from '@/components/monos/Notice';
import { Button } from '@/components/monos/Button';
import PageHeader from '@/components/PageHeader';
import QuickCreateTask from '@/components/QuickCreateTask';
import { fetchTaskGridPage } from '@/lib/task-grid-page';
import MySprint from '@/components/MySprint';
import TaskGrid, { useTaskUrl } from '@/components/TaskGrid';
import { t } from '@/lib/i18n';

function MyTasksInner() {
  const projects = useKanbanStore((state) => state.projects);
  const loadProjects = useKanbanStore((state) => state.loadProjects);
  const currentUser = useKanbanStore((state) => state.currentUser);
  const setSelectedTask = useKanbanStore((state) => state.setSelectedTask);
  const loadError = useKanbanStore((state) => state.projectsError);
  const { openTask } = useTaskUrl();
  const searchParams = useSearchParams();
  const initialStatus = searchParams.get('status') || 'all';
  const taskFromUrl = searchParams.get('task');
  const loadPage = useCallback(
    (request: TaskGridPageQuery, signal?: AbortSignal) =>
      fetchTaskGridPage(request, undefined, signal),
    [],
  );

  useEffect(() => {
    // Без currentUser.id сетка ушла бы за задачами с assigneeId='' — сервер
    // читает это как 'all' и отдаёт чужие задачи, которые потом заменяются
    // вторым запросом. Поэтому догружаем пользователя force-ом.
    if (!currentUser.id) void loadProjects(true);
    else if (projects.length === 0) void loadProjects();
  }, [currentUser.id, loadProjects, projects.length]);

  // Только на смену адреса («назад», ссылка): клик по задаче выставляет её сам, сразу. Если
  // бы эффект следил и за выбором, он закрывал бы карточку, пока адрес ещё не обновился.
  useEffect(() => {
    const next = taskFromUrl || null;
    if (next !== useKanbanStore.getState().selectedTaskId) setSelectedTask(next);
  }, [taskFromUrl, setSelectedTask]);

  return (
    <div className="min-h-dvh bg-canvas pb-12">
      <PageHeader
        title={t('Мои задачи')}
        description={t('Задачи, где вы указаны исполнителем')}
        actions={<QuickCreateTask />}
      />

      {currentUser.id && <MySprint userId={currentUser.id} onOpen={openTask} />}

      <div className="mt-1 md:mt-4">
        {!currentUser.id ? (
          loadError ? (
            <Notice tone="danger">
              {t('Не удалось загрузить профиль.')}{' '}
              <Button size="sm" variant="text" onClick={() => void loadProjects(true)}>
                {t('Повторить')}
              </Button>
            </Notice>
          ) : (
            <LoadingState />
          )
        ) : (
          <TaskGrid
            showProject
            initialStatus={initialStatus}
            initialAssigneeId={currentUser.id}
            title={null}
            viewScope="my"
            layoutScope="my"
            loadPage={loadPage}
          />
        )}
      </div>
    </div>
  );
}

export default function MyTasksPage() {
  return (
    <Suspense fallback={<LoadingState />}>
      <MyTasksInner />
    </Suspense>
  );
}
