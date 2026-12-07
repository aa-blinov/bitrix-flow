import { describe, expect, it } from 'vitest';
import type { BxTask } from '@/types/bitrix';
import {
  canUndoTaskField,
  reapplyTaskFieldIfCurrent,
  restoreTaskField,
  taskFieldValue,
} from './task-undo';

const task = {
  id: '1',
  title: 'Новая',
  assigneeId: '2',
  assigneeName: 'Анна',
  dueDate: '2026-12-10T19:00:00+03:00',
  tags: ['M'],
} as BxTask;

describe('task undo helpers', () => {
  it('сопоставляет deadline с dueDate', () => {
    expect(taskFieldValue(task, 'deadline')).toBe(task.dueDate);
    expect(canUndoTaskField(task, 'deadline', task.dueDate)).toBe(true);
  });

  it('откатывает только поле и сохраняет чужую правку', () => {
    const before = { ...task, title: 'Старая', assigneeId: '1' } as BxTask;
    const restored = restoreTaskField(task, 'title', 'Новая', before);
    expect(restored.title).toBe('Старая');
    expect(restored.assigneeId).toBe('2');
  });

  it('не откатывает поле после более новой правки', () => {
    const before = { ...task, title: 'Старая' } as BxTask;
    const current = { ...task, title: 'Ещё новее' } as BxTask;
    expect(restoreTaskField(current, 'title', 'Новая', before)).toBe(current);
  });

  it('сравнивает теги как массив и не затирает более новый список', () => {
    expect(canUndoTaskField(task, 'tags', ['M'])).toBe(true);
    const current = { ...task, tags: ['M', 'P1'] } as BxTask;
    expect(restoreTaskField(current, 'tags', ['M'], task)).toBe(current);
  });

  it('повторно применяет оптимистичное поле только к той же версии', () => {
    const current = { ...task, title: 'Ещё новее' } as BxTask;
    expect(reapplyTaskFieldIfCurrent(current, 'title', 'Новая', { title: 'Новая' })).toBe(current);
  });
});
