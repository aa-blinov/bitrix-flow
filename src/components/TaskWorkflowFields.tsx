'use client';

import { useState } from 'react';
import { STATUS_LABELS, type BxTask } from '@/types/bitrix';
import { useKanbanStore } from '@/store/kanban';
import { Badge } from '@/components/monos/Badge';
import { Button } from '@/components/monos/Button';
import { Checkbox } from '@/components/monos/Checkbox';
import { Notice } from '@/components/monos/Notice';
import { TextArea } from '@/components/monos/TextArea';
import { useTaskToasts } from '@/components/monos/toast';
import { discoveryStatusFromTags } from '@/lib/discovery-shared';
import {
  DOD_CHECKS,
  dodChecksFromTags,
  hasFlowTag,
  isDeliveryTask,
  isOrganizationalTask,
  type DodCheck,
} from '@/lib/workflow-shared';
import { isServiceTask } from '@/lib/service-tasks';
import { t } from '@/lib/i18n';

const DOD_LABELS: Record<DodCheck, string> = {
  tested: 'Проверки и тестирование выполнены',
  docs: 'Документация обновлена',
  accepted: 'Результат принят',
};

export default function TaskWorkflowFields({ task }: { task: BxTask }) {
  const updateTaskWorkflow = useKanbanStore((state) => state.updateTaskWorkflow);
  const returnTaskToDiscovery = useKanbanStore((state) => state.returnTaskToDiscovery);
  const toasts = useTaskToasts();
  const [saving, setSaving] = useState(false);
  const [reason, setReason] = useState('');
  const tags = task.tags || [];
  const inDiscovery = Boolean(discoveryStatusFromTags(tags));
  const inRnd = discoveryStatusFromTags(tags) === 'rnd';
  const delivery = !inDiscovery || isDeliveryTask(tags);
  const closed = task.status === 'done';
  const service = isServiceTask(tags);
  const checks = dodChecksFromTags(tags);
  const draft = hasFlowTag(tags, 'flow:draft');
  const blocked = hasFlowTag(tags, 'flow:blocked');
  const organizational = hasFlowTag(tags, 'flow:organizational');

  const run = async (action: () => Promise<unknown>, message: string) => {
    if (saving) return;
    setSaving(true);
    try {
      await action();
      toasts.saved(message);
    } catch (error) {
      toasts.failed(t('Не удалось сохранить workflow'), error);
    } finally {
      setSaving(false);
    }
  };

  if (service || inRnd) return null;

  return (
    <section
      aria-label={t('Workflow')}
      className="space-y-3 rounded-ui border border-line bg-surface-2/30 p-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-bold text-ink">{t('Workflow')}</h3>
        {draft && <Badge tone="neutral">{t('Черновик')}</Badge>}
        {blocked && <Badge tone="danger">{t('Блокировка')}</Badge>}
        {organizational && <Badge tone="neutral">{t('Организационное закрытие')}</Badge>}
        {task.client && <Badge tone="neutral">{t('Клиент: {0}', task.client)}</Badge>}
      </div>

      <div className="flex flex-col gap-2">
        <Checkbox
          className="w-full justify-start"
          checked={draft}
          disabled={saving}
          onChange={(event) =>
            void run(
              () => updateTaskWorkflow(task.id, { draft: event.target.checked }),
              t('Workflow обновлён'),
            )
          }
        >
          {t('Черновик')}
        </Checkbox>
        <Checkbox
          className="w-full justify-start"
          checked={blocked}
          disabled={saving}
          onChange={(event) =>
            void run(
              () => updateTaskWorkflow(task.id, { blocked: event.target.checked }),
              t('Workflow обновлён'),
            )
          }
        >
          {t('Блокировка')}
        </Checkbox>
        <Checkbox
          className="w-full justify-start"
          checked={organizational}
          disabled={saving}
          onChange={(event) =>
            void run(
              () => updateTaskWorkflow(task.id, { organizational: event.target.checked }),
              t('Workflow обновлён'),
            )
          }
        >
          {t('Организационное закрытие')}
        </Checkbox>
      </div>

      {delivery && !closed && (
        <div className="flex flex-col gap-2 border-t border-line pt-3">
          <p className="text-xs font-medium text-ink">{t('Definition of Done')}</p>
          {DOD_CHECKS.map((check) => (
            <Checkbox
              key={check}
              className="w-full justify-start"
              checked={checks[check]}
              disabled={saving}
              onChange={(event) =>
                void run(
                  () => updateTaskWorkflow(task.id, { dod: { [check]: event.target.checked } }),
                  t('DoD обновлён'),
                )
              }
            >
              {t(DOD_LABELS[check])}
            </Checkbox>
          ))}
          {(!checks.tested || !checks.accepted) && (
            <Notice tone="warning">
              {t('Перед статусом «Готово» нужны проверки и приёмка результата')}
            </Notice>
          )}
        </div>
      )}

      {!inDiscovery && !closed && (
        <div className="space-y-2 border-t border-line pt-3">
          <TextArea
            label={t('Причина возврата в Discovery')}
            variant="boxed"
            size="sm"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
          <Button
            size="sm"
            variant="secondary"
            disabled={saving || !reason.trim()}
            onClick={() =>
              void run(
                () => returnTaskToDiscovery(task.id, reason),
                t('Задача возвращена в Discovery'),
              )
            }
          >
            {t('Вернуть в Discovery')}
          </Button>
        </div>
      )}

      {inDiscovery && organizational && !closed && (
        <Button
          size="sm"
          variant="secondary"
          disabled={saving}
          onClick={() =>
            void run(
              () => updateTaskWorkflow(task.id, { closeOrganizational: true }),
              t('Задача закрыта организационно'),
            )
          }
        >
          {t('Закрыть организационно')}
        </Button>
      )}

      {closed && (
        <p className="text-xs text-ink-soft">
          {t('Статус: {0}', STATUS_LABELS[task.status] || task.status)}
        </p>
      )}
    </section>
  );
}
