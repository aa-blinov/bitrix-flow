'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { STATUS_LABELS, type BxTask } from '@/types/bitrix';
import { useKanbanStore } from '@/store/kanban';
import { useTaskToasts } from '@/components/monos/toast';
import { DateField } from '@/components/monos/DateField';
import { TextField } from '@/components/monos/TextField';
import InlineSelect from './InlineSelect';
import useProjectStagesList from '@/hooks/useProjectStagesList';
import { t } from '@/lib/i18n';
import { toLocalInputValue } from '@/lib/utils';
import { discoveryStatusFromTags } from '@/lib/discovery-shared';
import {
  TASK_PRIOS,
  TASK_SIZES,
  SPRINT_SIZES,
  prioFromTags,
  sizeFromTags,
  sprintIdFromTags,
  type TaskPrio,
  type TaskSize,
} from '@/lib/sprint-shared';

export type TaskQuickEditField =
  'title' | 'status' | 'stage' | 'assignee' | 'prio' | 'size' | 'deadline';

const ALL_FIELDS: TaskQuickEditField[] = [
  'title',
  'status',
  'stage',
  'assignee',
  'prio',
  'size',
  'deadline',
];

const inputDate = (value?: string) => toLocalInputValue(value, 'date');
function dateWithKeptTime(day: string, previous?: string): string | null {
  if (!day) return null;
  const [year, month, d] = day.split('-').map(Number);
  if (!year || !month || !d) return null;
  const time = /T(\d{2}:\d{2}:\d{2})/.exec(previous || '')?.[1] || '19:00:00';
  return `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}T${time}+03:00`;
}

export default function TaskQuickEdit({
  task,
  fields = ALL_FIELDS,
  readOnly = false,
  showActual = false,
  stageReadOnly = false,
}: {
  task: BxTask;
  fields?: TaskQuickEditField[];
  readOnly?: boolean;
  showActual?: boolean;
  stageReadOnly?: boolean;
}) {
  const {
    users,
    stages,
    updateTaskField,
    setTaskPrio,
    setTaskSize,
    moveTaskToStage,
    rememberTask,
    undoTaskField,
    undoTaskStage,
  } = useKanbanStore(
    useShallow((state) => ({
      users: state.users,
      stages: state.stages,
      updateTaskField: state.updateTaskField,
      setTaskPrio: state.setTaskPrio,
      setTaskSize: state.setTaskSize,
      moveTaskToStage: state.moveTaskToStage,
      rememberTask: state.rememberTask,
      undoTaskField: state.undoTaskField,
      undoTaskStage: state.undoTaskStage,
    })),
  );
  const toasts = useTaskToasts();
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(task.title);
  useEffect(() => setTitleDraft(task.title), [task.title]);

  const fetchedStages = useProjectStagesList(task.projectId);
  const stageOptions = useMemo(() => {
    const source = fetchedStages.length ? fetchedStages : stages;
    const list = source.filter(
      (stage) => !stage.entityId || String(stage.entityId) === String(task.projectId),
    );
    return list.length
      ? list
      : [
          {
            id: String(task.stageId || '0'),
            name:
              task.stageId && task.stageId !== '0'
                ? t('Фаза')
                : task.status === 'done'
                  ? t('Завершена')
                  : t('Без фазы'),
          },
        ];
  }, [fetchedStages, stages, task.projectId, task.stageId, task.status]);

  const edit = async (
    field: string,
    value: unknown,
    what: string,
    mutation?: () => ReturnType<typeof updateTaskField>,
  ) => {
    if (readOnly) return;
    if (field === 'status' && discoveryStatusFromTags(task.tags || []) === 'rnd') {
      toasts.failed(t('Статус R&D меняется в панели исследования'));
      return;
    }
    rememberTask(task);
    try {
      const undo = mutation ? await mutation() : await updateTaskField(task.id, field, value);
      if (undo)
        toasts.undoable(t('{0}: изменено', what), () =>
          undoTaskField(task.id, undo).catch((error) =>
            toasts.failed(t('Не удалось отменить'), error),
          ),
        );
    } catch (error) {
      toasts.failed(t('{0}: не сохранилось', what), error);
    }
  };

  const commitTitle = () => {
    const next = titleDraft.trim();
    setEditingTitle(false);
    if (!next || next === task.title) {
      setTitleDraft(task.title);
      return;
    }
    edit('title', next, t('Название'));
  };

  const label = (name: string, child: ReactNode) => (
    <label className="grid min-w-0 grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-2 text-xs text-ink-soft">
      <span>{name}</span>
      {child}
    </label>
  );

  return (
    <div className="grid gap-2">
      {fields.includes('title') &&
        label(
          t('Название'),
          editingTitle ? (
            <TextField
              autoFocus
              size="sm"
              variant="underline"
              aria-label={t('Название задачи {0}', task.id)}
              value={titleDraft}
              onChange={(event) => setTitleDraft(event.target.value)}
              onBlur={commitTitle}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur();
                if (event.key === 'Escape') {
                  event.stopPropagation();
                  setTitleDraft(task.title);
                  setEditingTitle(false);
                }
              }}
            />
          ) : (
            <button
              type="button"
              disabled={readOnly}
              onClick={() => setEditingTitle(true)}
              className="min-w-0 truncate rounded-ui px-1 py-1 text-left text-sm text-ink hover:bg-surface hover:underline disabled:text-ink-muted"
            >
              {task.title}
            </button>
          ),
        )}
      {fields.includes('status') &&
        label(
          t('Статус'),
          <InlineSelect
            label={STATUS_LABELS[task.status] || task.status}
            value={task.status}
            options={Object.entries(STATUS_LABELS).map(([value, text]) => ({ value, label: text }))}
            onChange={(value) => edit('status', value, t('Статус'))}
            ariaLabel={t('Статус')}
          />,
        )}
      {fields.includes('stage') &&
        label(
          t('Фаза'),
          readOnly || stageReadOnly ? (
            <span className="px-2 text-sm text-ink-faint">{STATUS_LABELS[task.status] || '—'}</span>
          ) : (
            <InlineSelect
              label={
                stageOptions.find((stage) => String(stage.id) === String(task.stageId))?.name ||
                (task.stageId && task.stageId !== '0' ? t('Фаза') : t('Без фазы'))
              }
              value={String(task.stageId || '0')}
              options={stageOptions.map((stage) => ({
                value: String(stage.id),
                label: stage.name,
              }))}
              onChange={(value) => {
                rememberTask(task);
                void moveTaskToStage(task.id, value)
                  .then((undo) => {
                    if (undo)
                      toasts.undoable(t('Фаза изменена'), () =>
                        undoTaskStage(task.id, undo).catch((error) =>
                          toasts.failed(t('Не удалось отменить'), error),
                        ),
                      );
                  })
                  .catch((error) => toasts.failed(t('Фаза не сохранилась'), error));
              }}
              ariaLabel={t('Фаза')}
            />
          ),
        )}
      {fields.includes('assignee') &&
        label(
          t('Исполнитель'),
          <InlineSelect
            label={
              task.assigneeName || users.find((user) => user.id === task.assigneeId)?.name || '—'
            }
            value={task.assigneeId || 'unassigned'}
            options={[
              { value: 'unassigned', label: '—' },
              ...users.map((user) => ({ value: user.id, label: user.name })),
            ]}
            onChange={(value) =>
              edit('assigneeId', value === 'unassigned' ? '' : value, t('Исполнитель'))
            }
            ariaLabel={t('Исполнитель')}
          />,
        )}
      {fields.includes('prio') &&
        label(
          t('Приоритет'),
          <InlineSelect
            label={prioFromTags(task.tags || []) || '—'}
            value={prioFromTags(task.tags || []) || ''}
            options={[
              { value: '', label: '—' },
              ...TASK_PRIOS.map((item) => ({ value: item, label: item })),
            ]}
            onChange={(value) =>
              edit('tags', null, t('Приоритет'), () =>
                setTaskPrio(task.id, (value || null) as TaskPrio | null),
              )
            }
            ariaLabel={t('Приоритет')}
          />,
        )}
      {fields.includes('size') &&
        label(
          t('Размер'),
          <InlineSelect
            label={sizeFromTags(task.tags || []) || '—'}
            value={sizeFromTags(task.tags || []) || ''}
            options={[
              { value: '', label: '—' },
              ...(sprintIdFromTags(task.tags || []) ? SPRINT_SIZES : TASK_SIZES).map((item) => ({
                value: item,
                label: item === 'XL' ? t('XL (разбить)') : item,
              })),
            ]}
            onChange={(value) =>
              edit('tags', null, t('Размер'), () =>
                setTaskSize(task.id, (value || null) as TaskSize | null),
              )
            }
            ariaLabel={t('Размер')}
          />,
        )}
      {fields.includes('deadline') &&
        label(
          t('Дедлайн'),
          <DateField
            aria-label={t('Дедлайн')}
            size="sm"
            variant="underline"
            placeholder={t('Без срока')}
            value={inputDate(task.dueDate)}
            onChange={(value) =>
              edit('deadline', dateWithKeptTime(value, task.dueDate), t('Дедлайн'))
            }
            className="w-full min-w-0 [&_input]:border-transparent [&_input]:hover:border-line"
          />,
        )}
      {showActual &&
        label(
          t('Факт, ч'),
          <span className="px-2 text-sm text-ink">
            {task.actualTime || 0} {t('ч')}
          </span>,
        )}
    </div>
  );
}
