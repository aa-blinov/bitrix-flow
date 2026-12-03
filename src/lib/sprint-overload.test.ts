import { describe, expect, it } from 'vitest';
import { newOverloads, overloadText } from './sprint-overload';
import { sprintOverloads, type SprintMirrorRow } from './sprints';

const service = (taskId: string, overrides: Partial<SprintMirrorRow> = {}): SprintMirrorRow =>
  ({
    taskId,
    title: `Спринт ${taskId}`,
    rawStatus: '3',
    responsibleId: '9',
    responsibleName: 'Руководитель',
    bitrixTags: ['bitrixflow:sprint'],
    isSprintTask: true,
    ...overrides,
  }) as SprintMirrorRow;

const task = (
  taskId: string,
  sprintId: string,
  size: string,
  responsibleId = '1',
  overrides: Partial<SprintMirrorRow> = {},
): SprintMirrorRow =>
  ({
    taskId,
    title: `Задача ${taskId}`,
    rawStatus: '2',
    responsibleId,
    responsibleName: responsibleId === '1' ? 'Анна' : 'Дмитрий',
    bitrixTags: [`sprint:${sprintId}`, `size:${size}`],
    hasSprintTag: true,
    ...overrides,
  }) as SprintMirrorRow;

describe('sprintOverloads', () => {
  it('находит человека выше 30 ч, как ёмкость на экране', () => {
    const rows = [service('50'), task('1', '50', 'L'), task('2', '50', 'XS')];
    expect(sprintOverloads(rows)).toMatchObject([
      { sprintId: '50', personId: '1', personName: 'Анна', hours: 33, ownerId: '9' },
    ]);
  });

  it('ровно 30 ч это не перегруз', () => {
    expect(sprintOverloads([service('50'), task('1', '50', 'L')])).toEqual([]);
  });

  it('считает отдельно по спринтам и людям', () => {
    const rows = [
      service('50'),
      service('51'),
      task('1', '50', 'L'),
      task('2', '51', 'L'),
      task('3', '50', 'M', '2'),
    ];
    expect(sprintOverloads(rows)).toEqual([]);
  });

  it('пропускает завершённый спринт и задачи без исполнителя', () => {
    const rows = [
      service('50', { rawStatus: '5' }),
      task('1', '50', 'L'),
      task('2', '50', 'L'),
      service('51'),
      task('3', '51', 'L', '0'),
      task('4', '51', 'L', '0'),
    ];
    expect(sprintOverloads(rows)).toEqual([]);
  });

  it('удалённый спринт: задачи с его тегом никого не перегружают', () => {
    expect(sprintOverloads([task('1', '77', 'L'), task('2', '77', 'L')])).toEqual([]);
  });
});

describe('newOverloads', () => {
  const items = sprintOverloads([service('50'), task('1', '50', 'L'), task('2', '50', 'S')]);

  it('известный перегруз не объявляется повторно', () => {
    expect(newOverloads(items, new Set(['50:1']))).toEqual([]);
  });
  it('новый объявляется', () => {
    expect(newOverloads(items, new Set())).toHaveLength(1);
  });
  it('текст называет человека, часы, лимит и спринт', () => {
    expect(overloadText(items[0])).toBe('Анна: 36 ч при лимите 30 ч в «Спринт 50»');
  });
});
