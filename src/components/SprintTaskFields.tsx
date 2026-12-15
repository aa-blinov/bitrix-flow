'use client';

import { useEffect, useMemo, useState } from 'react';
import { CalendarSync } from 'lucide-react';
import type { BxTask } from '@/types/bitrix';
import { useKanbanStore } from '@/store/kanban';
import { SelectField } from '@/components/monos/SelectField';
import { useTaskToasts } from '@/components/monos/toast';
import { sizeFromTags, sprintIdFromTags, type SprintOption } from '@/lib/sprint-shared';
import { hasDiscoveryStatusTag } from '@/lib/discovery-shared';
import { hasRndTag } from '@/lib/workflow-shared';
import { isServiceTask } from '@/lib/service-tasks';
import { t } from '@/lib/i18n';

export default function SprintTaskFields({ task }: { task: BxTask }) {
  const setTaskSprint = useKanbanStore((state) => state.setTaskSprint);
  const toasts = useTaskToasts();
  const [sprints, setSprints] = useState<SprintOption[]>([]);
  const [saving, setSaving] = useState(false);
  const tags = task.tags || [];
  const current = sprintIdFromTags(tags) || '';
  const currentSprint = sprints.find((sprint) => sprint.id === current);

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/sprints?options=1')
      .then((response) => response.json())
      .then((data) => {
        if (!cancelled) setSprints(Array.isArray(data.sprints) ? data.sprints : []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Причину блокировки показываем заранее: сервер отказал бы в тех же случаях.
  // Незакрытую задачу из завершённой недели унести можно: сервер пометит её
  // в снимке истории как перенесённую. Закрытую трогать незачем.
  const completedSprint = currentSprint?.status === 'completed' || task.sprintStatus === '5';
  const blocked = isServiceTask(tags)
    ? ''
    : completedSprint && task.status === 'done'
      ? t('Задача завершена: её спринт менять не нужно.')
      : !current && sizeFromTags(tags) === 'XL'
        ? t('XL в спринт не попадает: разбейте задачу или поставьте размер меньше.')
        : !current && (hasDiscoveryStatusTag(tags) || hasRndTag(tags))
          ? t('Задача из Discovery попадает в спринт после DoR.')
          : '';

  const options = useMemo(() => {
    const open = sprints.filter((sprint) => sprint.status !== 'completed');
    const label = (sprint: SprintOption) =>
      sprint.status === 'active' ? `${sprint.name} · ${t('Идёт')}` : sprint.name;
    // Завершённую или ещё не загруженную неделю держим в списке, чтобы селект не врал.
    const extra =
      current && !open.some((sprint) => sprint.id === current)
        ? [{ value: current, label: currentSprint?.name || task.sprintName || `#${current}` }]
        : [];
    return [
      { value: '', label: t('Бэклог (без спринта)') },
      ...extra,
      ...open.map((sprint) => ({ value: sprint.id, label: label(sprint) })),
    ];
  }, [current, currentSprint, sprints, task.sprintName]);

  return (
    <section aria-label={t('Спринт')} className="rounded-ui border border-line bg-surface-2/30 p-3">
      <div className="mb-2 flex items-center gap-1.5 text-whisper font-bold uppercase tracking-widest text-ink-faint">
        <CalendarSync size={12} strokeWidth={1.7} /> {t('Спринт')}
      </div>
      <SelectField
        variant="boxed"
        aria-label={t('Спринт задачи')}
        value={current}
        disabled={saving || isServiceTask(tags) || Boolean(blocked)}
        onChange={(event) => {
          const next = sprints.find((sprint) => sprint.id === event.target.value) || null;
          setSaving(true);
          void setTaskSprint(task.id, next)
            .then(() => toasts.saved(t('Спринт задачи изменён')))
            .catch((error) => toasts.failed(t('Не удалось изменить спринт задачи'), error))
            .finally(() => setSaving(false));
        }}
        options={options}
      />
      {blocked && <p className="mt-2 text-xs text-ink-soft">{blocked}</p>}
    </section>
  );
}
