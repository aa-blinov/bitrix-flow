'use client';

import dynamic from 'next/dynamic';
import PageHeader from '@/components/PageHeader';
import QuickCreateTask from '@/components/QuickCreateTask';
import LoadingState from '@/components/LoadingState';
import { t } from '@/lib/i18n';

const DiscoveryBoard = dynamic(() => import('@/components/project/DiscoveryBoard'), {
  loading: () => <LoadingState />,
});

export default function DiscoveryPage() {
  return (
    <div className="min-h-screen bg-canvas pb-4">
      <PageHeader
        title={t('Discovery Board')}
        description={t('Инициативы, исследования и подготовка задач к разработке')}
        actions={<QuickCreateTask discoveryStatus="initiative" />}
      />
      <DiscoveryBoard />
    </div>
  );
}
