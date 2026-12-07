import { describe, expect, it } from 'vitest';
import {
  actionMatches,
  expectedForAction,
  inverseForAction,
  matchesExpected,
} from './sprint-actions';
import type { SprintTask } from './sprint-shared';

const task = {
  id: '1',
  sprintId: '10',
  size: 'S',
  responsibleId: '2',
  deadline: '2026-12-10T19:00:00+03:00',
  prio: 'P1',
  kind: 'feature',
} as SprintTask;

describe('sprint action undo', () => {
  it('строит обратный перенос и проверяет исходный спринт', () => {
    const body = { action: 'moveTask', taskId: '1', to: '20' };
    const expected = expectedForAction(body, task);
    expect(expected).toEqual({ sprintId: '10' });
    expect(inverseForAction(body, task)).toEqual({ action: 'moveTask', taskId: '1', to: '10' });
    expect(matchesExpected(task, expected)).toBe(true);
    expect(matchesExpected({ ...task, sprintId: '20' }, expected)).toBe(false);
    expect(actionMatches({ ...task, sprintId: '20' }, body)).toBe(true);
  });

  it('строит обратный размер и не путает пустое значение', () => {
    const body = { action: 'setSize', taskId: '1', size: 'M' };
    expect(inverseForAction(body, task)).toEqual({ action: 'setSize', taskId: '1', size: 'S' });
    expect(matchesExpected({ ...task, size: null }, { size: null })).toBe(true);
    expect(actionMatches({ ...task, size: 'M' }, body)).toBe(true);
  });

  it('сравнивает дедлайн по дню и умеет очищать его', () => {
    const body = { action: 'setDeadline', taskId: '1', deadline: '' };
    expect(inverseForAction(body, task)).toEqual({
      action: 'setDeadline',
      taskId: '1',
      deadline: '2026-12-10',
    });
    expect(
      matchesExpected(
        { ...task, deadline: '2026-12-10T10:00:00+03:00' },
        { deadline: task.deadline },
      ),
    ).toBe(true);
    expect(actionMatches({ ...task, deadline: '' }, body)).toBe(true);
  });

  it('не придумывает отмену для структурных действий', () => {
    expect(inverseForAction({ action: 'completeSprint', sprintId: '10' }, task)).toBeNull();
  });
});
