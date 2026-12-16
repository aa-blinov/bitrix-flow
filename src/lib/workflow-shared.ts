import { tagKey } from './task-tags';

// Колонки доски по статье «Задача R&D: поля и как их заполнять». Колонка
// «Исследование» хранится как `active`: это значение тега из первой версии доски.
export const RND_STATES = [
  'queue',
  'design',
  'confirm',
  'active',
  'review',
  'done',
  'parked',
] as const;
export type RndState = (typeof RND_STATES)[number];
export const RND_SOURCES = ['product', 'market', 'tech'] as const;
export type RndSource = (typeof RND_SOURCES)[number];
export const RND_DECISIONS = ['requirements', 'initiative', 'delivery', 'closed'] as const;
export type RndDecision = (typeof RND_DECISIONS)[number];
export const RND_KINDS = ['check', 'explore'] as const;
export type RndKind = (typeof RND_KINDS)[number];
export const RND_QUESTION_TYPES = ['feasibility', 'quality', 'comparison'] as const;
export type RndQuestionType = (typeof RND_QUESTION_TYPES)[number];
export const RND_DELIVERABLES = ['report', 'table', 'prototype', 'solution'] as const;
export type RndDeliverable = (typeof RND_DELIVERABLES)[number];
export const RND_CONFIDENCE = ['high', 'medium', 'low'] as const;
export type RndConfidence = (typeof RND_CONFIDENCE)[number];
export const RND_CONFIRMED_TAG = 'rnd:confirmed';
export const DOD_CHECKS = ['tested', 'docs', 'accepted'] as const;
export type DodCheck = (typeof DOD_CHECKS)[number];
export type DodChecks = Record<DodCheck, boolean>;

export const FLOW_DELIVERY_TAG = 'flow:delivery';
export const FLOW_DRAFT_TAG = 'flow:draft';
export const FLOW_BLOCKED_TAG = 'flow:blocked';
export const FLOW_ORGANIZATIONAL_TAG = 'flow:organizational';

const nativeKey = (tag: string) => (tag.startsWith('#') ? '' : tagKey(tag));

export const isWorkflowSystemTag = (tag: string) => {
  const key = nativeKey(tag);
  return key.startsWith('rnd:') || key.startsWith('flow:') || key.startsWith('dod:');
};

export const hasRndTag = (tags: string[]) => tags.some((tag) => nativeKey(tag).startsWith('rnd:'));

export const withoutRndTags = (tags: string[]) =>
  tags.filter((tag) => !nativeKey(tag).startsWith('rnd:'));

function oneValue(tags: string[], prefix: string) {
  const values = new Set<string>();
  for (const tag of tags) {
    const key = nativeKey(tag);
    if (key.startsWith(prefix)) values.add(key.slice(prefix.length));
  }
  return values.size === 1 ? [...values][0] : null;
}

function withValue(tags: string[], prefix: string, value: string | null) {
  const next = tags.filter((tag) => !nativeKey(tag).startsWith(prefix));
  if (value) next.push(`${prefix}${value}`);
  return next;
}

export function rndStateFromTags(tags: string[]): RndState | null {
  const value = oneValue(tags, 'rnd:state:');
  return RND_STATES.includes(value as RndState) ? (value as RndState) : null;
}

export function withRndState(tags: string[], value: RndState | null) {
  return withValue(tags, 'rnd:state:', value);
}

export function rndSourceFromTags(tags: string[]): RndSource | null {
  const value = oneValue(tags, 'rnd:source:');
  return RND_SOURCES.includes(value as RndSource) ? (value as RndSource) : null;
}

export function withRndSource(tags: string[], value: RndSource | null) {
  return withValue(tags, 'rnd:source:', value);
}

export function rndLimitFromTags(tags: string[]): number | null {
  const value = oneValue(tags, 'rnd:limit:');
  if (!value || !/^\d{1,3}(?:\.\d{1,2})?$/.test(value)) return null;
  const hours = Number(value);
  return Number.isFinite(hours) && hours > 0 ? hours : null;
}

export function withRndLimit(tags: string[], hours: number | null) {
  if (!hours || !Number.isFinite(hours) || hours <= 0) return withValue(tags, 'rnd:limit:', null);
  return withValue(tags, 'rnd:limit:', String(Math.round(hours * 100) / 100));
}

export function rndPersonFromTags(tags: string[], role: 'initiator' | 'acceptor'): string | null {
  const value = oneValue(tags, `rnd:${role}:`);
  return value && /^\d{1,12}$/.test(value) ? value : null;
}

export function withRndPerson(
  tags: string[],
  role: 'initiator' | 'acceptor',
  userId: string | null,
) {
  return withValue(tags, `rnd:${role}:`, userId && /^\d{1,12}$/.test(userId) ? userId : null);
}

export const rndInitiatorIdFromTags = (tags: string[]) => rndPersonFromTags(tags, 'initiator');
export const rndAcceptorIdFromTags = (tags: string[]) => rndPersonFromTags(tags, 'acceptor');

export function rndDecisionFromTags(tags: string[]): RndDecision | null {
  const value = oneValue(tags, 'rnd:decision:');
  return RND_DECISIONS.includes(value as RndDecision) ? (value as RndDecision) : null;
}

export function withRndDecision(tags: string[], value: RndDecision | null) {
  return withValue(tags, 'rnd:decision:', value);
}

function enumFromTags<T extends string>(tags: string[], prefix: string, values: readonly T[]) {
  const value = oneValue(tags, prefix);
  return values.includes(value as T) ? (value as T) : null;
}

export const rndKindFromTags = (tags: string[]) => enumFromTags(tags, 'rnd:kind:', RND_KINDS);
export const withRndKind = (tags: string[], value: RndKind | null) =>
  withValue(tags, 'rnd:kind:', value);
export const rndQuestionTypeFromTags = (tags: string[]) =>
  enumFromTags(tags, 'rnd:qtype:', RND_QUESTION_TYPES);
export const withRndQuestionType = (tags: string[], value: RndQuestionType | null) =>
  withValue(tags, 'rnd:qtype:', value);
export const rndConfidenceFromTags = (tags: string[]) =>
  enumFromTags(tags, 'rnd:confidence:', RND_CONFIDENCE);
export const withRndConfidence = (tags: string[], value: RndConfidence | null) =>
  withValue(tags, 'rnd:confidence:', value);
export const rndRecommendationFromTags = (tags: string[]) =>
  enumFromTags(tags, 'rnd:recommendation:', RND_DECISIONS);
export const withRndRecommendation = (tags: string[], value: RndDecision | null) =>
  withValue(tags, 'rnd:recommendation:', value);

export function rndDeliverablesFromTags(tags: string[]): RndDeliverable[] {
  const keys = new Set(tags.map(nativeKey));
  return RND_DELIVERABLES.filter((value) => keys.has(`rnd:deliver:${value}`));
}

export function withRndDeliverables(tags: string[], values: RndDeliverable[]) {
  const next = tags.filter((tag) => !nativeKey(tag).startsWith('rnd:deliver:'));
  for (const value of RND_DELIVERABLES)
    if (values.includes(value)) next.push(`rnd:deliver:${value}`);
  return next;
}

export const isRndConfirmed = (tags: string[]) => hasFlowTag(tags, RND_CONFIRMED_TAG);

export function hasFlowTag(tags: string[], tag: string) {
  return tags.some((item) => nativeKey(item) === tag);
}

export function withFlowTag(tags: string[], tag: string, enabled: boolean) {
  const next = tags.filter((item) => nativeKey(item) !== tag);
  if (enabled) next.push(tag);
  return next;
}

export const isDeliveryTask = (tags: string[]) => hasFlowTag(tags, FLOW_DELIVERY_TAG);
export const isDraftTask = (tags: string[]) => hasFlowTag(tags, FLOW_DRAFT_TAG);
export const isBlockedTask = (tags: string[]) => hasFlowTag(tags, FLOW_BLOCKED_TAG);
export const isOrganizationalTask = (tags: string[]) => hasFlowTag(tags, FLOW_ORGANIZATIONAL_TAG);

export function dodChecksFromTags(tags: string[]): DodChecks {
  const keys = new Set(tags.map(nativeKey));
  return {
    tested: keys.has('dod:tested'),
    docs: keys.has('dod:docs'),
    accepted: keys.has('dod:accepted'),
  };
}

export function withDodCheck(tags: string[], check: DodCheck, checked: boolean) {
  return withFlowTag(tags, `dod:${check}`, checked);
}

// Текстовые поля задачи R&D по этапам статьи. Ключ поля, маркер секции в описании
// и подпись, которую видят коллеги в самом Битриксе (поэтому подписи не переводятся).
const RND_TEXT_FIELDS = {
  why: { marker: 'RND_WHY', label: 'Зачем' },
  decide: { marker: 'RND_DECIDE', label: 'Что решим по ответу' },
  constraints: { marker: 'RND_CONSTRAINTS', label: 'Ограничения' },
  context: { marker: 'RND_CONTEXT', label: 'Контекст' },
  question: { marker: 'RND_QUESTION', label: 'Вопрос исследования' },
  known: { marker: 'RND_KNOWN', label: 'Что уже известно' },
  hypotheses: { marker: 'RND_HYPOTHESES', label: 'Гипотезы' },
  measure: { marker: 'RND_MEASURE', label: 'Как меряем' },
  successThreshold: { marker: 'RND_SUCCESS', label: 'Порог успеха' },
  stopThreshold: { marker: 'RND_STOP', label: 'Порог остановки' },
  checkpoint: { marker: 'RND_CHECKPOINT', label: 'Контрольная точка' },
  outOfScope: { marker: 'RND_OUT_OF_SCOPE', label: 'Не входит' },
  answer: { marker: 'RND_ANSWER', label: 'Ответ' },
  confidenceNote: { marker: 'RND_CONFIDENCE_NOTE', label: 'Уверенность: почему' },
  hypothesesResult: { marker: 'RND_HYPOTHESES_RESULT', label: 'Гипотезы: итог' },
  estimate: { marker: 'RND_ESTIMATE', label: 'Оценка реализации' },
  materials: { marker: 'RND_MATERIALS', label: 'Материалы' },
  risks: { marker: 'RND_RISKS', label: 'Ограничения и риски' },
  reproduce: { marker: 'RND_REPRODUCE', label: 'Как воспроизвести/поднять' },
  decisionNote: { marker: 'RND_DECISION_NOTE', label: 'Комментарий к решению' },
} as const;

export type RndTextField = keyof typeof RND_TEXT_FIELDS;
export const RND_TEXT_FIELD_KEYS = Object.keys(RND_TEXT_FIELDS) as RndTextField[];
export type RndDescription = { base: string } & Record<RndTextField, string>;

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function parseRndDescription(description: string | undefined): RndDescription {
  const result = { base: '' } as RndDescription;
  let base = String(description || '');
  for (const key of RND_TEXT_FIELD_KEYS) {
    const { marker, label } = RND_TEXT_FIELDS[key];
    result[key] = '';
    // Подпись перед секцией пишет serializeRndDescription: её тоже убираем, иначе
    // она осела бы в базовом тексте и удваивалась при каждом сохранении.
    const pattern = new RegExp(
      `(?:\\[B\\]${escapeRegExp(label)}\\[\\/B\\]\\s*)?\\[${marker}\\]([\\s\\S]*?)\\[\\/${marker}\\]`,
      'gi',
    );
    base = base.replace(pattern, (_match, value: string) => {
      if (!result[key]) result[key] = String(value || '').trim();
      return '';
    });
  }
  result.base = base.trim();
  return result;
}

export function serializeRndDescription(
  base: string,
  fields: Partial<Omit<RndDescription, 'base'>>,
): string {
  let next = String(base || '').trim();
  for (const key of RND_TEXT_FIELD_KEYS) {
    const { marker, label } = RND_TEXT_FIELDS[key];
    const value = String(fields[key] || '').trim();
    // Подпись жирным нужна тому, кто откроет задачу в самом Битриксе: по маркеру
    // секции не понять, какое это поле.
    if (value) next += `${next ? '\n\n' : ''}[B]${label}[/B]\n[${marker}]${value}[/${marker}]`;
  }
  return next;
}

export const hasRndSections = (description: string) =>
  new RegExp(
    `\\[(${Object.values(RND_TEXT_FIELDS)
      .map((field) => field.marker)
      .join('|')})\\]`,
    'i',
  ).test(description);

export const RND_STATE_ORDER: Record<RndState, number> = {
  queue: 0,
  design: 1,
  confirm: 2,
  active: 3,
  review: 4,
  done: 5,
  parked: -1,
};

/** Технологические задачи подтверждает сам R&D, поэтому колонку «Подтверждение» они пропускают. */
export const rndSkipsConfirm = (tags: string[]) => rndSourceFromTags(tags) === 'tech';

/** «Делать»: после такой рекомендации нужна предварительная оценка реализации. */
export const rndRecommendsBuild = (value: RndDecision | null) =>
  value === 'requirements' || value === 'delivery';

export type RndMissing =
  | 'source'
  | 'why'
  | 'decide'
  | 'constraints'
  | 'kind'
  | 'question'
  | 'questionType'
  | 'known'
  | 'hypotheses'
  | 'measure'
  | 'successThreshold'
  | 'stopThreshold'
  | 'limit'
  | 'checkpoint'
  | 'deliverables'
  | 'confirmed'
  | 'answer'
  | 'confidence'
  | 'hypothesesResult'
  | 'recommendation'
  | 'estimate'
  | 'materials'
  | 'risks'
  | 'reproduce'
  | 'decision';

export const RND_MISSING_LABELS: Record<RndMissing, string> = {
  source: 'Источник исследования',
  why: 'Зачем',
  decide: 'Что решим по ответу',
  constraints: 'Ограничения',
  kind: 'Вид задачи',
  question: 'Вопрос исследования',
  questionType: 'Тип вопроса',
  known: 'Что уже известно',
  hypotheses: 'Гипотезы',
  measure: 'Как меряем',
  successThreshold: 'Порог успеха',
  stopThreshold: 'Порог остановки',
  limit: 'Лимит, часов',
  checkpoint: 'Контрольная точка',
  deliverables: 'Что сдаём',
  confirmed: 'Подтверждение инициатора',
  answer: 'Ответ',
  confidence: 'Уверенность',
  hypothesesResult: 'Итог по гипотезам',
  recommendation: 'Рекомендация',
  estimate: 'Оценка реализации',
  materials: 'Материалы',
  risks: 'Ограничения и риски',
  reproduce: 'Как воспроизвести/поднять',
  decision: 'Решение по R&D',
};

/**
 * Что должно быть заполнено, чтобы задача стояла в колонке `target`. Правила
 * накопительные: в «Исследование» нужны и постановка, и дизайн, и подтверждение.
 * Один список для сервера и для карточек доски, чтобы они не расходились.
 */
export function rndMissingFor(
  target: RndState,
  tags: string[],
  description: RndDescription,
): RndMissing[] {
  const order = RND_STATE_ORDER[target];
  const missing: RndMissing[] = [];
  const empty = (field: RndTextField) => !description[field].trim();
  const kind = rndKindFromTags(tags);
  const check = kind === 'check';
  if (order >= RND_STATE_ORDER.design) {
    if (!rndSourceFromTags(tags)) missing.push('source');
    for (const field of ['why', 'decide', 'constraints'] as const)
      if (empty(field)) missing.push(field);
  }
  if (order >= RND_STATE_ORDER.confirm) {
    if (!kind) missing.push('kind');
    if (empty('question')) missing.push('question');
    const questionType = rndQuestionTypeFromTags(tags);
    if (check && !questionType) missing.push('questionType');
    if (empty('known')) missing.push('known');
    if (check && empty('hypotheses')) missing.push('hypotheses');
    if (check && (questionType === 'quality' || questionType === 'comparison') && empty('measure'))
      missing.push('measure');
    if (check && empty('successThreshold')) missing.push('successThreshold');
    if (check && empty('stopThreshold')) missing.push('stopThreshold');
    if (!rndLimitFromTags(tags)) missing.push('limit');
    if (check && empty('checkpoint')) missing.push('checkpoint');
    if (!rndDeliverablesFromTags(tags).length) missing.push('deliverables');
  }
  if (order >= RND_STATE_ORDER.active && !rndSkipsConfirm(tags) && !isRndConfirmed(tags))
    missing.push('confirmed');
  if (order >= RND_STATE_ORDER.review) {
    if (empty('answer')) missing.push('answer');
    if (!rndConfidenceFromTags(tags)) missing.push('confidence');
    if (check && empty('hypothesesResult')) missing.push('hypothesesResult');
    const recommendation = rndRecommendationFromTags(tags);
    if (!recommendation) missing.push('recommendation');
    if (rndRecommendsBuild(recommendation) && empty('estimate')) missing.push('estimate');
    if (empty('materials')) missing.push('materials');
    if (empty('risks')) missing.push('risks');
    const deliverables = rndDeliverablesFromTags(tags);
    if (
      (deliverables.includes('prototype') || deliverables.includes('solution')) &&
      empty('reproduce')
    )
      missing.push('reproduce');
  }
  if (order >= RND_STATE_ORDER.done && !rndDecisionFromTags(tags)) missing.push('decision');
  return missing;
}

/** Следующая колонка по процессу: по ней карточка доски показывает, чего не хватает. */
export function rndNextState(state: RndState, tags: string[]): RndState | null {
  if (state === 'queue') return 'design';
  if (state === 'design') return rndSkipsConfirm(tags) ? 'active' : 'confirm';
  if (state === 'confirm') return 'active';
  if (state === 'active') return 'review';
  if (state === 'review') return 'done';
  return null;
}

// Подписи и подсказки задачи R&D для доски, карточки и формы постановки. Строки
// русские, перевод даёт t() при показе. Подсказки взяты из статьи «Задача R&D: поля
// и как их заполнять», чтобы инициатор заполнял постановку без чтения статьи. Лежат
// здесь, а не отдельным модулем: маленький модуль Turbopack копирует в чанк окна
// задачи каждой страницы, и бандл вырастал на 30 КиБ gzip.
export const RND_STATE_LABELS: Record<RndState, string> = {
  queue: 'Очередь',
  design: 'Дизайн',
  confirm: 'Подтверждение',
  active: 'Исследование',
  review: 'Приёмка',
  done: 'Завершено',
  parked: 'Отложено',
};

export const RND_SOURCE_LABELS: Record<RndSource, string> = {
  product: 'Продукт',
  market: 'Рынок и клиенты',
  tech: 'Технологии',
};

export const RND_DECISION_LABELS: Record<RndDecision, string> = {
  requirements: 'В Requirements',
  initiative: 'Вернуть в Инициативу',
  delivery: 'Передать в Delivery',
  closed: 'Закрыть исследование',
};

export const RND_KIND_LABELS: Record<RndKind, string> = {
  check: 'Проверка',
  explore: 'Разведка',
};

export const RND_QUESTION_TYPE_LABELS: Record<RndQuestionType, string> = {
  feasibility: 'Можно ли (реализуемость)',
  quality: 'Насколько хорошо (качество)',
  comparison: 'Что лучше (сравнение)',
};

export const RND_DELIVERABLE_LABELS: Record<RndDeliverable, string> = {
  report: 'Отчёт',
  table: 'Таблица замеров',
  prototype: 'Прототип',
  solution: 'Готовое решение',
};

export const RND_CONFIDENCE_LABELS: Record<RndConfidence, string> = {
  high: 'Высокая',
  medium: 'Средняя',
  low: 'Низкая',
};

export const RND_FIELD_LABELS: Record<RndTextField, string> = {
  why: 'Зачем',
  decide: 'Что решим по ответу',
  constraints: 'Ограничения',
  context: 'Контекст',
  question: 'Вопрос исследования',
  known: 'Что уже известно',
  hypotheses: 'Гипотезы',
  measure: 'Как меряем',
  successThreshold: 'Порог успеха',
  stopThreshold: 'Порог остановки',
  checkpoint: 'Контрольная точка',
  outOfScope: 'Не входит',
  answer: 'Ответ',
  confidenceNote: 'Почему такая уверенность',
  hypothesesResult: 'Итог по гипотезам',
  estimate: 'Оценка реализации',
  materials: 'Материалы',
  risks: 'Ограничения и риски',
  reproduce: 'Как воспроизвести/поднять',
  decisionNote: 'Комментарий к решению',
};

export const RND_FIELD_HINTS: Record<RndTextField, string> = {
  why: 'Откуда взялось: какая проблема, чей запрос, что есть у конкурентов',
  decide:
    'Что будем делать при разных исходах: получится — ставим в план на квартал, нет — не обещаем клиенту',
  constraints:
    'Где и на чём должно работать: закрытый контур, только модели банка, можно ли брать реальные данные. Если особых нет, так и напишите',
  context: 'Ссылки на прошлые задачи, статьи, материалы',
  question:
    'Один вопрос, на который бывает ответ: да или нет, число, A лучше B. У разведки: что изучаем и для чего',
  known: 'Коротко, что нашли на этом этапе, со ссылками',
  hypotheses: 'Каждая в виде «если сделать A, метрика M на наборе D будет не ниже T»',
  measure: 'Набор данных, метрика, с чем сравниваем (контроль), сколько прогонов',
  successThreshold: 'При каком значении ответ «да»',
  stopThreshold: 'При каком значении ответ «нет» и задача закрывается',
  checkpoint:
    'Самое рискованное допущение: то, что скорее всего убьёт идею. Проверяют первым, не позже половины лимита',
  outOfScope: 'Что сознательно не исследуем',
  answer:
    'Одна фраза: да, нет, число или «A лучше B». У разведки вместо ответа список гипотез для следующих задач',
  confidenceNote: 'Число прогонов, разброс, ограничения набора',
  hypothesesResult: 'По каждой: подтверждена, опровергнута, не ясно, с цифрами',
  estimate: 'Предварительная оценка реализации, если рекомендация «делать»',
  materials: 'Ссылки на отчёт, код, данные, прототип',
  risks: 'Где решение не сработает, что не проверяли, что может сломаться при переносе в продукт',
  reproduce:
    'Окружение, команды, данные и модели, чтобы разработчик повторил результат без R&D. Нужно, если есть код или прототип',
  decisionNote: 'Почему выбрано это решение',
};
