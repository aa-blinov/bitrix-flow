import { tagKey } from './task-tags';

export const RELEASE_SERVICE_TAG = 'bitrixflow:release';
export const RELEASE_GROUP_KEYWORD = 'bitrixflow:releases';
export const RELEASE_GROUP_NAME = 'BitrixFlow: Релизы';

export type ReleaseStatus = 'planned' | 'active' | 'completed';

export type ReleaseTask = {
  id: string;
  title: string;
  done: boolean;
  sizeHours: number;
  responsibleId: string;
  responsibleName: string;
  projectId: string;
  client: string;
};

export type ReleaseStats = {
  tasks: number;
  done: number;
  open: number;
  plannedHours: number;
  doneHours: number;
  unsized: number;
  readiness: number;
  clients: string[];
};

export type Release = {
  id: string;
  name: string;
  goal: string;
  status: ReleaseStatus;
  dateStart: string | null;
  dateEnd: string | null;
  ownerId: string;
  ownerName: string;
  stats: ReleaseStats;
  canManage?: boolean;
};

export type ReleaseBoard = {
  releases: Release[];
  canManage: boolean;
};

const nativeKey = (tag: string) => (tag.startsWith('#') ? '' : tagKey(tag));

export function isReleaseSystemTag(tag: string) {
  const key = nativeKey(tag);
  return (
    key === RELEASE_SERVICE_TAG ||
    key.startsWith('release:') ||
    key.startsWith('bitrixflow:release-request:')
  );
}

export function isReleaseService(tags: string[]) {
  return tags.some((tag) => nativeKey(tag) === RELEASE_SERVICE_TAG);
}

export function isReleaseServiceGroup(group: Record<string, unknown> | null | undefined) {
  const name = String(group?.NAME ?? group?.name ?? '')
    .trim()
    .toLowerCase();
  if (name === RELEASE_GROUP_NAME.toLowerCase()) return true;
  const keywords = String(group?.KEYWORDS ?? group?.keywords ?? '');
  return keywords
    .split(',')
    .map((keyword) => tagKey(keyword.trim()))
    .includes(RELEASE_GROUP_KEYWORD);
}

export function releaseIdFromTags(tags: string[]): string | null {
  const values = new Set<string>();
  for (const tag of tags) {
    const key = nativeKey(tag);
    if (!key.startsWith('release:')) continue;
    const id = key.slice(8);
    if (/^[1-9]\d{0,11}$/.test(id)) values.add(id);
  }
  return values.size === 1 ? [...values][0] : null;
}

export function withReleaseTag(tags: string[], releaseId: string | null): string[] {
  const next = tags.filter((tag) => !nativeKey(tag).startsWith('release:'));
  if (releaseId) next.push(`release:${releaseId}`);
  return next;
}

export function releaseStatus(status: string): ReleaseStatus {
  if (status === '5') return 'completed';
  if (status === '3') return 'active';
  return 'planned';
}

const round = (value: number) => Math.round(value * 100) / 100;

export function releaseStats(tasks: ReleaseTask[]): ReleaseStats {
  const done = tasks.filter((task) => task.done).length;
  const plannedHours = round(tasks.reduce((sum, task) => sum + task.sizeHours, 0));
  const doneHours = round(
    tasks.filter((task) => task.done).reduce((sum, task) => sum + task.sizeHours, 0),
  );
  return {
    tasks: tasks.length,
    done,
    open: tasks.length - done,
    plannedHours,
    doneHours,
    unsized: tasks.filter((task) => task.sizeHours <= 0).length,
    readiness: tasks.length ? Math.round((done / tasks.length) * 100) : 0,
    clients: [...new Set(tasks.map((task) => task.client).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b, 'ru'),
    ),
  };
}
