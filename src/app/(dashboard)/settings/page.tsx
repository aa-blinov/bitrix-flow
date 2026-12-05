'use client';

import { useCallback, useState } from 'react';
import PageHeader from '@/components/PageHeader';
import LoadingState from '@/components/LoadingState';
import DigestSettings from '@/components/settings/DigestSettings';
import HoursSettings from '@/components/settings/HoursSettings';
import SizeHoursSettings from '@/components/settings/SizeHoursSettings';
import McpTokens from '@/components/settings/McpTokens';
import { t } from '@/lib/i18n';

export default function SettingsPage() {
  const [ready, setReady] = useState(() => new Set<string>());
  const markReady = useCallback((key: string) => {
    setReady((current) => {
      if (current.has(key)) return current;
      const next = new Set(current);
      next.add(key);
      return next;
    });
  }, []);
  const hoursReady = useCallback(() => markReady('hours'), [markReady]);
  const sizesReady = useCallback(() => markReady('sizes'), [markReady]);
  const digestReady = useCallback(() => markReady('digest'), [markReady]);
  const tokensReady = useCallback(() => markReady('tokens'), [markReady]);
  const allReady = ready.size === 4;

  return (
    <div className="min-h-screen bg-canvas">
      <PageHeader
        title={t('Настройки')}
        description={t('Общие настройки команды меняет администратор, токены MCP у каждого свои')}
      />
      <div className="mx-auto max-w-3xl p-4 lg:p-6" aria-busy={!allReady}>
        {!allReady && <LoadingState className="min-h-[60vh]" />}
        <div className={allReady ? 'space-y-10' : 'hidden'}>
          <HoursSettings onReady={hoursReady} />
          <SizeHoursSettings onReady={sizesReady} />
          <DigestSettings onReady={digestReady} />
          <McpTokens onReady={tokensReady} />
        </div>
      </div>
    </div>
  );
}
