import { WifiOff } from 'lucide-react';
import { t } from '@/lib/i18n';
import { ReloadButton } from './ReloadButton';

export const metadata = { title: 'Нет сети' };

export default function OfflinePage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas p-6">
      <div className="w-full max-w-md rounded-ui border border-line bg-surface p-6 text-center">
        <WifiOff className="mx-auto text-ink-faint" size={32} strokeWidth={1.7} aria-hidden />
        <h1 className="mt-3 text-xl font-bold text-ink">{t('Нет сети')}</h1>
        <p className="mt-2 text-sm text-ink-soft">
          {t('Задачи и сообщения откроются, когда появится интернет.')}
        </p>
        <ReloadButton />
      </div>
    </main>
  );
}
