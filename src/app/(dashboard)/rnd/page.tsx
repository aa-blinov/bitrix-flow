'use client';

import { Suspense } from 'react';
import LoadingState from '@/components/LoadingState';
import PageHeader from '@/components/PageHeader';
import QuickCreateTask from '@/components/QuickCreateTask';
import RndBoard from '@/components/project/RndBoard';
import { t } from '@/lib/i18n';

export default function RndPage() {
  return (
    <div className="min-h-screen bg-canvas pb-12">
      <PageHeader
        title={t('R&D')}
        description={t('Отдельная очередь исследований с целями, лимитами и решениями')}
        actions={<QuickCreateTask discoveryStatus="rnd" />}
      />
      <div className="mt-4">
        <Suspense fallback={<LoadingState />}>
          <RndBoard />
        </Suspense>
      </div>
    </div>
  );
}
