import { tagKey } from './task-tags';
import { SPRINT_SIZES, kindFromTags, prioFromTags, sizeFromTags } from './sprint-shared';
import { isDraftTask, isWorkflowSystemTag, parseRndDescription } from './workflow-shared';

export const DISCOVERY_STAGES = [
  { id: 'initiative', tag: 'discovery:initiative', label: 'Инициатива' },
  { id: 'rnd', tag: 'discovery:rnd', label: 'R&D' },
  { id: 'requirements', tag: 'discovery:requirements', label: 'Requirements' },
  { id: 'uiux', tag: 'discovery:uiux', label: 'UI/UX' },
  { id: 'ready', tag: 'discovery:ready', label: 'Готово в разработку' },
] as const;

export type DiscoveryStatus = (typeof DISCOVERY_STAGES)[number]['id'];

export const DISCOVERY_CHECKS = [
  { id: 'acceptance', tag: 'dor:acceptance', label: 'Критерии приёмки сформированы' },
  { id: 'dependencies', tag: 'dor:dependencies', label: 'Зависимости проверены' },
  { id: 'blockers', tag: 'dor:blockers', label: 'Блокирующие вопросы закрыты' },
] as const;

export type DiscoveryCheck = (typeof DISCOVERY_CHECKS)[number]['id'];
export type DiscoveryChecks = Record<DiscoveryCheck, boolean>;

export type DiscoveryDoRMissing =
  | 'project'
  | 'kind'
  | 'prio'
  | 'requirements'
  | 'acceptance'
  | 'dependencies'
  | 'blockers'
  | 'size'
  | 'draft';

const STATUS_TAGS = new Set<string>(DISCOVERY_STAGES.map((stage) => stage.tag));

const nativeKey = (tag: string) => (tag.startsWith('#') ? '' : tagKey(tag));

export function isDiscoveryReservedTag(tag: string) {
  const key = nativeKey(tag);
  return key.startsWith('discovery:') || key.startsWith('dor:') || isWorkflowSystemTag(tag);
}

export function hasDiscoveryStatusTag(tags: string[]) {
  return tags.some((tag) => STATUS_TAGS.has(nativeKey(tag)));
}

export function hasDiscoveryStageTag(tags: string[], status: DiscoveryStatus) {
  return tags.some((tag) => nativeKey(tag) === `discovery:${status}`);
}

export function discoveryStatusFromTags(tags: string[]): DiscoveryStatus | null {
  const found = DISCOVERY_STAGES.filter((stage) =>
    tags.some((tag) => nativeKey(tag) === stage.tag),
  );
  return found.length === 1 ? found[0].id : null;
}

export function discoveryChecksFromTags(tags: string[]): DiscoveryChecks {
  const keys = new Set(tags.map(nativeKey));
  return {
    acceptance: keys.has('dor:acceptance'),
    dependencies: keys.has('dor:dependencies'),
    blockers: keys.has('dor:blockers'),
  };
}

export function withDiscoveryStatus(tags: string[], status: DiscoveryStatus | null): string[] {
  const next = tags.filter((tag) => !STATUS_TAGS.has(nativeKey(tag)));
  const stage = DISCOVERY_STAGES.find((item) => item.id === status);
  if (stage) next.push(stage.tag);
  return next;
}

export function withDiscoveryCheck(
  tags: string[],
  check: DiscoveryCheck,
  checked: boolean,
): string[] {
  const tag = DISCOVERY_CHECKS.find((item) => item.id === check)?.tag;
  if (!tag) return tags;
  const next = tags.filter((item) => nativeKey(item) !== tag);
  if (checked) next.push(tag);
  return next;
}

export function withoutDiscoveryStatusTags(tags: string[]): string[] {
  return tags.filter((tag) => !nativeKey(tag).startsWith('discovery:'));
}

export function withoutDiscoveryTags(tags: string[]): string[] {
  return tags.filter((tag) => !isDiscoveryReservedTag(tag));
}

export function discoveryDoR(task: {
  projectId?: unknown;
  description?: unknown;
  tags: string[];
}): { ready: boolean; missing: DiscoveryDoRMissing[] } {
  const projectId = String(task.projectId || '0');
  const size = sizeFromTags(task.tags);
  const checks = discoveryChecksFromTags(task.tags);
  const missing: DiscoveryDoRMissing[] = [];
  if (!projectId || projectId === '0') missing.push('project');
  if (!kindFromTags(task.tags)) missing.push('kind');
  if (!prioFromTags(task.tags)) missing.push('prio');
  if (!parseRndDescription(String(task.description || '')).base.trim())
    missing.push('requirements');
  if (!checks.acceptance) missing.push('acceptance');
  if (!checks.dependencies) missing.push('dependencies');
  if (!checks.blockers) missing.push('blockers');
  if (!size || size === 'XL' || !SPRINT_SIZES.includes(size)) missing.push('size');
  if (isDraftTask(task.tags)) missing.push('draft');
  return { ready: missing.length === 0, missing };
}
