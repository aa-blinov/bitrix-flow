'use client';

import dynamic from 'next/dynamic';
import { Suspense, useEffect } from 'react';
import type { BxTask } from '@/types/bitrix';

const loadTaskModal = () => import('@/components/TaskModal');
const TaskModal = dynamic(loadTaskModal);

export function prefetchTaskModal() {
  void loadTaskModal().catch(() => {});
}

export default function LazyTaskModal({
  task,
  onClose,
  presentation = 'modal',
  taskIds,
  onNavigate,
}: {
  task?: BxTask | null;
  onClose: () => void;
  presentation?: 'modal' | 'panel';
  taskIds?: string[];
  onNavigate?: (id: string) => void;
}) {
  useEffect(() => {
    // Карточка открывается по клику, а её чанк не должен ждать сети в этот момент.
    // Грузим после простоя экрана; наведение и фокус дополнительно подтягивают его заранее.
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(prefetchTaskModal, { timeout: 2500 });
      return () => window.cancelIdleCallback(id);
    }
    const timer = window.setTimeout(prefetchTaskModal, 2000);
    return () => window.clearTimeout(timer);
  }, []);
  if (!task) return null;
  // Своя граница Suspense: пока чанк карточки грузится, компонент приостанавливается, и без неё
  // ближайшей оказывалась loading.tsx раздела. Она подменяла всю страницу лоадером: страница
  // мигала, а прокрутка при возврате сбрасывалась. Дальше чанк уже загружен, поэтому только
  // первый раз.
  return (
    <Suspense fallback={null}>
      <TaskModal
        key={task.id}
        task={task}
        onClose={onClose}
        presentation={presentation}
        taskIds={taskIds}
        onNavigate={onNavigate}
      />
    </Suspense>
  );
}
