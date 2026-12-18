'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ChevronRight, FileText } from 'lucide-react';
import type { WikiTreeNode } from '@/lib/wiki-types';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

function containsActive(node: WikiTreeNode, activeId: number): boolean {
  return node.id === activeId || node.children.some((child) => containsActive(child, activeId));
}

function TreeItem({
  node,
  activeId,
  onSelect,
  depth = 0,
}: {
  node: WikiTreeNode;
  activeId: number;
  onSelect: () => void;
  depth?: number;
}) {
  const [open, setOpen] = useState(() => depth === 0 || containsActive(node, activeId));
  const hasChildren = node.children.length > 0;
  const active = node.id === activeId;
  return (
    <li>
      <div
        className={cn(
          'flex min-h-9 items-center rounded-ui text-sm transition-colors duration-fast',
          active
            ? 'bg-[color-mix(in_srgb,var(--ui-accent)_12%,transparent)] font-bold text-ink shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ui-accent)_35%,transparent)]'
            : 'text-ink-soft hover:bg-surface hover:text-ink',
        )}
      >
        {hasChildren ? (
          <button
            type="button"
            aria-label={
              open ? t('Свернуть раздел {0}', node.title) : t('Развернуть раздел {0}', node.title)
            }
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
            className="flex size-8 shrink-0 items-center justify-center rounded-ui hover:bg-surface-2"
          >
            <ChevronRight
              size={14}
              strokeWidth={1.7}
              className={cn('transition-transform duration-fast', open && 'rotate-90')}
            />
          </button>
        ) : (
          <span className="size-8 shrink-0" aria-hidden />
        )}
        <Link
          href={`/wiki?doc=${node.id}`}
          onClick={onSelect}
          aria-current={active ? 'page' : undefined}
          className="flex min-w-0 flex-1 items-center gap-2 py-1 pr-2"
        >
          <FileText size={14} strokeWidth={1.7} className="shrink-0 text-ink-faint" />
          <span className="truncate">{node.title}</span>
        </Link>
      </div>
      {hasChildren && open && (
        <ul className="ml-4 border-l border-line pl-1">
          {node.children.map((child) => (
            <TreeItem
              key={`${child.id}:${activeId}`}
              node={child}
              activeId={activeId}
              onSelect={onSelect}
              depth={depth + 1}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

export function WikiTree({
  trees,
  activeId,
  onSelect,
}: {
  trees: Record<'product' | 'technical', WikiTreeNode[]>;
  activeId: number;
  onSelect: () => void;
}) {
  return (
    <nav aria-label={t('Иерархия статей')} className="space-y-4">
      <div>
        <p className="mb-1 px-2 text-whisper font-bold uppercase tracking-widest text-ink-faint">
          {t('Продуктовая документация')}
        </p>
        <ul className="space-y-0.5">
          {trees.product.map((node) => (
            <TreeItem
              key={`${node.id}:${activeId}`}
              node={node}
              activeId={activeId}
              onSelect={onSelect}
            />
          ))}
        </ul>
      </div>
      <div>
        <p className="mb-1 px-2 text-whisper font-bold uppercase tracking-widest text-ink-faint">
          {t('Техническая документация')}
        </p>
        <ul className="space-y-0.5">
          {trees.technical.map((node) => (
            <TreeItem
              key={`${node.id}:${activeId}`}
              node={node}
              activeId={activeId}
              onSelect={onSelect}
            />
          ))}
        </ul>
      </div>
    </nav>
  );
}
