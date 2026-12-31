'use client';

import { Suspense, useCallback, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { useKanbanStore } from '@/store/kanban';
import type { TaskGridPageQuery } from '@/components/TaskGrid';
import { fetchTaskGridPage } from '@/lib/task-grid-page';
import TaskGrid from '@/components/TaskGrid';
import LoadingState from '@/components/LoadingState';
import PageHeader from '@/components/PageHeader';
import QuickCreateTask from '@/components/QuickCreateTask';
import { t } from '@/lib/i18n';

function DeliveryInner() {
  const searchParams = useSearchParams();
  const taskFromUrl = searchParams.get('task');
  const setSelectedTask = useKanbanStore((state) => state.setSelectedTask);
  const loadPage = useCallback(
    (request: TaskGridPageQuery, signal?: AbortSignal) =>
      fetchTaskGridPage(request, { delivery: '1' }, signal),
    [],
  );

  useEffect(() => {
    const next = taskFromUrl || null;
    if (next !== useKanbanStore.getState().selectedTaskId) setSelectedTask(next);
  }, [taskFromUrl, setSelectedTask]);

  return (
    <div className="min-h-dvh bg-canvas pb-12">
      <PageHeader
        title={t('Delivery Board')}
        description={t('Единая очередь готовых задач всех проектов и клиентов')}
        actions={<QuickCreateTask skipDiscovery />}
      />
      <div className="mt-1 md:mt-4">
        <TaskGrid
          showProject
          initialStatus="active"
          title={null}
          viewScope="all"
          layoutScope="delivery"
          loadPage={loadPage}
          skipDiscoveryOnCreate
        />
      </div>
    </div>
  );
}

export default function DeliveryPage() {
  return (
    <Suspense fallback={<LoadingState />}>
      <DeliveryInner />
    </Suspense>
  );
}
