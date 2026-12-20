'use client';

import { useState, type ReactNode } from 'react';
import { Ellipsis } from 'lucide-react';
import LoadingState from '@/components/LoadingState';
import BoardHeader, {
  BOARD_COLUMN_CLASS,
  BOARD_ROW_CLASS,
  BoardColumn,
} from '@/components/BoardHeader';
import { Card } from '@/components/monos/Card';
import { Button } from '@/components/monos/Button';
import { IconButton } from '@/components/monos/IconButton';
import { Menu } from '@/components/monos/Menu';
import { Drawer } from '@/components/monos/Drawer';
import { useIsMobile } from '@/hooks/useIsMobile';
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
  const isMobile = useIsMobile() === true;
  const [moveTaskId, setMoveTaskId] = useState<string | null>(null);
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

  const renderTask = (task: BxTask, bucket: DeadlineBucket) => {
    const currentBucket = deadlineBucket(task.dueDate);
    return (
      <Card
        key={task.id}
        padding="none"
        data-deadline-task={task.id}
        className="group border-transparent p-3 hover:border-line-strong hover:shadow-lift [content-visibility:auto] [contain-intrinsic-size:auto_92px]"
      >
        <button
          type="button"
          draggable={!isMobile}
          onDragStart={() => setDragId(task.id)}
          onDragEnd={() => setDragId(null)}
          onClick={() => void open(task.id)}
          className="block w-full pr-8 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
        >
          <span className="line-clamp-2 text-sm leading-snug text-ink">{task.title}</span>
          <TaskTypePriority tags={task.tags} className="mt-1.5" />
          <span className="mt-1.5 flex items-center justify-between gap-2 text-xs text-ink-soft">
            <span className="min-w-0">{task.assigneeName || t('Не назначен')}</span>
            {task.dueDate && (
              <span className={`shrink-0 ${bucket === 'overdue' ? 'text-danger-text' : ''}`}>
                {DUE.format(new Date(task.dueDate))}
              </span>
            )}
          </span>
        </button>
        <div className="absolute top-1 right-1">
          {isMobile ? (
            <IconButton
              label={t('Перенести срок')}
              variant="ghost"
              size="sm"
              className="size-11"
              onClick={() => setMoveTaskId(task.id)}
            >
              <Ellipsis className="size-4" strokeWidth={1.7} />
            </IconButton>
          ) : (
            <Menu
              portal
              align="end"
              label={t('Перенести срок')}
              trigger={
                <IconButton
                  label={t('Перенести срок')}
                  variant="ghost"
                  size="sm"
                  className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                >
                  <Ellipsis className="size-4" strokeWidth={1.7} />
                </IconButton>
              }
              items={BUCKETS.filter(
                (target) => target !== currentBucket && bucketDeadline(target) !== undefined,
              ).map((target) => ({
                value: target,
                label: BUCKET_LABELS[target](),
                onSelect: () => void move(task.id, target),
              }))}
            />
          )}
        </div>
      </Card>
    );
  };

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
      ) : isMobile ? (
        <div className="pb-4">
          {BUCKETS.map((bucket) => {
            const list = grouped.get(bucket)!;
            if (!list.length) return null;
            return (
              <section key={bucket} aria-label={BUCKET_LABELS[bucket]()}>
                <div className="flex items-center gap-2 px-4 pt-4 pb-2">
                  <span
                    aria-hidden="true"
                    className={`size-2 shrink-0 rounded-full ${bucket === 'overdue' ? 'bg-danger-text' : 'bg-ink-muted'}`}
                  />
                  <h3 className="text-sm font-bold text-ink">{BUCKET_LABELS[bucket]()}</h3>
                  <span className="text-xs text-ink-faint">{list.length}</span>
                </div>
                <div className="space-y-2 px-4">{list.map((task) => renderTask(task, bucket))}</div>
              </section>
            );
          })}
          {BUCKETS.every((bucket) => !grouped.get(bucket)!.length) && (
            <p className="px-4 py-8 text-center text-sm text-ink-soft">
              {t('Нет задач со сроком')}
            </p>
          )}
        </div>
      ) : (
        <div className={BOARD_ROW_CLASS}>
          {BUCKETS.map((bucket) => {
            const list = grouped.get(bucket)!;
            const droppable = bucketDeadline(bucket) !== undefined;
            return (
              <BoardColumn
                key={bucket}
                aria-label={BUCKET_LABELS[bucket]()}
                dragOver={over === bucket}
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
                title={BUCKET_LABELS[bucket]()}
                count={list.length}
                dotClassName={
                  bucket === 'overdue' && list.length ? 'bg-danger-text' : 'bg-ink-muted'
                }
                className={BOARD_COLUMN_CLASS}
                bodyClassName="min-h-16"
              >
                {list.map((task) => renderTask(task, bucket))}
              </BoardColumn>
            );
          })}
        </div>
      )}
      <Drawer
        open={moveTaskId !== null}
        onClose={() => setMoveTaskId(null)}
        side="bottom"
        title={t('Перенести срок')}
        className="lg:hidden"
      >
        <div className="flex flex-col">
          {BUCKETS.filter((target) => bucketDeadline(target) !== undefined).map((target) => {
            const task = (tasks || []).find((item) => item.id === moveTaskId);
            const current = task ? deadlineBucket(task.dueDate) === target : false;
            return (
              <button
                key={target}
                type="button"
                disabled={current}
                aria-current={current ? 'true' : undefined}
                onClick={() => {
                  const id = moveTaskId;
                  setMoveTaskId(null);
                  if (id) void move(id, target);
                }}
                className="flex min-h-14 items-center gap-3 border-b border-line px-2 text-left text-sm last:border-b-0 disabled:text-ink-faint"
              >
                <span
                  aria-hidden="true"
                  className={`size-2.5 shrink-0 rounded-full ${target === 'overdue' ? 'bg-danger-text' : 'bg-ink-muted'}`}
                />
                <span className="min-w-0 flex-1 truncate font-medium">
                  {BUCKET_LABELS[target]()}
                </span>
                {current && <span className="text-xs text-ink-faint">{t('Сейчас')}</span>}
              </button>
            );
          })}
        </div>
      </Drawer>
      {modal}
    </div>
  );
}
