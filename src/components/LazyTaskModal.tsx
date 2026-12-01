'use client';

import dynamic from 'next/dynamic';
import type { BxTask } from '@/types/bitrix';

const TaskModal = dynamic(() => import('@/components/TaskModal'));

export default function LazyTaskModal({
  task,
  onClose,
}: {
  task?: BxTask | null;
  onClose: () => void;
}) {
  if (!task) return null;
  return <TaskModal task={task} onClose={onClose} />;
}
