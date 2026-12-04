'use client';
import { Button } from '@/components/monos/Button';
import { t } from '@/lib/i18n';

export function ReloadButton() {
  return (
    <Button className="mt-5" onClick={() => window.location.reload()}>
      {t('Повторить')}
    </Button>
  );
}
