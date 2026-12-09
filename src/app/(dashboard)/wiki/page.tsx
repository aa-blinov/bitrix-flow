'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/monos/Button';
import { Card } from '@/components/monos/Card';
import { Tabs } from '@/components/monos/Tabs';
import PageHeader from '@/components/PageHeader';
import LoadingState from '@/components/LoadingState';
import BitrixText from '@/components/BitrixText';
import type { WikiDocument, WikiKind } from '@/lib/wiki';
import { dateFormat, t } from '@/lib/i18n';

type WikiDocuments = Record<WikiKind, WikiDocument>;

const UPDATED_FORMAT = dateFormat({ dateStyle: 'medium', timeStyle: 'short' });

export default function WikiPage() {
  const searchParams = useSearchParams();
  const requestedDoc = searchParams.get('doc');
  const [active, setActive] = useState<WikiKind>(() =>
    requestedDoc === 'technical' ? 'technical' : 'product',
  );
  const [documents, setDocuments] = useState<WikiDocuments | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (force = false) => {
    setIsLoading(true);
    setError('');
    try {
      const response = await fetch(`/api/wiki${force ? '?force=1' : ''}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || t('Не удалось загрузить документацию'));
      setDocuments(data);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('Не удалось загрузить документацию'));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const select = (kind: string) => {
    if (kind !== 'product' && kind !== 'technical') return;
    setActive(kind);
    const params = new URLSearchParams(window.location.search);
    params.set('doc', kind);
    window.history.replaceState(null, '', `?${params.toString()}`);
  };

  const current = documents?.[active];

  return (
    <div className="flex flex-1 flex-col gap-4">
      <PageHeader
        title={t('Документация')}
        description={t('Источник: база знаний Bitrix24')}
        actions={
          <Button
            variant="secondary"
            size="sm"
            icon={<RefreshCw className="size-4" strokeWidth={1.7} />}
            loading={isLoading}
            onClick={() => void load(true)}
          >
            {t('Обновить')}
          </Button>
        }
      />

      <Tabs
        items={[
          { id: 'product', label: t('Продуктовая документация') },
          { id: 'technical', label: t('Техническая документация') },
        ]}
        value={active}
        onChange={select}
        label={t('Документация')}
        variant="pill"
        className="px-4 sm:px-6"
      />

      {error && documents && (
        <p role="alert" className="px-4 text-sm text-danger-text sm:px-6">
          {error}
        </p>
      )}

      {isLoading && !documents ? (
        <LoadingState />
      ) : error && !documents ? (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3 p-4">
            <p role="alert" className="text-sm text-danger-text">
              {error}
            </p>
            <Button variant="secondary" size="sm" onClick={() => void load(true)}>
              {t('Повторить')}
            </Button>
          </div>
        </Card>
      ) : current ? (
        <Card padding="none" className="mx-4 mb-6 sm:mx-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-6">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-ink">{current.title}</p>
              {current.updatedAt && !Number.isNaN(new Date(current.updatedAt).getTime()) && (
                <p className="text-xs text-ink-faint">
                  {t('Обновлено')}: {UPDATED_FORMAT.format(new Date(current.updatedAt))}
                </p>
              )}
            </div>
            <Button
              variant="quiet"
              size="sm"
              href={current.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('Открыть в Bitrix24')}
            </Button>
          </div>
          <article className="px-4 py-5 sm:px-6 sm:py-6">
            <BitrixText text={current.markdown} markdown />
          </article>
        </Card>
      ) : null}
    </div>
  );
}
