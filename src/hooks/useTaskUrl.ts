'use client';

import { useCallback } from 'react';
import { setTaskInUrl } from '@/lib/task-url';
import { useKanbanStore } from '@/store/kanban';

/** Открытая карточка живёт в адресе, а стор получает её сразу, без ожидания роутера. */
export function useTaskUrl() {
  const openTask = useCallback((id: string, options?: { replace?: boolean }) => {
    useKanbanStore.getState().setSelectedTask(id);
    setTaskInUrl(id, options);
  }, []);
  const closeTask = useCallback(() => {
    useKanbanStore.getState().setSelectedTask(null);
    setTaskInUrl(null, { replace: true });
  }, []);
  return { openTask, closeTask };
}
