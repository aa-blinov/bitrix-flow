'use client';

import { useState, type ReactNode } from 'react';
import { Ellipsis } from 'lucide-react';
import LoadingState from '@/components/LoadingState';
import BoardHeader from '@/components/BoardHeader';
import { Button } from '@/components/monos/Button';
import { IconButton } from '@/components/monos/IconButton';
import { Menu } from '@/components/monos/Menu';
import { updateTaskFull } from '@/lib/bitrix24';
import {
  BUCKETS,
  bucketDeadline,
  deadlineBucket,
  type DeadlineBucket,
} from '@/lib/deadline-buckets';
import { dateFormat, t } from '@/lib/i18n';
import { useKanbanStore } from '@/store/kanban';
import type { BxTask } from '@/types/bitrix';
import { useProjectTasks, useTaskModal } from './shared';
import { TaskTypePriority } from '@/components/TaskTypePriority';

const DUE = dateFormat({ day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const BUCKET_LABELS: Record<DeadlineBucket, () => string> = {
  overdue: () => t('Просрочено'),
  today: () => t('Сегодня'),
  week: () => t('На этой неделе'),
  next: () => t('На следующей неделе'),
  later: () => t('Позже'),
  none: () => t('Без срока'),
};

/** Вид «Сроки»: открытые задачи по колонкам срока; перенос карточки ставит новый срок. */
export default function DeadlineBoard({
  projectId,
  toolbar,
  createAction,
}: {
  projectId: string;
  toolbar: ReactNode;
  createAction?: ReactNode;
}) {
  const { tasks, setTasks, failed, truncated, reload } = useProjectTasks(projectId);
  const bumpTasksVersion = useKanbanStore((state) => state.bumpTasksVersion);
  const { open, modal } = useTaskModal(tasks);
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<DeadlineBucket | null>(null);
  const [error, setError] = useState('');

  const move = async (taskId: string, bucket: DeadlineBucket) => {
    const deadline = bucketDeadline(bucket);
    const task = tasks?.find((item) => item.id === taskId);
    if (deadline === undefined || !task || deadlineBucket(task.dueDate) === bucket) return;
    const before = tasks;
    setTasks((list) =>
      (list || []).map((item) =>
        item.id === taskId ? { ...item, dueDate: deadline || undefined } : item,
      ),
    );
    setError('');
    try {
      await updateTaskFull(taskId, { deadline: deadline || '' });
      // Новый срок видят шапка и кэш видов: без версии возврат на «Сроки»
      // показал бы старую колонку из кэша.
      bumpTasksVersion();
    } catch (failure) {
      setTasks(before);
      setError(failure instanceof Error ? failure.message : t('Не удалось перенести срок'));
    }
  };

  const grouped = new Map<DeadlineBucket, BxTask[]>(BUCKETS.map((bucket) => [bucket, []]));
  for (const task of tasks || []) grouped.get(deadlineBucket(task.dueDate))!.push(task);

  return (
    <div>
      <BoardHeader leading={toolbar} actions={createAction} loading={!tasks && !failed} />
      {truncated && (
        <p role="alert" className="px-4 pb-2 text-sm text-danger-text lg:px-6">
          {t('Показаны не все задачи проекта: список обрезан после 500 задач.')}
        </p>
      )}
      {error && (
        <p role="alert" className="px-4 pb-2 text-sm text-danger-text lg:px-6">
          {error}
        </p>
      )}
      {failed ? (
        <div
          role="alert"
          className="flex flex-col items-center gap-2 px-4 py-8 text-center text-danger-text lg:px-6"
        >
          <p>{t('Не удалось загрузить задачи проекта.')}</p>
          <Button size="sm" variant="secondary" onClick={() => void reload()}>
            {t('Повторить')}
          </Button>
        </div>
      ) : !tasks ? (
        <LoadingState />
      ) : (
        <div className="flex gap-3 overflow-x-auto px-4 pb-4 lg:px-6">
          {BUCKETS.map((bucket) => {
            const list = grouped.get(bucket)!;
            const droppable = bucketDeadline(bucket) !== undefined;
            return (
              <section
                key={bucket}
                aria-label={BUCKET_LABELS[bucket]()}
                onDragOver={(event) => {
                  if (!droppable || !dragId) return;
                  event.preventDefault();
                  setOver(bucket);
                }}
                onDragLeave={() => setOver((current) => (current === bucket ? null : current))}
                onDrop={(event) => {
                  event.preventDefault();
                  setOver(null);
                  if (dragId) void move(dragId, bucket);
                  setDragId(null);
                }}
                className={`flex w-64 shrink-0 flex-col rounded-ui border bg-surface p-2 ${
                  over === bucket ? 'border-accent' : 'border-line'
                }`}
              >
                <h2
                  className={`mb-2 flex items-center justify-between px-1 text-whisper font-bold tracking-widest uppercase ${
                    bucket === 'overdue' && list.length ? 'text-danger-text' : 'text-ink-faint'
                  }`}
                >
                  {BUCKET_LABELS[bucket]()}
                  <span className="text-ink-soft">{list.length}</span>
                </h2>
                <div className="flex min-h-16 flex-col gap-1.5">
                  {list.map((task) => {
                    const currentBucket = deadlineBucket(task.dueDate);
                    return (
                      <div
                        key={task.id}
                        data-deadline-task={task.id}
                        className="group relative rounded-ui border border-line bg-canvas hover:border-line-strong [content-visibility:auto] [contain-intrinsic-size:auto_92px]"
                      >
                        <button
                          type="button"
                          draggable
                          onDragStart={() => setDragId(task.id)}
                          onDragEnd={() => setDragId(null)}
                          onClick={() => void open(task.id)}
                          className="block w-full rounded-ui px-2.5 py-2 pr-10 text-left text-sm text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                        >
                          <span className="line-clamp-2">{task.title}</span>
                          <TaskTypePriority tags={task.tags} className="mt-1" />
                          <span className="mt-1 flex items-center justify-between gap-2 text-xs text-ink-soft">
                            <span className="min-w-0">{task.assigneeName || t('Не назначен')}</span>
                            {task.dueDate && (
                              <span
                                className={`shrink-0 ${bucket === 'overdue' ? 'text-danger-text' : ''}`}
                              >
                                {DUE.format(new Date(task.dueDate))}
                              </span>
                            )}
                          </span>
                        </button>
                        <div className="absolute top-1 right-1">
                          <Menu
                            portal
                            align="end"
                            label={t('Перенести срок')}
                            trigger={
                              <IconButton
                                label={t('Перенести срок')}
                                variant="ghost"
                                size="sm"
                                className="sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
                              >
                                <Ellipsis className="size-4" strokeWidth={1.7} />
                              </IconButton>
                            }
                            items={BUCKETS.filter(
                              (target) =>
                                target !== currentBucket && bucketDeadline(target) !== undefined,
                            ).map((target) => ({
                              value: target,
                              label: BUCKET_LABELS[target](),
                              onSelect: () => void move(task.id, target),
                            }))}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
      {modal}
    </div>
  );
}
