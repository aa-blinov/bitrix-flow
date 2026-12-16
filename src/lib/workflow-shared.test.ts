import { describe, expect, it } from 'vitest';
import {
  dodChecksFromTags,
  isDraftTask,
  isWorkflowSystemTag,
  parseRndDescription,
  rndDecisionFromTags,
  rndLimitFromTags,
  rndPersonFromTags,
  rndSourceFromTags,
  rndStateFromTags,
  serializeRndDescription,
  withDodCheck,
  withFlowTag,
  withRndDecision,
  withRndLimit,
  withRndPerson,
  withRndSource,
  withRndState,
  rndMissingFor,
  rndNextState,
  withRndDeliverables,
  rndDeliverablesFromTags,
  rndKindFromTags,
  withRndKind,
} from './workflow-shared';

describe('workflow tags', () => {
  it('keeps R&D scalars single-valued and preserves unrelated tags', () => {
    const tags = [
      'project',
      'rnd:state:queue',
      'rnd:state:active',
      'rnd:source:product',
      'rnd:limit:16',
      'rnd:initiator:9',
      'rnd:acceptor:10',
      'rnd:decision:requirements',
    ];
    expect(rndStateFromTags(tags)).toBeNull();
    expect(rndSourceFromTags(tags)).toBe('product');
    expect(rndLimitFromTags(tags)).toBe(16);
    expect(rndPersonFromTags(tags, 'initiator')).toBe('9');
    expect(rndPersonFromTags(tags, 'acceptor')).toBe('10');
    expect(rndDecisionFromTags(tags)).toBe('requirements');
    expect(withRndState(tags, 'review')).toEqual(
      expect.arrayContaining(['project', 'rnd:state:review', 'rnd:source:product']),
    );
    expect(withRndState(tags, 'review').filter((tag) => tag.startsWith('rnd:state:'))).toEqual([
      'rnd:state:review',
    ]);
  });

  it('validates limits, people and workflow tags', () => {
    expect(rndLimitFromTags(['rnd:limit:0'])).toBeNull();
    expect(rndLimitFromTags(['rnd:limit:12.5'])).toBe(12.5);
    expect(withRndLimit(['project'], 0)).toEqual(['project']);
    expect(withRndPerson(['project'], 'acceptor', 'abc')).toEqual(['project']);
    expect(isWorkflowSystemTag('rnd:state:active')).toBe(true);
    expect(isWorkflowSystemTag('flow:draft')).toBe(true);
    expect(isWorkflowSystemTag('dod:tested')).toBe(true);
    expect(isWorkflowSystemTag('#rnd:state:active')).toBe(false);
    expect(isWorkflowSystemTag('project')).toBe(false);
  });

  it('stores draft, delivery and DoD flags without losing tags', () => {
    const tags = withFlowTag(withDodCheck(['project'], 'tested', true), 'flow:draft', true);
    expect(isDraftTask(tags)).toBe(true);
    expect(dodChecksFromTags(tags)).toEqual({ tested: true, docs: false, accepted: false });
    expect(withFlowTag(tags, 'flow:draft', false)).toEqual(['project', 'dod:tested']);
  });

  it('replaces source and decision values', () => {
    expect(withRndSource(['rnd:source:product', 'project'], 'tech')).toEqual([
      'project',
      'rnd:source:tech',
    ]);
    expect(withRndDecision(['rnd:decision:requirements'], 'closed')).toEqual([
      'rnd:decision:closed',
    ]);
  });
});

describe('R&D description sections', () => {
  it('parses sections and keeps the regular description', () => {
    const description = [
      'Обычное описание',
      '',
      '[B]Зачем[/B]',
      '[RND_WHY]Клиенты просят браузер[/RND_WHY]',
      '[RND_DECIDE]Работает — делаем[/RND_DECIDE]',
      '[RND_ANSWER]Да[/RND_ANSWER]',
      '[RND_DECISION_NOTE]Нужен прототип[/RND_DECISION_NOTE]',
    ].join('\n');
    const parsed = parseRndDescription(description);
    expect(parsed.base).toBe('Обычное описание');
    expect(parsed.why).toBe('Клиенты просят браузер');
    expect(parsed.decide).toBe('Работает — делаем');
    expect(parsed.answer).toBe('Да');
    expect(parsed.decisionNote).toBe('Нужен прототип');
    expect(parsed.question).toBe('');
  });

  it('serializes readable labels without duplicating them on the next save', () => {
    const first = serializeRndDescription('Описание', { why: 'Зачем-текст', question: 'Вопрос?' });
    expect(first).toContain('[B]Зачем[/B]\n[RND_WHY]Зачем-текст[/RND_WHY]');
    const parsed = parseRndDescription(first);
    const second = serializeRndDescription(parsed.base, { ...parsed, why: 'Новое' });
    expect(second.match(/\[B\]Зачем\[\/B\]/g)).toHaveLength(1);
    expect(second.match(/\[RND_WHY\]/g)).toHaveLength(1);
    expect(parseRndDescription(second).base).toBe('Описание');
    expect(parseRndDescription(second).why).toBe('Новое');
    expect(parseRndDescription(second).question).toBe('Вопрос?');
  });

  it('keeps hypotheses and their result in separate sections', () => {
    const text = serializeRndDescription('', { hypotheses: 'H1', hypothesesResult: 'H1 да' });
    const parsed = parseRndDescription(text);
    expect(parsed.hypotheses).toBe('H1');
    expect(parsed.hypothesesResult).toBe('H1 да');
  });
});

describe('R&D transitions', () => {
  const brief = serializeRndDescription('', {
    why: 'Нет API у систем клиента',
    decide: 'Работает в контуре — делаем',
    constraints: 'Закрытый контур',
  });
  const design = serializeRndDescription('', {
    ...parseRndDescription(brief),
    question: 'Проходит ли агент сценарий?',
    known: 'Есть два фреймворка',
    hypotheses: 'Агент проходит 8 из 10',
    measure: '5 сценариев, 10 прогонов',
    successThreshold: '80%',
    stopThreshold: 'меньше 50%',
    checkpoint: 'Браузер без интернета',
  });
  const designTags = [
    'rnd:source:product',
    'rnd:kind:check',
    'rnd:qtype:quality',
    'rnd:limit:40',
    'rnd:deliver:report',
  ];

  it('requires the brief to leave the queue', () => {
    expect(rndMissingFor('queue', [], parseRndDescription(''))).toEqual([]);
    expect(rndMissingFor('design', [], parseRndDescription(''))).toEqual([
      'source',
      'why',
      'decide',
      'constraints',
    ]);
    expect(rndMissingFor('design', ['rnd:source:tech'], parseRndDescription(brief))).toEqual([]);
  });

  it('asks a check for thresholds and an exploration only for the short design', () => {
    const description = parseRndDescription(brief);
    expect(rndMissingFor('confirm', ['rnd:source:product', 'rnd:kind:check'], description)).toEqual(
      [
        'question',
        'questionType',
        'known',
        'hypotheses',
        'successThreshold',
        'stopThreshold',
        'limit',
        'checkpoint',
        'deliverables',
      ],
    );
    expect(
      rndMissingFor('confirm', ['rnd:source:product', 'rnd:kind:explore'], description),
    ).toEqual(['question', 'known', 'limit', 'deliverables']);
    expect(rndMissingFor('confirm', designTags, parseRndDescription(design))).toEqual([]);
  });

  it('needs the initiator confirmation except for technology tasks', () => {
    const description = parseRndDescription(design);
    expect(rndMissingFor('active', designTags, description)).toEqual(['confirmed']);
    expect(rndMissingFor('active', [...designTags, 'rnd:confirmed'], description)).toEqual([]);
    const tech = designTags.map((tag) => (tag === 'rnd:source:product' ? 'rnd:source:tech' : tag));
    expect(rndMissingFor('active', tech, description)).toEqual([]);
    expect(rndNextState('design', tech)).toBe('active');
    expect(rndNextState('design', designTags)).toBe('confirm');
  });

  it('requires the result for acceptance and an estimate only for a build recommendation', () => {
    const tags = [...designTags, 'rnd:confirmed', 'rnd:deliver:prototype'];
    expect(rndMissingFor('review', tags, parseRndDescription(design))).toEqual([
      'answer',
      'confidence',
      'hypothesesResult',
      'recommendation',
      'materials',
      'risks',
      'reproduce',
    ]);
    const result = parseRndDescription(
      serializeRndDescription('', {
        ...parseRndDescription(design),
        answer: 'Да',
        hypothesesResult: 'Подтверждена: 9 из 10',
        materials: 'https://example.com/report',
        risks: 'Не проверяли на Windows',
        reproduce: 'docker compose up',
      }),
    );
    expect(
      rndMissingFor(
        'review',
        [...tags, 'rnd:confidence:high', 'rnd:recommendation:delivery'],
        result,
      ),
    ).toEqual(['estimate']);
    expect(
      rndMissingFor(
        'review',
        [...tags, 'rnd:confidence:high', 'rnd:recommendation:closed'],
        result,
      ),
    ).toEqual([]);
    expect(
      rndMissingFor('done', [...tags, 'rnd:confidence:high', 'rnd:recommendation:closed'], result),
    ).toEqual(['decision']);
  });

  it('stores deliverables as a set of tags', () => {
    const tags = withRndDeliverables(['rnd:deliver:report', 'project'], ['prototype', 'report']);
    expect(tags).toEqual(['project', 'rnd:deliver:report', 'rnd:deliver:prototype']);
    expect(rndDeliverablesFromTags(tags)).toEqual(['report', 'prototype']);
    expect(rndKindFromTags(withRndKind([], 'explore'))).toBe('explore');
  });
});
