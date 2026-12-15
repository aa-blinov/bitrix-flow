import { tagKey } from './task-tags';

export const SPRINT_SERVICE_TAG = 'bitrixflow:sprint';
export const SPRINT_GROUP_KEYWORD = 'bitrixflow:sprints';
export const SPRINT_CAPACITY_HOURS = 30;
export const SPRINT_FEATURE_SHARE = 0.7;
export const SPRINT_TECHNICAL_SHARE = 0.3;
// Плановые размеры: их часы идут в ёмкость. XL тоже можно поставить, но только пока задача
// в бэклоге: это пометка «слишком большая, разбейте», часов у неё нет, в спринт её не пускают.
export const SPRINT_SIZES = ['XXS', 'XS', 'S', 'M', 'L'] as const;
export const TASK_SIZES = [...SPRINT_SIZES, 'XL'] as const;
export type SprintSize = (typeof SPRINT_SIZES)[number];
export type TaskSize = (typeof TASK_SIZES)[number];
// Часы по умолчанию. Админ меняет их в настройках, поэтому в расчётах берётся
// карта из настроек, а эта остаётся запасной.
export const SIZE_HOURS: Record<SprintSize, number> = { XXS: 1, XS: 3, S: 6, M: 18, L: 30 };
export type SizeHours = Record<SprintSize, number>;
export const hoursOfSize = (size: TaskSize | null | undefined, map: SizeHours = SIZE_HOURS) =>
  size && size !== 'XL' ? (map[size] ?? 0) : 0;

// Приоритет и тип задачи это обычные теги портала: `P1`..`P3` и `Фича`, `Баг`, `Техдолг`. Новых
// сущностей не заводим: команда уже ставит эти теги руками, и мы их только читаем и пишем.
// Значения закрытые (одно на задачу), синонимы читаем, пишем каноническое имя.
export const TASK_PRIOS = ['P1', 'P2', 'P3'] as const;
export const TASK_KINDS = ['feature', 'bug', 'debt'] as const;
export type TaskPrio = (typeof TASK_PRIOS)[number];
export type TaskKind = (typeof TASK_KINDS)[number];
export const KIND_LABELS: Record<TaskKind, string> = {
  feature: 'Фича',
  bug: 'Баг',
  debt: 'Техдолг',
};
// Как тип может быть записан тегом в портале (без учёта регистра).
export const KIND_SYNONYMS: Record<TaskKind, string[]> = {
  feature: ['фича', 'feature'],
  bug: ['баг', 'bug'],
  debt: ['техдолг', 'techdebt', 'tech debt', 'debt'],
};

export type SprintTask = {
  id: string;
  title: string;
  description: string;
  status: string;
  done: boolean;
  responsibleId: string;
  responsibleName: string;
  creatorId?: string;
  creatorName?: string;
  accompliceIds?: string[];
  auditorIds?: string[];
  /** Полный список тегов портала: редактор не должен терять произвольные теги. */
  tags?: string[];
  createdDate?: string;
  updatedDate?: string;
  actualTime?: number;
  deadline: string | null;
  estimateHours: number;
  size: TaskSize | null;
  sizeHours: number;
  prio: TaskPrio | null;
  kind: TaskKind | null;
  sprintId: string | null;
  /** Если хвост ушёл в другую неделю, здесь её id: старая история это показывает. */
  carriedTo?: string;
  /** Задачу закрыли уже после завершения недели: в снимке она ещё открыта. */
  currentDone?: boolean;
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
  featureHours: number;
  technicalHours: number;
  unclassifiedHours: number;
  unclassified: number;
  people: SprintPerson[];
};

export type SprintMixIssue =
  'unclassified' | 'feature-under' | 'technical-reserve' | 'feature-over' | 'technical-over';

export type SprintCapacityMix = {
  capacityHours: number;
  featureTarget: number;
  technicalTarget: number;
  featureHours: number;
  technicalHours: number;
  unclassifiedHours: number;
  unclassified: number;
  issues: SprintMixIssue[];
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
  /** Только администратор. Клиент гасит кнопки, сервер проверяет то же самое. */
  canManage?: boolean;
  /** Итог недели, который ПМ написал при завершении. */
  result?: string;
};

/** Неделя в выпадающем списке окна задачи: без задач и цифр, только выбор. */
export type SprintOption = Pick<Sprint, 'id' | 'name' | 'status'>;

// Первая серверная порция и шаг «Показать ещё» одинаковые, чтобы счётчик не врал.
export const SPRINT_BACKLOG_PAGE = 20;

export type SprintBoard = {
  scope: 'global' | 'project';
  projectId: string;
  sprints: Sprint[];
  backlog: SprintTask[];
  /** В первой серверной порции только 20 задач, полный бэклог догрузит клиент. */
  backlogPartial?: boolean;
  backlogStats: SprintStats;
  /** Часы размеров из настроек: экран считает ёмкость ими же, без второго запроса. */
  sizeHours: SizeHours;
  /** Только администратор создаёт недели и назначает ответственного. */
  canCreateForOthers?: boolean;
};

const round = (value: number) => Math.round(value * 100) / 100;

export function isSprintSystemTag(tag: string) {
  const key = tagKey(tag);
  return (
    key === SPRINT_SERVICE_TAG ||
    key.startsWith('sprint:') ||
    // Старая запись размера (`size:m`) остаётся служебной, новая это голый `M`.
    key.startsWith('size:') ||
    sizeTagValue(tag) !== null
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

// Размер это обычный тег портала, как приоритет и тип: `XS`, `S`, `M`, `L` и `XL`. Старую
// запись `size:M` предыдущей сборки читаем тоже, а при записи оставляем голое значение.
function sizeTagValue(tag: string): TaskSize | null {
  if (tag.startsWith('#')) return null;
  const key = tagKey(tag);
  const value = (key.startsWith('size:') ? key.slice(5) : key).toUpperCase();
  return isTaskSize(value) ? value : null;
}

export function sizeFromTags(tags: string[]): TaskSize | null {
  const values = new Set<TaskSize>();
  for (const tag of tags) {
    const size = sizeTagValue(tag);
    if (size) values.add(size);
  }
  return values.size === 1 ? [...values][0] : null;
}

function plainKeys(tags: string[]) {
  return tags.filter((tag) => !tag.startsWith('#')).map(tagKey);
}

export function prioFromTags(tags: string[]): TaskPrio | null {
  const values = new Set<TaskPrio>();
  for (const key of plainKeys(tags)) {
    const value = key.toUpperCase();
    if (isTaskPrio(value)) values.add(value);
  }
  return values.size === 1 ? [...values][0] : null;
}

export function kindFromTags(tags: string[]): TaskKind | null {
  const values = new Set<TaskKind>();
  for (const key of plainKeys(tags)) {
    for (const kind of TASK_KINDS) if (KIND_SYNONYMS[kind].includes(key)) values.add(kind);
  }
  return values.size === 1 ? [...values][0] : null;
}

export const isTaskPrio = (value: unknown): value is TaskPrio =>
  TASK_PRIOS.includes(value as TaskPrio);
export const isTaskKind = (value: unknown): value is TaskKind =>
  TASK_KINDS.includes(value as TaskKind);

/** Заменяет приоритет: убирает все P1..P3 (любой регистр) и ставит новый. */
export function withPrioTag(tags: string[], value: TaskPrio | null) {
  const next = tags.filter((tag) => tag.startsWith('#') || !isTaskPrio(tagKey(tag).toUpperCase()));
  if (value) next.push(value);
  return next;
}

/** Заменяет тип: убирает все синонимы и ставит каноническое имя тега. */
export function withKindTag(tags: string[], value: TaskKind | null) {
  const all = TASK_KINDS.flatMap((kind) => KIND_SYNONYMS[kind]);
  const next = tags.filter((tag) => tag.startsWith('#') || !all.includes(tagKey(tag)));
  if (value) next.push(KIND_LABELS[value]);
  return next;
}

/**
 * Тег занят приоритетом P или типом задачи: в списках его показывают бейджи,
 * а не свободные теги. Иначе на карточке висели бы и «P1», и чип «P1».
 */
export function isTaskMetaTag(tag: string) {
  const key = tagKey(tag);
  if (isTaskPrio(key.toUpperCase())) return true;
  return TASK_KINDS.some((kind) => KIND_SYNONYMS[kind].includes(key));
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
  const next = tags.filter((tag) => sizeTagValue(tag) === null);
  if (size) next.push(size);
  return next;
}

export function withSprintTag(tags: string[], sprintId: string | null): string[] {
  const next = tags.filter((tag) => !tagKey(tag).startsWith('sprint:'));
  if (sprintId) next.push(`sprint:${sprintId}`);
  return next;
}

// Склеенное зеркало пересобирается через $group при каждом событии портала и отдаёт
// строки в случайном порядке: без явного порядка карточки недели перемешивались на каждой
// перечитке. Номер задачи в конце делает порядок полным.
export function compareSprintTasks(a: SprintTask, b: SprintTask) {
  const prio = (task: SprintTask) =>
    task.prio ? TASK_PRIOS.indexOf(task.prio) : TASK_PRIOS.length;
  return (
    prio(a) - prio(b) ||
    (a.deadline || '9').localeCompare(b.deadline || '9') ||
    a.title.localeCompare(b.title, 'ru') ||
    a.id.localeCompare(b.id, undefined, { numeric: true })
  );
}

export function sprintStats(tasks: SprintTask[]): SprintStats {
  const people = new Map<string, SprintPerson>();
  let plannedHours = 0;
  let doneHours = 0;
  let unsized = 0;
  let featureHours = 0;
  let technicalHours = 0;
  let unclassifiedHours = 0;
  let unclassified = 0;
  for (const task of tasks) {
    if (!task.size) unsized += 1;
    plannedHours += task.sizeHours;
    if (task.done) doneHours += task.sizeHours;
    if (task.kind === 'feature') featureHours += task.sizeHours;
    else if (task.kind === 'bug' || task.kind === 'debt') technicalHours += task.sizeHours;
    else {
      unclassified += 1;
      unclassifiedHours += task.sizeHours;
    }
    const id = task.responsibleId || 'unassigned';
    const person = people.get(id) || {
      id,
      // Имя может не прийти из зеркала: «Не назначен» тогда врал бы, будто человека нет.
      name: task.responsibleName || (id === 'unassigned' ? 'Не назначен' : `#${id}`),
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
    featureHours: round(featureHours),
    technicalHours: round(technicalHours),
    unclassifiedHours: round(unclassifiedHours),
    unclassified,
    // Имя и id добивают порядок: после локальной правки задачи идут в другом порядке, и люди
    // с равной нагрузкой менялись местами.
    people: [...people.values()].sort(
      (a, b) =>
        b.hours - a.hours ||
        b.tasks - a.tasks ||
        a.name.localeCompare(b.name, 'ru') ||
        a.id.localeCompare(b.id),
    ),
  };
}

// 70/30 считается от ёмкости команды, а не от числа задач или остатка после фич.
// Баги и техдолг делят один технический резерв; задачи без типа не попадают в него молча.
export function sprintCapacityMix(
  stats: Pick<
    SprintStats,
    'featureHours' | 'technicalHours' | 'unclassifiedHours' | 'unclassified'
  >,
  capacityHours: number,
): SprintCapacityMix | null {
  if (!(capacityHours > 0)) return null;
  const featureTarget = round(capacityHours * SPRINT_FEATURE_SHARE);
  const technicalTarget = round(capacityHours * SPRINT_TECHNICAL_SHARE);
  const featureHours = stats.featureHours ?? 0;
  const technicalHours = stats.technicalHours ?? 0;
  const unclassifiedHours = stats.unclassifiedHours ?? 0;
  const unclassified = stats.unclassified ?? 0;
  const issues: SprintMixIssue[] = [];
  if (unclassified > 0) issues.push('unclassified');
  if (featureHours < featureTarget) issues.push('feature-under');
  if (technicalHours < technicalTarget) issues.push('technical-reserve');
  if (featureHours > featureTarget) issues.push('feature-over');
  if (technicalHours > technicalTarget) issues.push('technical-over');
  return {
    capacityHours: round(capacityHours),
    featureTarget,
    technicalTarget,
    featureHours,
    technicalHours,
    unclassifiedHours,
    unclassified,
    issues,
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
