'use client';

import { useMemo, useState } from 'react';
import { Circle, CircleCheck, FlaskConical } from 'lucide-react';
import type { BxTask } from '@/types/bitrix';
import { useKanbanStore } from '@/store/kanban';
import { Checkbox } from '@/components/monos/Checkbox';
import { Notice } from '@/components/monos/Notice';
import { SelectField } from '@/components/monos/SelectField';
import { useTaskToasts } from '@/components/monos/toast';
import {
  DISCOVERY_CHECKS,
  DISCOVERY_STAGES,
  discoveryChecksFromTags,
  discoveryDoR,
  discoveryStatusFromTags,
  hasDiscoveryStatusTag,
  type DiscoveryCheck,
  type DiscoveryDoRMissing,
  type DiscoveryStatus,
} from '@/lib/discovery-shared';
import {
  SPRINT_SIZES,
  kindFromTags,
  prioFromTags,
  sizeFromTags,
  sprintIdFromTags,
} from '@/lib/sprint-shared';
import { releaseIdFromTags } from '@/lib/release-shared';
import { parseRndDescription } from '@/lib/workflow-shared';
import { t } from '@/lib/i18n';

const missingLabel = (key: DiscoveryDoRMissing) => {
  const labels: Record<DiscoveryDoRMissing, string> = {
    project: t('Проект'),
    kind: t('Тип задачи'),
    prio: t('Приоритет'),
    requirements: t('Требования'),
    acceptance: t('Критерии приёмки'),
    dependencies: t('Зависимости'),
    blockers: t('Блокирующие вопросы'),
    size: t('Оценка и размер'),
    draft: t('Снять пометку «Черновик»'),
  };
  return labels[key];
};

export default function DiscoveryTaskFields({ task }: { task: BxTask }) {
  const updateDiscoveryTask = useKanbanStore((state) => state.updateDiscoveryTask);
  const toasts = useTaskToasts();
  const [saving, setSaving] = useState(false);
  const tags = task.tags || [];
  const status = discoveryStatusFromTags(tags);
  const conflictingStatus = hasDiscoveryStatusTag(tags) && !status;
  const checks = discoveryChecksFromTags(tags);
  const dor = useMemo(
    () => discoveryDoR({ projectId: task.projectId, description: task.description, tags }),
    [task.projectId, task.description, tags],
  );
  const size = sizeFromTags(tags);
  const inSprint = Boolean(sprintIdFromTags(tags));
  const inRelease = Boolean(releaseIdFromTags(tags));
  const derived: Array<{ id: DiscoveryDoRMissing; label: string; done: boolean }> = [
    {
      id: 'project',
      label: t('Проект определён'),
      done: Boolean(task.projectId && task.projectId !== '0'),
    },
    { id: 'kind', label: t('Тип задачи определён'), done: Boolean(kindFromTags(tags)) },
    { id: 'prio', label: t('Приоритет установлен'), done: Boolean(prioFromTags(tags)) },
    {
      id: 'requirements',
      label: t('Требования описаны'),
      done: Boolean(parseRndDescription(task.description).base.trim()),
    },
    {
      id: 'size',
      label: t('Оценка и размер получены'),
      done: Boolean(size && size !== 'XL' && SPRINT_SIZES.includes(size)),
    },
  ];

  const save = async (input: {
    status?: DiscoveryStatus | null;
    checks?: Partial<Record<DiscoveryCheck, boolean>>;
  }) => {
    if (saving) return;
    setSaving(true);
    try {
      const result = await updateDiscoveryTask(task.id, input);
      if (result.transitioned) toasts.saved(t('Задача передана в Delivery Backlog'));
      else toasts.saved(t('Discovery обновлён'));
    } catch (error) {
      toasts.failed(t('Не удалось сохранить Discovery'), error);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      aria-label={t('Discovery')}
      className="rounded-ui border border-line bg-surface-2/30 p-3"
    >
      <div className="mb-2 flex items-center gap-1.5 text-whisper font-bold uppercase tracking-widest text-ink-faint">
        <FlaskConical size={12} strokeWidth={1.7} /> {t('Discovery')}
      </div>
      <SelectField
        variant="boxed"
        aria-label={t('Статус Discovery')}
        value={status || ''}
        disabled={saving || inSprint || inRelease || status === 'rnd'}
        onChange={(event) =>
          void save({ status: (event.target.value || null) as DiscoveryStatus | null })
        }
        options={[
          { value: '', label: t('Не в Discovery') },
          ...DISCOVERY_STAGES.map((stage) => ({ value: stage.id, label: t(stage.label) })),
        ]}
      />

      {conflictingStatus && (
        <div className="mt-2">
          <Notice tone="danger">
            {t('У задачи несколько статусов Discovery. Выберите один.')}
          </Notice>
        </div>
      )}
      {status === 'rnd' && (
        <div className="mt-2">
          <Notice>{t('R&D завершается через панель R&D и решение по результату')}</Notice>
        </div>
      )}
      {inSprint && (
        <div className="mt-2">
          <Notice tone="warning">{t('Сначала верните задачу из спринта в бэклог')}</Notice>
        </div>
      )}
      {inRelease && (
        <div className="mt-2">
          <Notice tone="warning">{t('Сначала уберите задачу из релиза')}</Notice>
        </div>
      )}
      {status && (
        <div className="mt-3 space-y-2">
          <p className="text-xs font-medium text-ink">{t('Definition of Ready')}</p>
          <ul className="space-y-1.5">
            {derived.map((item) => (
              <li key={item.id} className="flex items-center gap-2 text-xs text-ink-soft">
                {item.done ? (
                  <CircleCheck size={14} strokeWidth={1.7} className="shrink-0 text-success-text" />
                ) : (
                  <Circle size={14} strokeWidth={1.7} className="shrink-0 text-ink-faint" />
                )}
                <span className={item.done ? '' : 'text-ink-faint'}>{item.label}</span>
              </li>
            ))}
            {DISCOVERY_CHECKS.map((check) => (
              <li key={check.id}>
                <Checkbox
                  checked={checks[check.id]}
                  disabled={saving || inSprint || inRelease}
                  onChange={(event) => void save({ checks: { [check.id]: event.target.checked } })}
                >
                  {t(check.label)}
                </Checkbox>
              </li>
            ))}
          </ul>
          {status === 'ready' && !dor.ready && (
            <Notice tone="warning">
              {t('До Delivery не хватает: {0}', dor.missing.map(missingLabel).join(', '))}
            </Notice>
          )}
          {status === 'ready' && dor.ready && (
            <Notice tone="success">{t('DoR выполнен, задача готова к Delivery Backlog')}</Notice>
          )}
        </div>
      )}
    </section>
  );
}
