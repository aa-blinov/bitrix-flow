'use client';

import { Suspense } from 'react';
import LoadingState from '@/components/LoadingState';
import PageHeader from '@/components/PageHeader';
import RndCreateTask from '@/components/RndCreateTask';
import RndBoard from '@/components/project/RndBoard';
import { t } from '@/lib/i18n';

export default function RndPage() {
  return (
    <div className="min-h-dvh bg-canvas pb-12">
      <PageHeader
        title={t('R&D')}
        description={t('Очередь исследований: постановка, дизайн, подтверждение, итог и решение')}
        actions={<RndCreateTask />}
      />
      <div className="mt-4">
        <Suspense fallback={<LoadingState />}>
          <RndBoard />
        </Suspense>
      </div>
    </div>
  );
}
