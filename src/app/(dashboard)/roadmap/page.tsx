'use client';

import { useMemo, useState } from 'react';
import PageHeader from '@/components/PageHeader';
import ProjectGantt from '@/components/project/ProjectGantt';
import { SelectField } from '@/components/monos/SelectField';
import { useKanbanStore } from '@/store/kanban';
import { t } from '@/lib/i18n';

export default function RoadmapPage() {
  const projects = useKanbanStore((state) => state.projects);
  const [client, setClient] = useState('all');
  const clients = useMemo(
    () => [...new Set(projects.map((project) => project.client).filter(Boolean))] as string[],
    [projects],
  );
  const toolbar = (
    <SelectField
      variant="boxed"
      size="sm"
      aria-label={t('Клиент')}
      value={client}
      onChange={(event) => setClient(event.target.value)}
      options={[
        { value: 'all', label: t('Все клиенты') },
        { value: 'none', label: t('Без клиента') },
        ...clients.map((value) => ({ value, label: value })),
      ]}
      className="w-full sm:w-56"
    />
  );

  return (
    <div className="min-h-dvh bg-canvas pb-12">
      <PageHeader
        title={t('Roadmap')}
        description={t('Корневые задачи всех проектов по плановым срокам и дедлайнам')}
      />
      <div className="mt-4">
        <ProjectGantt projectId="all" roadmap client={client} toolbar={toolbar} />
      </div>
    </div>
  );
}
