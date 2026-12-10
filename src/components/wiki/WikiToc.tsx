'use client';

import { ListTree } from 'lucide-react';
import type { WikiHeading } from '@/lib/wiki-types';
import { t } from '@/lib/i18n';

export function WikiToc({ headings }: { headings: WikiHeading[] }) {
  if (!headings.length) return null;
  return (
    <nav aria-label={t('Содержание')} className="space-y-0.5 text-sm">
      {headings.map((heading) => (
        <a
          key={heading.id}
          href={`#${heading.id}`}
          style={{ paddingLeft: `${Math.max(0, heading.level - 1) * 12}px` }}
          className="block rounded-ui px-2 py-1 text-ink-soft hover:bg-surface-2 hover:text-ink"
        >
          {heading.text}
        </a>
      ))}
    </nav>
  );
}

export function WikiTocToggle({ open, onClick }: { open: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls="wiki-toc"
      onClick={onClick}
      className="inline-flex min-h-9 items-center gap-2 rounded-ui px-2.5 text-sm text-ink-soft transition-colors duration-fast hover:bg-surface hover:text-ink"
    >
      <ListTree size={16} strokeWidth={1.7} />
      {t('Содержание')}
    </button>
  );
}
