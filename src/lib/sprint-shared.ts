import { tagKey } from './task-tags';

export const SPRINT_SERVICE_TAG = 'bitrixflow:sprint';
export const SPRINT_GROUP_KEYWORD = 'bitrixflow:sprints';
export const SPRINT_CAPACITY_HOURS = 30;
// Плановые размеры: их часы идут в ёмкость. XL тоже можно поставить, но только пока задача
// в бэклоге: это пометка «слишком большая, разбейте», часов у неё нет, в спринт её не пускают.
export const SPRINT_SIZES = ['XS', 'S', 'M', 'L'] as const;
export const TASK_SIZES = [...SPRINT_SIZES, 'XL'] as const;
export type SprintSize = (typeof SPRINT_SIZES)[number];
export type TaskSize = (typeof TASK_SIZES)[number];
export const SIZE_HOURS: Record<SprintSize, number> = { XS: 3, S: 6, M: 18, L: 30 };
export const hoursOfSize = (size: TaskSize | null | undefined) =>
  size && size !== 'XL' ? SIZE_HOURS[size] : 0;

// Приоритет P1..P3 и тип задачи живут тегами `prio:P1` и `type:bug`, как размер: своих полей в
// Битриксе для них нет, а теги видны и в самом портале. Значения закрытые, чтобы фильтры и
// отчёты не разъезжались из-за опечаток в свободных тегах.
export const TASK_PRIOS = ['P1', 'P2', 'P3'] as const;
export const TASK_KINDS = ['feature', 'bug', 'debt'] as const;
export type TaskPrio = (typeof TASK_PRIOS)[number];
export type TaskKind = (typeof TASK_KINDS)[number];
export const KIND_LABELS: Record<TaskKind, string> = {
  feature: 'Фича',
  bug: 'Баг',
  debt: 'Техдолг',
};

export type SprintTask = {
  id: string;
  title: string;
  description: string;
  status: string;
  done: boolean;
  responsibleId: string;
  responsibleName: string;
  deadline: string | null;
  estimateHours: number;
  size: TaskSize | null;
  sizeHours: number;
  prio: TaskPrio | null;
  kind: TaskKind | null;
  sprintId: string | null;
  stageId: string;
  priority: string;
  projectId: string;
  projectName: string;
};

export type SprintPerson = {
  id: string;
  name: string;
  tasks: number;
  hours: number;
  doneHours: number;
  overloaded: boolean;
};

export type SprintStats = {
  tasks: number;
  done: number;
  plannedHours: number;
  doneHours: number;
  unsized: number;
  people: SprintPerson[];
};

export type Sprint = {
  id: string;
  name: string;
  goal: string;
  status: 'planned' | 'active' | 'completed';
  dateStart: string | null;
  dateEnd: string | null;
  ownerId: string;
  ownerName: string;
  tasks: SprintTask[];
  stats: SprintStats;
};

export type SprintBoard = {
  scope: 'global' | 'project';
  projectId: string;
  sprints: Sprint[];
  backlog: SprintTask[];
  backlogStats: SprintStats;
};

const round = (value: number) => Math.round(value * 100) / 100;

export function isSprintSystemTag(tag: string) {
  const key = tagKey(tag);
  return (
    key === SPRINT_SERVICE_TAG ||
    key.startsWith('size:') ||
    key.startsWith('sprint:') ||
    key.startsWith('prio:') ||
    key.startsWith('type:')
  );
}

export function isSprintService(tags: string[]) {
  return tags.some((tag) => !tag.startsWith('#') && tagKey(tag) === SPRINT_SERVICE_TAG);
}

export function isSprintServiceGroup(group: Record<string, unknown> | null | undefined) {
  const name = String(group?.NAME ?? group?.name ?? '')
    .trim()
    .toLowerCase();
  if (name === 'bitrixflow: спринты') return true;
  const keywords = String(group?.KEYWORDS ?? group?.keywords ?? '');
  return keywords
    .split(',')
    .map((keyword) => tagKey(keyword.trim()))
    .includes(SPRINT_GROUP_KEYWORD);
}

export function isSprintSize(value: unknown): value is SprintSize {
  return SPRINT_SIZES.includes(value as SprintSize);
}

export function isTaskSize(value: unknown): value is TaskSize {
  return TASK_SIZES.includes(value as TaskSize);
}

export function sizeFromTags(tags: string[]): TaskSize | null {
  const values = new Set<TaskSize>();
  for (const tag of tags) {
    if (tag.startsWith('#')) continue;
    const key = tagKey(tag);
    if (!key.startsWith('size:')) continue;
    const size = key.slice(5).toUpperCase();
    if (isTaskSize(size)) values.add(size);
  }
  return values.size === 1 ? [...values][0] : null;
}

function metaFromTags<T extends string>(
  tags: string[],
  prefix: string,
  allowed: readonly T[],
  normalize: (value: string) => string,
): T | null {
  const values = new Set<T>();
  for (const tag of tags) {
    if (tag.startsWith('#')) continue;
    const key = tagKey(tag);
    if (!key.startsWith(prefix)) continue;
    const value = normalize(key.slice(prefix.length));
    if (allowed.includes(value as T)) values.add(value as T);
  }
  return values.size === 1 ? [...values][0] : null;
}

export const prioFromTags = (tags: string[]) =>
  metaFromTags(tags, 'prio:', TASK_PRIOS, (value) => value.toUpperCase());
export const kindFromTags = (tags: string[]) =>
  metaFromTags(tags, 'type:', TASK_KINDS, (value) => value.toLowerCase());
export const isTaskPrio = (value: unknown): value is TaskPrio =>
  TASK_PRIOS.includes(value as TaskPrio);
export const isTaskKind = (value: unknown): value is TaskKind =>
  TASK_KINDS.includes(value as TaskKind);

export function withMetaTag(tags: string[], prefix: 'prio' | 'type', value: string | null) {
  const next = tags.filter((tag) => !tagKey(tag).startsWith(`${prefix}:`));
  if (value) next.push(`${prefix}:${value}`);
  return next;
}

export function sprintIdFromTags(tags: string[]): string | null {
  const values = new Set<string>();
  for (const tag of tags) {
    if (tag.startsWith('#')) continue;
    const key = tagKey(tag);
    if (!key.startsWith('sprint:')) continue;
    const id = key.slice(7);
    if (/^\d{1,12}$/.test(id)) values.add(id);
  }
  return values.size === 1 ? [...values][0] : null;
}

export function withSizeTag(tags: string[], size: TaskSize | null): string[] {
  const next = tags.filter((tag) => !tagKey(tag).startsWith('size:'));
  if (size) next.push(`size:${size}`);
  return next;
}

export function withSprintTag(tags: string[], sprintId: string | null): string[] {
  const next = tags.filter((tag) => !tagKey(tag).startsWith('sprint:'));
  if (sprintId) next.push(`sprint:${sprintId}`);
  return next;
}

export function sprintStats(tasks: SprintTask[]): SprintStats {
  const people = new Map<string, SprintPerson>();
  let plannedHours = 0;
  let doneHours = 0;
  let unsized = 0;
  for (const task of tasks) {
    if (!task.size) unsized += 1;
    plannedHours += task.sizeHours;
    if (task.done) doneHours += task.sizeHours;
    const id = task.responsibleId || 'unassigned';
    const person = people.get(id) || {
      id,
      name: task.responsibleName || 'Не назначен',
      tasks: 0,
      hours: 0,
      doneHours: 0,
      overloaded: false,
    };
    person.tasks += 1;
    person.hours += task.sizeHours;
    if (task.done) person.doneHours += task.sizeHours;
    person.overloaded = person.hours > SPRINT_CAPACITY_HOURS;
    people.set(id, person);
  }
  return {
    tasks: tasks.length,
    done: tasks.filter((task) => task.done).length,
    plannedHours: round(plannedHours),
    doneHours: round(doneHours),
    unsized,
    people: [...people.values()].sort((a, b) => b.hours - a.hours || b.tasks - a.tasks),
  };
}

// Понедельник по Москве: спринт неделя с понедельника по воскресеньем.
export function nextSprintDates(sprints: { dateEnd: string | null }[], today = new Date()) {
  const day = (date: Date) => date.toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' });
  const latestEnd = sprints
    .map((sprint) => (sprint.dateEnd ? day(new Date(sprint.dateEnd)) : ''))
    .filter(Boolean)
    .sort()
    .at(-1);
  const todayDay = day(today);
  const base = new Date(`${latestEnd && latestEnd > todayDay ? latestEnd : todayDay}T12:00:00Z`);
  base.setUTCDate(base.getUTCDate() + 1);
  while (base.getUTCDay() !== 1) base.setUTCDate(base.getUTCDate() + 1);
  const start = base.toISOString().slice(0, 10);
  base.setUTCDate(base.getUTCDate() + 6);
  const end = base.toISOString().slice(0, 10);
  return { dateStart: `${start}T00:00:00+03:00`, dateEnd: `${end}T23:59:59+03:00` };
}

export type SprintPace = { state: 'ahead' | 'on' | 'behind'; expectedHours: number };

// Линейный график: к середине недели должна быть готова половина часов. Допуск 10%
// от плана, иначе «отстаём» зажигалось бы от одной незакрытой XS в понедельник.
export function sprintPace(
  sprint: Pick<Sprint, 'dateStart' | 'dateEnd' | 'stats'>,
  now = new Date(),
): SprintPace | null {
  if (!sprint.dateStart || !sprint.dateEnd || !sprint.stats.plannedHours) return null;
  const start = new Date(sprint.dateStart).getTime();
  const end = new Date(sprint.dateEnd).getTime();
  if (!(end > start)) return null;
  const share = Math.min(1, Math.max(0, (now.getTime() - start) / (end - start)));
  const expectedHours = round(sprint.stats.plannedHours * share);
  const gap = sprint.stats.doneHours - expectedHours;
  const margin = sprint.stats.plannedHours * 0.1;
  return { state: gap < -margin ? 'behind' : gap > margin ? 'ahead' : 'on', expectedHours };
}
