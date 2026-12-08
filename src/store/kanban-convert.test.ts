import { describe, expect, it } from 'vitest';
import type { Bx24Task } from '@/lib/bitrix24';
import { convertBxTask } from './kanban';

const task = (tags: unknown) =>
  ({
    id: '895',
    groupId: '59',
    title: 'Задача из портала',
    description: '',
    status: '2',
    priority: '1',
    tags,
  }) as unknown as Bx24Task;

describe('convertBxTask tags', () => {
  it('reads the Bitrix tag object without passing it to release parsing', () => {
    expect(convertBxTask(task({ 477: { id: 477, title: 'часы-брак' } })).tags).toEqual([
      'часы-брак',
    ]);
  });

  it('finds a release tag in the normalized tag list', () => {
    expect(
      convertBxTask(task({ 1: { id: 1, title: 'release:42' }, 2: { id: 2, title: 'Баг' } })),
    ).toMatchObject({ releaseId: '42', tags: ['release:42', 'Баг'] });
  });

  it('keeps supporting an already normalized tag array', () => {
    expect(convertBxTask(task(['release:42', 'Баг']))).toMatchObject({
      releaseId: '42',
      tags: ['release:42', 'Баг'],
    });
  });
});
