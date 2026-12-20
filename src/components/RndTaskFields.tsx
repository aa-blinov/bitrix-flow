'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { FlaskConical } from 'lucide-react';
import type { BxTask } from '@/types/bitrix';
import { useKanbanStore, useUserDirectory } from '@/store/kanban';
import { Badge } from '@/components/monos/Badge';
import { Button } from '@/components/monos/Button';
import { Checkbox } from '@/components/monos/Checkbox';
import { Fieldset } from '@/components/monos/Fieldset';
import { Notice } from '@/components/monos/Notice';
import { SelectField } from '@/components/monos/SelectField';
import { TextArea } from '@/components/monos/TextArea';
import { TextField } from '@/components/monos/TextField';
import { useTaskToasts } from '@/components/monos/toast';
import {
  RND_CONFIDENCE,
  RND_DECISIONS,
  RND_DELIVERABLES,
  RND_KINDS,
  RND_MISSING_LABELS,
  RND_QUESTION_TYPES,
  RND_SOURCES,
  RND_STATE_ORDER,
  RND_TEXT_FIELD_KEYS,
  isRndConfirmed,
  parseRndDescription,
  rndConfidenceFromTags,
  rndDecisionFromTags,
  rndDeliverablesFromTags,
  rndKindFromTags,
  rndLimitFromTags,
  rndMissingFor,
  rndNextState,
  rndPersonFromTags,
  rndQuestionTypeFromTags,
  rndRecommendationFromTags,
  rndRecommendsBuild,
  rndSourceFromTags,
  rndStateFromTags,
  type RndDecision,
  type RndDeliverable,
  type RndDescription,
  type RndState,
  type RndTextField,
  RND_CONFIDENCE_LABELS,
  RND_DECISION_LABELS,
  RND_DELIVERABLE_LABELS,
  RND_FIELD_HINTS,
  RND_FIELD_LABELS,
  RND_KIND_LABELS,
  RND_QUESTION_TYPE_LABELS,
  RND_SOURCE_LABELS,
  RND_STATE_LABELS,
} from '@/lib/workflow-shared';
import { discoveryDoR, type DiscoveryDoRMissing } from '@/lib/discovery-shared';
import { MarkupPreview } from '@/components/BitrixText';
import { t } from '@/lib/i18n';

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

type Form = Record<RndTextField, string> & {
  source: string;
  kind: string;
  questionType: string;
  deliverables: RndDeliverable[];
  confidence: string;
  recommendation: string;
  limit: string;
  initiator: string;
  acceptor: string;
  decision: string;
};

function formFromTask(tags: string[], description: RndDescription): Form {
  const limit = rndLimitFromTags(tags);
  const text = Object.fromEntries(RND_TEXT_FIELD_KEYS.map((key) => [key, description[key]]));
  return {
    ...(text as Record<RndTextField, string>),
    source: rndSourceFromTags(tags) || '',
    kind: rndKindFromTags(tags) || '',
    questionType: rndQuestionTypeFromTags(tags) || '',
    deliverables: rndDeliverablesFromTags(tags),
    confidence: rndConfidenceFromTags(tags) || '',
    recommendation: rndRecommendationFromTags(tags) || '',
    limit: limit ? String(limit) : '',
    initiator: rndPersonFromTags(tags, 'initiator') || '',
    acceptor: rndPersonFromTags(tags, 'acceptor') || '',
    decision: rndDecisionFromTags(tags) || '',
  };
}

const STATE_TONE: Partial<Record<RndState, 'accent' | 'warning'>> = {
  design: 'accent',
  active: 'accent',
  confirm: 'warning',
  review: 'warning',
};

export default function RndTaskFields({ task }: { task: BxTask }) {
  const updateRndTask = useKanbanStore((state) => state.updateRndTask);
  const updateTaskField = useKanbanStore((state) => state.updateTaskField);
  const currentUser = useKanbanStore((state) => state.currentUser);
  const users = useUserDirectory();
  const toasts = useTaskToasts();
  // Ключ по содержимому, а не по ссылке: перезагрузка доски отдаёт новый массив
  // тех же тегов, и форма сбросила бы то, что человек ещё не сохранил.
  const tagsKey = (task.tags || []).join('\n');
  const tags = useMemo(() => (tagsKey ? tagsKey.split('\n') : []), [tagsKey]);
  const description = useMemo(() => parseRndDescription(task.description), [task.description]);
  const saved = useMemo(() => formFromTask(tags, description), [tags, description]);
  const state = rndStateFromTags(tags) || 'queue';
  const order = RND_STATE_ORDER[state];
  const [form, setForm] = useState<Form>(saved);
  const [formSource, setFormSource] = useState(saved);
  const [saving, setSaving] = useState(false);

  // Ответ сервера и чужие правки меняют сохранённое состояние: форма идёт за ним.
  if (formSource !== saved) {
    setFormSource(saved);
    setForm(saved);
  }

  const set = (key: keyof Form) => (value: string) =>
    setForm((current) => ({ ...current, [key]: value }));
  const userOptions = useMemo(
    () => users.map((user) => ({ value: user.id, label: user.name })),
    [users],
  );
  const userName = (id: string) => users.find((user) => user.id === id)?.name || id;
  const tech = form.source === 'tech';
  const check = form.kind === 'check';
  const isInitiator = Boolean(form.initiator && currentUser.id === form.initiator);
  const confirmed = isRndConfirmed(tags);
  const next = rndNextState(state, tags);
  // Подтверждение и решение подсказываются отдельно, рядом со своими кнопками.
  const missing = next
    ? rndMissingFor(next, tags, description).filter(
        (item) => item !== 'confirmed' && item !== 'decision',
      )
    : [];
  const dor = useMemo(
    () => discoveryDoR({ projectId: task.projectId, description: description.base, tags }),
    [description.base, tags, task.projectId],
  );
  // Секции этапов, которые задача уже прошла или проходит. Отложенная задача
  // показывает всё, что успели заполнить до остановки.
  const reached = (stage: RndState, filled: boolean) =>
    order >= RND_STATE_ORDER[stage] || (state === 'parked' && filled);

  const payload = () => {
    const text = Object.fromEntries(RND_TEXT_FIELD_KEYS.map((key) => [key, form[key]]));
    return {
      ...text,
      source: (form.source || null) as never,
      kind: (form.kind || null) as never,
      questionType: (form.questionType || null) as never,
      deliverables: form.deliverables,
      confidence: (form.confidence || null) as never,
      recommendation: (form.recommendation || null) as never,
      limitHours: form.limit ? Number(form.limit) : null,
      initiatorId: form.initiator || null,
      acceptorId: form.acceptor || null,
    };
  };

  const save = async (patch: Record<string, unknown>, done = t('R&D обновлён')) => {
    if (saving) return;
    setSaving(true);
    try {
      const result = await updateRndTask(task.id, { ...payload(), ...patch });
      if (!result.commentSaved)
        toasts.failed(t('Подтверждение сохранено, но комментарий в задачу не записан'));
      else if (result.transitioned) toasts.saved(t('R&D завершён, задача передана в Delivery'));
      else if (result.completed) toasts.saved(t('R&D завершён, задача закрыта'));
      else if (patch.decision === 'delivery' && !dor.ready)
        toasts.saved(t('Задача переведена в Ready: для Delivery не хватает DoR'));
      else toasts.saved(done);
    } catch (error) {
      toasts.failed(t('Не удалось сохранить R&D'), error);
    } finally {
      setSaving(false);
    }
  };

  const move = (target: RndState) => void save({ state: target, decision: null });

  const renameToQuestion = async () => {
    const question = form.question.trim();
    if (!question || question === task.title) return;
    try {
      await updateTaskField(task.id, 'title', question);
      toasts.saved(t('Название заменено вопросом исследования'));
    } catch (error) {
      toasts.failed(t('Не удалось сохранить название'), error);
    }
  };

  const area = (key: RndTextField, required = false, extra?: ReactNode) => (
    <div>
      <TextArea
        label={t(RND_FIELD_LABELS[key])}
        placeholder={t(RND_FIELD_HINTS[key])}
        variant="boxed"
        size="sm"
        rows={3}
        // Поле растёт по тексту: в две строки постановку и итог приходилось листать
        // внутри поля. Без field-sizing (Firefox) остаётся высота в три строки.
        style={{ fieldSizing: 'content', minHeight: 'calc(3lh + 1rem + 2px)' }}
        required={required}
        value={form[key]}
        onChange={(event) => set(key)(event.target.value)}
      />
      <MarkupPreview text={form[key]} />
      {extra}
    </div>
  );

  const toggleDeliverable = (value: RndDeliverable, on: boolean) =>
    setForm((current) => ({
      ...current,
      deliverables: on
        ? [...current.deliverables, value]
        : current.deliverables.filter((item) => item !== value),
    }));

  return (
    <section
      aria-label={t('R&D')}
      className="space-y-4 rounded-ui border border-line bg-surface-2/30 p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-whisper font-bold uppercase tracking-widest text-ink-faint">
          <FlaskConical size={12} strokeWidth={1.7} /> {t('R&D')}
        </div>
        <Badge tone={STATE_TONE[state] || 'neutral'}>{t(RND_STATE_LABELS[state])}</Badge>
      </div>

      <Fieldset legend={t('Постановка')}>
        <div className="grid gap-4 sm:grid-cols-3">
          <SelectField
            label={t('Источник исследования')}
            variant="boxed"
            size="sm"
            required
            placeholder={t('Продукт, рынок и клиенты или технологии')}
            value={form.source}
            onChange={(event) => set('source')(event.target.value)}
            options={RND_SOURCES.map((value) => ({ value, label: t(RND_SOURCE_LABELS[value]) }))}
          />
          <SelectField
            label={t('Инициатор')}
            variant="boxed"
            size="sm"
            disabled={tech}
            hint={tech ? t('У задач «Технологии» инициатор и принимающий — лид R&D') : undefined}
            value={form.initiator}
            onChange={(event) => set('initiator')(event.target.value)}
            options={[{ value: '', label: t('Постановщик задачи') }, ...userOptions]}
          />
          <SelectField
            label={t('Принимающий результат')}
            variant="boxed"
            size="sm"
            disabled={tech}
            value={form.acceptor}
            onChange={(event) => set('acceptor')(event.target.value)}
            options={[{ value: '', label: t('Лид R&D') }, ...userOptions]}
          />
        </div>
        {area('why', true)}
        {area('decide', true)}
        {area('constraints', true)}
        {area('context')}
      </Fieldset>

      {reached('design', Boolean(form.kind || form.question)) && (
        <div className="border-t border-line pt-4">
          <Fieldset legend={t('Дизайн')}>
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField
                label={t('Вид задачи')}
                variant="boxed"
                size="sm"
                required
                placeholder={t('Проверка или разведка')}
                hint={t('Проверка отвечает на вопрос, разведка даёт список гипотез')}
                value={form.kind}
                onChange={(event) => set('kind')(event.target.value)}
                options={RND_KINDS.map((value) => ({ value, label: t(RND_KIND_LABELS[value]) }))}
              />
              {check && (
                <SelectField
                  label={t('Тип вопроса')}
                  variant="boxed"
                  size="sm"
                  required
                  placeholder={t('Можно ли, насколько хорошо или что лучше')}
                  value={form.questionType}
                  onChange={(event) => set('questionType')(event.target.value)}
                  options={RND_QUESTION_TYPES.map((value) => ({
                    value,
                    label: t(RND_QUESTION_TYPE_LABELS[value]),
                  }))}
                />
              )}
            </div>
            {area(
              'question',
              true,
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="quiet"
                  disabled={!form.question.trim() || form.question.trim() === task.title}
                  onClick={() => void renameToQuestion()}
                >
                  {t('Сделать названием')}
                </Button>
                <span className="text-xs text-ink-faint">
                  {t('На «Дизайне» название задачи переписывают этим вопросом')}
                </span>
              </div>,
            )}
            {area('known', true)}
            {check && area('hypotheses', true)}
            {check &&
              (form.questionType === 'quality' || form.questionType === 'comparison') &&
              area('measure', true)}
            {check && (
              <div className="space-y-4">
                {area('successThreshold', true)}
                {area('stopThreshold', true)}
              </div>
            )}
            <div className="space-y-4">
              <TextField
                label={t('Лимит, часов')}
                variant="boxed"
                size="sm"
                type="number"
                min={1}
                max={999}
                required
                placeholder={t('Сколько часов готовы потратить на исследование')}
                hint={t('Если стоит крайний срок, лимит должен в него укладываться')}
                value={form.limit}
                onChange={(event) => set('limit')(event.target.value)}
              />
              <Fieldset legend={t('Что сдаём')}>
                {RND_DELIVERABLES.map((value) => (
                  <Checkbox
                    key={value}
                    checked={form.deliverables.includes(value)}
                    onChange={(event) => toggleDeliverable(value, event.target.checked)}
                  >
                    {t(RND_DELIVERABLE_LABELS[value])}
                  </Checkbox>
                ))}
              </Fieldset>
            </div>
            {check && area('checkpoint', true)}
            {area('outOfScope')}
          </Fieldset>
        </div>
      )}

      {reached('active', Boolean(form.answer)) && (
        <div className="border-t border-line pt-4">
          <Fieldset legend={t('Итог')}>
            {area('answer', true)}
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField
                label={t('Уверенность')}
                variant="boxed"
                size="sm"
                required
                placeholder={t('Высокая, средняя или низкая')}
                value={form.confidence}
                onChange={(event) => set('confidence')(event.target.value)}
                options={RND_CONFIDENCE.map((value) => ({
                  value,
                  label: t(RND_CONFIDENCE_LABELS[value]),
                }))}
              />
              <SelectField
                label={t('Рекомендация')}
                variant="boxed"
                size="sm"
                required
                placeholder={t('Куда результат идёт дальше')}
                value={form.recommendation}
                onChange={(event) => set('recommendation')(event.target.value)}
                options={RND_DECISIONS.map((value) => ({
                  value,
                  label: t(RND_DECISION_LABELS[value]),
                }))}
              />
            </div>
            {area('confidenceNote')}
            {check && area('hypothesesResult', true)}
            {rndRecommendsBuild((form.recommendation || null) as RndDecision | null) &&
              area('estimate', true)}
            {area('materials', true)}
            {area('risks', true)}
            {area(
              'reproduce',
              form.deliverables.includes('prototype') || form.deliverables.includes('solution'),
            )}
          </Fieldset>
        </div>
      )}

      {(state === 'review' || state === 'done') && (
        <div className="border-t border-line pt-4">
          <Fieldset legend={t('Приёмка')}>
            <div>
              <SelectField
                label={t('Решение по R&D')}
                variant="boxed"
                size="sm"
                required
                disabled={state === 'done'}
                placeholder={t('Выберите решение')}
                hint={
                  state === 'review'
                    ? t(
                        'Рекомендацию даёт R&D, решение выбирает инициатор: {0}',
                        userName(form.initiator),
                      )
                    : undefined
                }
                value={form.decision}
                onChange={(event) => set('decision')(event.target.value)}
                options={RND_DECISIONS.map((value) => ({
                  value,
                  label: t(RND_DECISION_LABELS[value]),
                }))}
              />
            </div>
            {area('decisionNote')}
            {state === 'review' &&
              form.decision === 'delivery' &&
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
          </Fieldset>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" disabled={saving} onClick={() => void save({})}>
          {t('Сохранить R&D')}
        </Button>
        {state === 'queue' && (
          <Button size="sm" disabled={saving} onClick={() => move('design')}>
            {t('Взять в дизайн')}
          </Button>
        )}
        {state === 'design' &&
          (tech ? (
            <Button size="sm" disabled={saving} onClick={() => move('active')}>
              {t('Начать исследование')}
            </Button>
          ) : (
            <Button size="sm" disabled={saving} onClick={() => move('confirm')}>
              {t('На подтверждение')}
            </Button>
          ))}
        {state === 'confirm' && (
          <>
            {isInitiator && !confirmed && (
              <Button
                size="sm"
                disabled={saving}
                onClick={() =>
                  void save({ confirm: true }, t('Подтверждение записано в комментарий задачи'))
                }
              >
                {t('Подтверждаю вопрос и порог')}
              </Button>
            )}
            <Button size="sm" disabled={saving || !confirmed} onClick={() => move('active')}>
              {t('Начать исследование')}
            </Button>
          </>
        )}
        {(state === 'design' || state === 'confirm') && (
          <Button
            size="sm"
            variant="secondary"
            disabled={saving}
            onClick={() => move(state === 'design' ? 'queue' : 'design')}
          >
            {state === 'design' ? t('Вернуть в очередь') : t('Вернуть в дизайн')}
          </Button>
        )}
        {state === 'active' && (
          <Button size="sm" disabled={saving} onClick={() => move('review')}>
            {t('На приёмку')}
          </Button>
        )}
        {state === 'review' && (
          <>
            <Button
              size="sm"
              disabled={saving || !form.decision || !isInitiator}
              title={
                !isInitiator
                  ? t('Решение применяет инициатор: {0}', userName(form.initiator))
                  : undefined
              }
              onClick={() => void save({ state: 'done', decision: form.decision as RndDecision })}
            >
              {t('Применить решение')}
            </Button>
            <Button size="sm" variant="secondary" disabled={saving} onClick={() => move('active')}>
              {t('Вернуть в исследование')}
            </Button>
          </>
        )}
        {state === 'parked' && (
          <Button size="sm" disabled={saving} onClick={() => move('queue')}>
            {t('Вернуть в очередь')}
          </Button>
        )}
        {state !== 'parked' && state !== 'done' && (
          <Button size="sm" variant="secondary" disabled={saving} onClick={() => move('parked')}>
            {t('Отложить')}
          </Button>
        )}
      </div>

      {state === 'confirm' && (
        <Notice tone={confirmed ? 'success' : 'info'}>
          {confirmed
            ? t('Инициатор подтвердил вопрос и порог успеха')
            : isInitiator
              ? t(
                  'Проверьте, что ответ на вопрос поможет решить то, что написано в «Что решим по ответу», и что порог успеха вас устраивает',
                )
              : t('Ждём подтверждения инициатора: {0}', userName(form.initiator))}
        </Notice>
      )}
      {state === 'review' && !isInitiator && (
        <Notice tone="warning">
          {t('Решение применяет инициатор: {0}', userName(form.initiator))}
        </Notice>
      )}
      {missing.length > 0 && (
        <Notice>
          {t(
            'Чтобы перейти в «{0}», заполните: {1}',
            t(RND_STATE_LABELS[next as RndState]),
            missing.map((item) => t(RND_MISSING_LABELS[item])).join(', '),
          )}
        </Notice>
      )}
    </section>
  );
}
