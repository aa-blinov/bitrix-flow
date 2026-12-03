'use client';

import PageHeader from '@/components/PageHeader';
import ProjectSprints from '@/components/project/ProjectSprints';
import { t } from '@/lib/i18n';

export default function SprintsPage() {
  return (
    <div className="min-h-screen bg-canvas pb-12">
      <PageHeader title={t('Спринты')} description={t('Общий план команды на неделю')} />
      <div className="mt-4">
        <ProjectSprints />
      </div>
    </div>
  );
}
