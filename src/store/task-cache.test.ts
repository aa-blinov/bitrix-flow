import { describe, expect, it } from 'vitest';
import type { BxTask } from '@/types/bitrix';
import {
  MAX_CACHED_TASKS,
  MAX_SUBTASK_CACHES,
  trimSubtaskCache,
  trimTaskCache,
} from './task-cache';

const task = (id: string) => ({ id, title: id }) as BxTask;

describe('trimTaskCache', () => {
  it('оставляет только свежие задачи и не превышает лимит', () => {
    const tasks = Array.from({ length: MAX_CACHED_TASKS + 50 }, (_, i) => task(`${i}`));

    const kept = trimTaskCache(tasks, null);

    expect(kept).toHaveLength(MAX_CACHED_TASKS);
    expect(kept[0].id).toBe('0');
    expect(kept.at(-1)?.id).toBe(`${MAX_CACHED_TASKS - 1}`);
  });

  it('сохраняет открытую задачу за границей свежих', () => {
    const tasks = Array.from({ length: MAX_CACHED_TASKS + 1 }, (_, i) => task(`${i}`));

    const kept = trimTaskCache(tasks, `${MAX_CACHED_TASKS}`);

    expect(kept).toHaveLength(MAX_CACHED_TASKS);
    expect(kept[0].id).toBe('0');
    expect(kept.at(-1)?.id).toBe(`${MAX_CACHED_TASKS}`);
  });

  it('не выселяет открытую задачу, если она уже в свежей части', () => {
    const tasks = Array.from({ length: MAX_CACHED_TASKS + 1 }, (_, i) => task(`${i}`));

    const kept = trimTaskCache(tasks, '10');

    expect(kept).toHaveLength(MAX_CACHED_TASKS);
    expect(kept.some((item) => item.id === '10')).toBe(true);
    expect(kept.at(-1)?.id).toBe(`${MAX_CACHED_TASKS - 1}`);
  });

  it('ограничивает кэш подзадач и делает обновлённый родитель свежим', () => {
    const cache = Object.fromEntries(
      Array.from({ length: MAX_SUBTASK_CACHES }, (_, i) => [`parent-${i}`, [task(`child-${i}`)]]),
    );

    const added = trimSubtaskCache(cache, 'new-parent', [task('fresh')]);
    expect(Object.keys(added)).toHaveLength(MAX_SUBTASK_CACHES);
    expect(Object.keys(added).at(-1)).toBe('new-parent');
    expect(added['parent-0']).toBeUndefined();

    const refreshed = trimSubtaskCache(cache, 'parent-0', [task('fresh')]);
    expect(Object.keys(refreshed)).toHaveLength(MAX_SUBTASK_CACHES);
    expect(Object.keys(refreshed).at(-1)).toBe('parent-0');
    expect(refreshed['parent-0']?.[0]?.id).toBe('fresh');
    expect(refreshed['parent-1']).toBeDefined();
  });
});
