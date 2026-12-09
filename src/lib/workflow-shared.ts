import { tagKey } from './task-tags';

export const RND_STATES = ['queue', 'active', 'review', 'done', 'parked'] as const;
export type RndState = (typeof RND_STATES)[number];
export const RND_SOURCES = ['product', 'market', 'tech'] as const;
export type RndSource = (typeof RND_SOURCES)[number];
export const RND_DECISIONS = ['requirements', 'initiative', 'delivery', 'closed'] as const;
export type RndDecision = (typeof RND_DECISIONS)[number];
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

export type RndDescription = {
  base: string;
  goal: string;
  questions: string;
  report: string;
  decisionNote: string;
};

const RND_SECTIONS = {
  RND_GOAL: 'goal',
  RND_QUESTIONS: 'questions',
  RND_REPORT: 'report',
  RND_DECISION_NOTE: 'decisionNote',
} as const;

export function parseRndDescription(description: string | undefined): RndDescription {
  const result: RndDescription = {
    base: '',
    goal: '',
    questions: '',
    report: '',
    decisionNote: '',
  };
  let base = String(description || '');
  for (const [marker, field] of Object.entries(RND_SECTIONS)) {
    const pattern = new RegExp(`\\[${marker}\\]([\\s\\S]*?)\\[\\/${marker}\\]`, 'gi');
    base = base.replace(pattern, (_match, value: string) => {
      if (!result[field]) result[field] = String(value || '').trim();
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
  for (const [marker, field] of Object.entries(RND_SECTIONS)) {
    const value = String(fields[field] || '').trim();
    if (value) next += `${next ? '\n\n' : ''}[${marker}]${value}[/${marker}]`;
  }
  return next;
}
