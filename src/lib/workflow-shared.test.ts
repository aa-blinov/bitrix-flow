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
      '[RND_GOAL]Проверить модель[/RND_GOAL]',
      '[RND_QUESTIONS]Работает ли на русском?[/RND_QUESTIONS]',
      '[RND_REPORT]Отчёт[/RND_REPORT]',
      '[RND_DECISION_NOTE]Нужен прототип[/RND_DECISION_NOTE]',
    ].join('\n');
    expect(parseRndDescription(description)).toEqual({
      base: 'Обычное описание',
      goal: 'Проверить модель',
      questions: 'Работает ли на русском?',
      report: 'Отчёт',
      decisionNote: 'Нужен прототип',
    });
  });

  it('serializes without duplicating old sections', () => {
    const first = serializeRndDescription('Описание', { goal: 'Цель', questions: 'Вопрос' });
    const parsed = parseRndDescription(first);
    const second = serializeRndDescription(parsed.base, { ...parsed, goal: 'Новая цель' });
    expect(second.match(/\[RND_GOAL\]/g)).toHaveLength(1);
    expect(parseRndDescription(second).goal).toBe('Новая цель');
    expect(parseRndDescription(second).questions).toBe('Вопрос');
  });
});
