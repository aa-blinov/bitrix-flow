'use client';

import { useEffect, useMemo, useState } from 'react';
import { FlaskConical } from 'lucide-react';
import type { BxTask } from '@/types/bitrix';
import { useKanbanStore, useUserDirectory } from '@/store/kanban';
import { Badge } from '@/components/monos/Badge';
import { Button } from '@/components/monos/Button';
import { Notice } from '@/components/monos/Notice';
import { SelectField } from '@/components/monos/SelectField';
import { TextArea } from '@/components/monos/TextArea';
import { TextField } from '@/components/monos/TextField';
import { useTaskToasts } from '@/components/monos/toast';
import {
  RND_DECISIONS,
  RND_SOURCES,
  parseRndDescription,
  rndDecisionFromTags,
  rndLimitFromTags,
  rndPersonFromTags,
  rndSourceFromTags,
  rndStateFromTags,
  type RndDecision,
  type RndSource,
  type RndState,
} from '@/lib/workflow-shared';
import { discoveryDoR, type DiscoveryDoRMissing } from '@/lib/discovery-shared';
import { t } from '@/lib/i18n';

const STATE_LABELS: Record<RndState, string> = {
  queue: 'В очереди',
  active: 'В работе',
  review: 'На приёмке',
  done: 'Завершено',
  parked: 'Отложено',
};

const SOURCE_LABELS: Record<RndSource, string> = {
  product: 'Продукт',
  market: 'Рынок и клиенты',
  tech: 'Технологии',
};

const DECISION_LABELS: Record<RndDecision, string> = {
  requirements: 'В Requirements',
  initiative: 'Вернуть в Инициативу',
  delivery: 'Передать в Delivery',
  closed: 'Закрыть исследование',
};

const DOR_MISSING_LABELS: Record<DiscoveryDoRMissing, string> = {
  project: 'Проект',
  kind: 'Тип задачи',
  prio: 'Приоритет',
  requirements: 'Требования в описании',
  acceptance: 'Критерии приёмки',
  dependencies: 'Зависимости проверены',
  blockers: 'Блокеры проверены',
  size: 'Размер',
  draft: 'Снять черновик',
};

export default function RndTaskFields({ task }: { task: BxTask }) {
  const updateRndTask = useKanbanStore((state) => state.updateRndTask);
  const currentUser = useKanbanStore((state) => state.currentUser);
  const users = useUserDirectory();
  const toasts = useTaskToasts();
  const tags = useMemo(() => task.tags || [], [task.tags]);
  const state = rndStateFromTags(tags) || 'queue';
  const source = rndSourceFromTags(tags);
  const limit = rndLimitFromTags(tags);
  const initiator = rndPersonFromTags(tags, 'initiator');
  const acceptor = rndPersonFromTags(tags, 'acceptor');
  const decision = rndDecisionFromTags(tags);
  const description = useMemo(() => parseRndDescription(task.description), [task.description]);
  const [form, setForm] = useState({
    source: source || '',
    limit: limit ? String(limit) : '',
    initiator: initiator || '',
    acceptor: acceptor || '',
    goal: description.goal,
    questions: description.questions,
    report: description.report,
    decisionNote: description.decisionNote,
    decision: decision || '',
  });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setForm({
      source: source || '',
      limit: limit ? String(limit) : '',
      initiator: initiator || '',
      acceptor: acceptor || '',
      goal: description.goal,
      questions: description.questions,
      report: description.report,
      decisionNote: description.decisionNote,
      decision: decision || '',
    });
  }, [acceptor, decision, description, initiator, limit, source]);

  const userOptions = useMemo(
    () => users.map((user) => ({ value: user.id, label: user.name })),
    [users],
  );
  const acceptorName = users.find((user) => user.id === acceptor)?.name || acceptor;
  const acceptorMismatch = Boolean(acceptor && currentUser.id && acceptor !== currentUser.id);
  const dor = useMemo(
    () => discoveryDoR({ projectId: task.projectId, description: description.base, tags }),
    [description.base, tags, task.projectId],
  );

  const save = async (patch: Record<string, unknown>) => {
    if (saving) return;
    setSaving(true);
    try {
      const result = await updateRndTask(task.id, {
        source: (form.source || null) as RndSource | null,
        limitHours: form.limit ? Number(form.limit) : null,
        initiatorId: form.initiator || null,
        acceptorId: form.acceptor || null,
        goal: form.goal,
        questions: form.questions,
        report: form.report,
        decisionNote: form.decisionNote,
        ...patch,
      });
      if (result.transitioned) toasts.saved(t('R&D завершён, задача передана в Delivery'));
      else if (result.completed) toasts.saved(t('R&D завершён, задача закрыта'));
      else if (patch.decision === 'delivery' && !dor.ready)
        toasts.saved(t('Задача переведена в Ready: для Delivery не хватает DoR'));
      else toasts.saved(t('R&D обновлён'));
    } catch (error) {
      toasts.failed(t('Не удалось сохранить R&D'), error);
    } finally {
      setSaving(false);
    }
  };

  const move = (next: RndState) =>
    void save({ state: next, ...(next !== 'done' ? { decision: null } : {}) });

  return (
    <section
      aria-label={t('R&D')}
      className="space-y-3 rounded-ui border border-line bg-surface-2/30 p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-whisper font-bold uppercase tracking-widest text-ink-faint">
          <FlaskConical size={12} strokeWidth={1.7} /> {t('R&D')}
        </div>
        <Badge tone={state === 'active' ? 'accent' : state === 'review' ? 'warning' : 'neutral'}>
          {t(STATE_LABELS[state])}
        </Badge>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField
          label={t('Источник исследования')}
          variant="boxed"
          size="sm"
          value={form.source}
          onChange={(event) => setForm((current) => ({ ...current, source: event.target.value }))}
          options={[
            { value: '', label: '—' },
            ...RND_SOURCES.map((value) => ({ value, label: t(SOURCE_LABELS[value]) })),
          ]}
        />
        <TextField
          label={t('Лимит, часов')}
          variant="boxed"
          size="sm"
          type="number"
          min={1}
          max={999}
          value={form.limit}
          onChange={(event) => setForm((current) => ({ ...current, limit: event.target.value }))}
        />
        <SelectField
          label={t('Инициатор')}
          variant="boxed"
          size="sm"
          value={form.initiator}
          onChange={(event) =>
            setForm((current) => ({ ...current, initiator: event.target.value }))
          }
          options={[{ value: '', label: '—' }, ...userOptions]}
        />
        <SelectField
          label={t('Принимающий результат')}
          variant="boxed"
          size="sm"
          value={form.acceptor}
          onChange={(event) => setForm((current) => ({ ...current, acceptor: event.target.value }))}
          options={[{ value: '', label: '—' }, ...userOptions]}
        />
      </div>

      <TextArea
        label={t('Цель исследования')}
        variant="boxed"
        size="sm"
        value={form.goal}
        onChange={(event) => setForm((current) => ({ ...current, goal: event.target.value }))}
      />
      <TextArea
        label={t('Вопросы исследования')}
        variant="boxed"
        size="sm"
        value={form.questions}
        onChange={(event) => setForm((current) => ({ ...current, questions: event.target.value }))}
      />

      {(state === 'active' || state === 'review' || state === 'done') && (
        <TextArea
          label={t('Отчёт об исследовании')}
          variant="boxed"
          size="sm"
          value={form.report}
          onChange={(event) => setForm((current) => ({ ...current, report: event.target.value }))}
        />
      )}

      {state === 'done' && (
        <>
          <TextArea
            label={t('Комментарий к решению')}
            variant="boxed"
            size="sm"
            value={form.decisionNote}
            onChange={(event) =>
              setForm((current) => ({ ...current, decisionNote: event.target.value }))
            }
          />
          <SelectField
            label={t('Решение по R&D')}
            variant="boxed"
            size="sm"
            value={form.decision}
            onChange={(event) =>
              setForm((current) => ({ ...current, decision: event.target.value }))
            }
            options={[
              { value: '', label: t('Выберите решение') },
              ...RND_DECISIONS.map((value) => ({ value, label: t(DECISION_LABELS[value]) })),
            ]}
          />
          {form.decision === 'delivery' &&
            (dor.ready ? (
              <Notice tone="success">
                {t('DoR готов: после решения задача перейдёт в Delivery')}
              </Notice>
            ) : (
              <Notice tone="warning">
                {t(
                  'Для передачи в Delivery не хватает: {0}. Задача получит статус Ready.',
                  dor.missing.map((item) => t(DOR_MISSING_LABELS[item])).join(', '),
                )}
              </Notice>
            ))}
        </>
      )}

      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" disabled={saving} onClick={() => void save({})}>
          {t('Сохранить R&D')}
        </Button>
        {state === 'queue' && (
          <Button size="sm" disabled={saving} onClick={() => move('active')}>
            {t('Начать исследование')}
          </Button>
        )}
        {state === 'active' && (
          <>
            <Button size="sm" disabled={saving} onClick={() => move('review')}>
              {t('На приёмку')}
            </Button>
            <Button size="sm" variant="secondary" disabled={saving} onClick={() => move('parked')}>
              {t('Отложить')}
            </Button>
          </>
        )}
        {state === 'review' && (
          <>
            <Button size="sm" variant="secondary" disabled={saving} onClick={() => move('active')}>
              {t('Вернуть в работу')}
            </Button>
            <Button
              size="sm"
              disabled={saving || acceptorMismatch}
              aria-describedby={acceptorMismatch ? 'rnd-acceptor-hint' : undefined}
              title={
                acceptorMismatch
                  ? t('Завершить может только принимающий результат: {0}', acceptorName)
                  : undefined
              }
              onClick={() => move('done')}
            >
              {t('Завершить исследование')}
            </Button>
          </>
        )}
        {state === 'parked' && (
          <Button size="sm" disabled={saving} onClick={() => move('queue')}>
            {t('Вернуть в очередь')}
          </Button>
        )}
        {state === 'done' && (
          <Button
            size="sm"
            disabled={saving || !form.decision}
            onClick={() => void save({ state: 'done', decision: form.decision as RndDecision })}
          >
            {t('Применить решение')}
          </Button>
        )}
      </div>

      {state === 'review' && acceptorMismatch && (
        <Notice id="rnd-acceptor-hint" tone="warning">
          {t('Завершить может только принимающий результат: {0}', acceptorName)}
        </Notice>
      )}

      {state === 'queue' && (
        <Notice>
          {t('Заполните цель, вопросы, лимит, инициатора и принимающего перед стартом')}
        </Notice>
      )}
    </section>
  );
}
