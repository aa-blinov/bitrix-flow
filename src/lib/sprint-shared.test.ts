import { describe, expect, it } from 'vitest';
import {
  SIZE_HOURS,
  SPRINT_CAPACITY_HOURS,
  isSprintService,
  isSprintServiceGroup,
  hoursOfSize,
  isSprintSystemTag,
  nextSprintDates,
  sizeFromTags,
  prioFromTags,
  kindFromTags,
  withPrioTag,
  withKindTag,
  sprintIdFromTags,
  sprintPace,
  sprintStats,
  sprintCapacityMix,
  withSizeTag,
  withSprintTag,
  type SprintTask,
} from './sprint-shared';

const task = (overrides: Partial<SprintTask> = {}): SprintTask => ({
  id: '1',
  title: 'Задача',
  description: '',
  status: '2',
  done: false,
  responsibleId: '1',
  responsibleName: 'Анна',
  deadline: null,
  estimateHours: 0,
  size: null,
  sizeHours: 0,
  prio: null,
  kind: null,
  sprintId: null,
  stageId: '100',
  priority: '2',
  projectId: '10',
  projectName: 'Разработка API v2',
  ...overrides,
});

describe('sprint tags', () => {
  it('uses hours from a six-hour working day', () => {
    expect(SIZE_HOURS).toEqual({ XXS: 1, XS: 3, S: 6, M: 18, L: 30 });
    expect(SPRINT_CAPACITY_HOURS).toBe(30);
  });

  it('reads reserved tags only from native task tags', () => {
    expect(sizeFromTags(['M', 'project'])).toBe('M');
    // Старую запись предыдущей сборки продолжаем понимать.
    expect(sizeFromTags(['size:m', 'project'])).toBe('M');
    expect(sizeFromTags(['S', 'L'])).toBeNull();
    expect(sprintIdFromTags(['sprint:42', 'project'])).toBe('42');
    expect(sizeFromTags(['#M'])).toBeNull();
    expect(sprintIdFromTags(['#sprint:42'])).toBeNull();
  });

  it('replaces all conflicting reserved tags and preserves user tags', () => {
    // Пишем голый размер, старые `size:` при этом убираем, чтобы не висели два тега.
    expect(withSizeTag(['M', 'size:L', 'project'], 'S')).toEqual(['project', 'S']);
    expect(withSprintTag(['sprint:1', 'sprint:2', 'project'], '3')).toEqual([
      'project',
      'sprint:3',
    ]);
    expect(withSizeTag(['size:M', 'project'], null)).toEqual(['project']);
    expect(withSprintTag(['sprint:1', 'project'], null)).toEqual(['project']);
  });

  it('recognizes system tags case-insensitively', () => {
    expect(isSprintSystemTag('BitrixFlow:Sprint')).toBe(true);
    expect(isSprintSystemTag('SIZE:M')).toBe(true);
    expect(isSprintSystemTag('M')).toBe(true);
    expect(isSprintSystemTag('Sprint:42')).toBe(true);
    expect(isSprintSystemTag('project')).toBe(false);
    expect(isSprintService(['BitrixFlow:Sprint'])).toBe(true);
    expect(isSprintService(['#bitrixflow:sprint'])).toBe(false);
  });
});

describe('sprint service group', () => {
  it('recognizes the reserved keyword without hiding ordinary projects', () => {
    expect(isSprintServiceGroup({ KEYWORDS: 'hours:8, bitrixflow:sprints' })).toBe(true);
    expect(isSprintServiceGroup({ keywords: 'BitrixFlow:Sprints' })).toBe(true);
    expect(isSprintServiceGroup({ NAME: '  BitrixFlow: Спринты  ' })).toBe(true);
    expect(isSprintServiceGroup({ NAME: 'BitrixFlow: Спринты команды' })).toBe(false);
    expect(isSprintServiceGroup({ KEYWORDS: 'bitrixflow:sprint' })).toBe(false);
    expect(isSprintServiceGroup(null)).toBe(false);
  });
});

describe('sprint capacity', () => {
  it('counts planned and done hours per person and flags overload', () => {
    const stats = sprintStats([
      task({ id: '1', size: 'M', sizeHours: 18, kind: 'feature' }),
      task({ id: '2', size: 'S', sizeHours: 6, kind: 'bug' }),
      task({ id: '3', size: 'L', sizeHours: 30, done: true, status: '5', kind: 'debt' }),
      task({
        id: '4',
        responsibleId: '',
        responsibleName: '',
        size: 'XS',
        sizeHours: 3,
        kind: 'feature',
      }),
      task({ id: '5', responsibleId: '2', responsibleName: 'Илья', size: null, sizeHours: 0 }),
    ]);

    expect(stats.tasks).toBe(5);
    expect(stats.done).toBe(1);
    expect(stats.plannedHours).toBe(57);
    expect(stats.doneHours).toBe(30);
    expect(stats.unsized).toBe(1);
    expect(stats).toMatchObject({
      featureHours: 21,
      technicalHours: 36,
      unclassifiedHours: 0,
      unclassified: 1,
    });
    expect(stats.people.find((person) => person.id === '1')).toMatchObject({
      tasks: 3,
      hours: 54,
      doneHours: 30,
      overloaded: true,
    });
    expect(stats.people.find((person) => person.id === 'unassigned')).toMatchObject({
      tasks: 1,
      hours: 3,
    });
  });

  it('keeps people with equal load in the same order whatever the task order', () => {
    const tasks = [
      task({ id: '1', responsibleId: '2', responsibleName: 'Борис', sizeHours: 6 }),
      task({ id: '2', responsibleId: '3', responsibleName: 'Анна', sizeHours: 6 }),
    ];
    const order = (list: SprintTask[]) => sprintStats(list).people.map((person) => person.id);

    expect(order(tasks)).toEqual(['3', '2']);
    expect(order([...tasks].reverse())).toEqual(['3', '2']);
  });
});

describe('sprint capacity mix', () => {
  const stats = {
    featureHours: 42,
    technicalHours: 18,
    unclassifiedHours: 0,
    unclassified: 0,
  };

  it('reserves 70/30 of team capacity, not of task count', () => {
    expect(sprintCapacityMix(stats, 60)).toEqual({
      capacityHours: 60,
      featureTarget: 42,
      technicalTarget: 18,
      ...stats,
      issues: [],
    });
  });

  it('reports an unfilled product share and technical reserve', () => {
    expect(
      sprintCapacityMix(
        { featureHours: 18, technicalHours: 9, unclassifiedHours: 0, unclassified: 0 },
        30,
      )?.issues,
    ).toEqual(['feature-under']);
    expect(sprintCapacityMix({ ...stats, technicalHours: 6 }, 60)?.issues).toEqual([
      'technical-reserve',
    ]);
    expect(sprintCapacityMix({ ...stats, featureHours: 48 }, 60)?.issues).toEqual(['feature-over']);
    expect(sprintCapacityMix({ ...stats, technicalHours: 24 }, 60)?.issues).toEqual([
      'technical-over',
    ]);
  });

  it('keeps untyped tasks visible instead of counting them as product work', () => {
    expect(
      sprintCapacityMix({ ...stats, unclassifiedHours: 6, unclassified: 1 }, 60)?.issues,
    ).toEqual(['unclassified']);
  });

  it('has no target without team capacity', () => {
    expect(sprintCapacityMix(stats, 0)).toBeNull();
  });
});

describe('nextSprintDates', () => {
  it('starts on the next Monday and ends on Sunday', () => {
    expect(nextSprintDates([], new Date('2026-11-27T10:00:00Z'))).toEqual({
      dateStart: '2026-11-30T00:00:00+03:00',
      dateEnd: '2026-12-06T23:59:59+03:00',
    });
  });

  it('does not create a sprint in the past after a long pause', () => {
    expect(
      nextSprintDates([{ dateEnd: '2026-01-04T23:59:59+03:00' }], new Date('2026-11-27T10:00:00Z')),
    ).toEqual({
      dateStart: '2026-11-30T00:00:00+03:00',
      dateEnd: '2026-12-06T23:59:59+03:00',
    });
  });
});

describe('sprintPace', () => {
  const sprint = (doneHours: number) => ({
    dateStart: '2026-12-07T00:00:00+03:00',
    dateEnd: '2026-12-13T23:59:59+03:00',
    stats: {
      tasks: 2,
      done: 0,
      plannedHours: 36,
      doneHours,
      unsized: 0,
      featureHours: 36,
      technicalHours: 0,
      unclassifiedHours: 0,
      unclassified: 0,
      people: [],
    },
  });
  const midweek = new Date('2026-12-10T12:00:00+03:00');

  it('отстаём, когда к середине недели готово мало', () => {
    expect(sprintPace(sprint(0), midweek)?.state).toBe('behind');
  });
  it('по плану в допуске и впереди при избытке', () => {
    expect(sprintPace(sprint(18), midweek)?.state).toBe('on');
    expect(sprintPace(sprint(36), midweek)?.state).toBe('ahead');
  });
  it('без дат или без часов прогноза нет', () => {
    expect(sprintPace({ ...sprint(0), dateEnd: null }, midweek)).toBeNull();
  });
});

describe('XL', () => {
  it('XL читается из тегов, но часов у него нет', () => {
    expect(sizeFromTags(['project', 'XL'])).toBe('XL');
    expect(hoursOfSize('XL')).toBe(0);
    expect(hoursOfSize('M')).toBe(SIZE_HOURS.M);
    expect(hoursOfSize(null)).toBe(0);
  });
  it('withSizeTag заменяет размер на XL и обратно', () => {
    expect(withSizeTag(['a', 'S'], 'XL')).toEqual(['a', 'XL']);
    expect(withSizeTag(['a', 'size:XL'], null)).toEqual(['a']);
  });
});

describe('priority and type tags', () => {
  it('reads the portal tags P1..P3 and Фича, Баг, Техдолг, one value only', () => {
    expect(prioFromTags(['P2'])).toBe('P2');
    expect(prioFromTags(['p1'])).toBe('P1');
    expect(prioFromTags(['P1', 'P2'])).toBeNull();
    expect(prioFromTags(['#P1', 'P9'])).toBeNull();
    expect(kindFromTags(['Баг'])).toBe('bug');
    expect(kindFromTags(['БАГ', 'bug'])).toBe('bug');
    expect(kindFromTags(['техдолг'])).toBe('debt');
    expect(kindFromTags(['Баг', 'Фича'])).toBeNull();
    expect(kindFromTags(['other'])).toBeNull();
  });

  it('replaces the old value, clears it and keeps other tags', () => {
    expect(withPrioTag(['a', 'p3'], 'P1')).toEqual(['a', 'P1']);
    expect(withPrioTag(['a', 'P2'], null)).toEqual(['a']);
    expect(withKindTag(['a', 'bug', 'Техдолг'], 'feature')).toEqual(['a', 'Фича']);
    expect(withKindTag(['a', '#Баг'], null)).toEqual(['a', '#Баг']);
  });
});
