'use client';

import type { ReactNode } from 'react';
import PageHeader from '@/components/PageHeader';
import { t } from '@/lib/i18n';

// Оболочка остаётся клиентской из-за языка, а доска внутри приходит с сервера.
export default function SprintsPageClient({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-canvas pb-12">
      <PageHeader title={t('Спринты')} description={t('Общий план команды на неделю')} />
      <div className="mt-4">{children}</div>
    </div>
  );
}
