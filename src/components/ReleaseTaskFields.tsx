'use client';

import { useEffect, useMemo, useState } from 'react';
import { Rocket } from 'lucide-react';
import type { BxTask } from '@/types/bitrix';
import { useKanbanStore } from '@/store/kanban';
import { SelectField } from '@/components/monos/SelectField';
import { useTaskToasts } from '@/components/monos/toast';
import { releaseIdFromTags, type Release } from '@/lib/release-shared';
import { isServiceTask } from '@/lib/service-tasks';
import { t } from '@/lib/i18n';

export default function ReleaseTaskFields({ task }: { task: BxTask }) {
  const projects = useKanbanStore((state) => state.projects);
  const setTaskRelease = useKanbanStore((state) => state.setTaskRelease);
  const toasts = useTaskToasts();
  const [releases, setReleases] = useState<Release[]>([]);
  const [saving, setSaving] = useState(false);
  const tags = task.tags || [];
  const current = releaseIdFromTags(tags) || task.releaseId || '';
  const service = isServiceTask(tags);
  const client = projects.find((project) => project.id === task.projectId)?.client;

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/releases?options=1')
      .then((response) => response.json())
      .then((data) => {
        if (!cancelled) setReleases(Array.isArray(data.releases) ? data.releases : []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const options = useMemo(() => {
    const visible = releases.filter(
      (release) => release.status !== 'completed' || release.id === current,
    );
    if (current && !visible.some((release) => release.id === current))
      visible.unshift({
        id: current,
        name: task.releaseName || `#${current}`,
        goal: '',
        status: 'completed',
        dateStart: null,
        dateEnd: null,
        ownerId: '',
        ownerName: '',
        stats: {
          tasks: 0,
          done: 0,
          open: 0,
          plannedHours: 0,
          doneHours: 0,
          unsized: 0,
          readiness: 0,
          clients: [],
        },
      });
    return [
      { value: '', label: t('Без релиза') },
      ...visible.map((release) => ({ value: release.id, label: release.name })),
    ];
  }, [current, releases, task.releaseName]);

  return (
    <section aria-label={t('Релиз')} className="rounded-ui border border-line bg-surface-2/30 p-3">
      <div className="mb-2 flex items-center gap-1.5 text-whisper font-bold uppercase tracking-widest text-ink-faint">
        <Rocket size={12} strokeWidth={1.7} /> {t('Релиз')}
      </div>
      <SelectField
        variant="boxed"
        aria-label={t('Релиз задачи')}
        value={current}
        disabled={saving || service}
        onChange={(event) => {
          const next = event.target.value || null;
          setSaving(true);
          void setTaskRelease(task.id, next)
            .then(() => toasts.saved(t('Релиз задачи изменён')))
            .catch((error) => toasts.failed(t('Не удалось изменить релиз задачи'), error))
            .finally(() => setSaving(false));
        }}
        options={options}
      />
      {client && (
        <p className="mt-2 text-xs text-ink-soft">
          {t('Клиент')}: {client}
        </p>
      )}
    </section>
  );
}
