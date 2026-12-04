'use client';

import { Badge, type Tone } from '@/components/monos/Badge';
import {
  KIND_LABELS,
  kindFromTags,
  prioFromTags,
  type TaskKind,
  type TaskPrio,
} from '@/lib/sprint-shared';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

// Приоритет и тип живут тегами портала, поэтому вид у них один на все экраны:
// одинаковые слова и цвета в списках, карточках доски, сроках и поиске.
const PRIO_TONES: Record<TaskPrio, Tone> = { P1: 'danger', P2: 'warning', P3: 'neutral' };
const KIND_TONES: Record<TaskKind, Tone> = { feature: 'accent', bug: 'danger', debt: 'neutral' };

export function TaskTypePriority({
  tags,
  prio: knownPrio,
  kind: knownKind,
  className,
}: {
  tags?: string[] | null;
  /** Уже разобранные значения: задача спринта приходит с полями, а не с тегами. */
  prio?: TaskPrio | null;
  kind?: TaskKind | null;
  className?: string;
}) {
  const list = tags || [];
  const prio = knownPrio ?? prioFromTags(list);
  const kind = knownKind ?? kindFromTags(list);
  if (!prio && !kind) return null;
  return (
    <span className={cn('inline-flex flex-wrap items-center gap-1', className)}>
      {prio && (
        <Badge
          tone={PRIO_TONES[prio]}
          title={t('Приоритет задачи')}
          className="rounded-ui bg-surface-2 px-1.5 py-0.5"
        >
          {prio}
        </Badge>
      )}
      {kind && (
        <Badge
          tone={KIND_TONES[kind]}
          title={t('Тип задачи')}
          className="rounded-ui bg-surface-2 px-1.5 py-0.5"
        >
          {t(KIND_LABELS[kind])}
        </Badge>
      )}
    </span>
  );
}

/** Строка для подсказки там, где места под бейджи нет: «P1 · Баг · Разработка». */
export function taskMetaText(tags?: string[] | null, projectName?: string | null) {
  const list = tags || [];
  const prio = prioFromTags(list);
  const kind = kindFromTags(list);
  return [prio, kind ? t(KIND_LABELS[kind]) : '', projectName || ''].filter(Boolean).join(' · ');
}
