import { expect, it, vi } from 'vitest';

it('mock filters task search and persists task-card details', async () => {
  vi.stubEnv('MOCK_B24', '1');
  vi.resetModules();
  try {
    const { mockHandle } = await import('./mock-b24');

    const subtasks = mockHandle('tasks.task.list', { 'filter[PARENT_ID]': '101' } as any) as any;
    expect(subtasks.tasks.map((task: any) => task.id)).toEqual(['1001']);

    const byTitle = mockHandle('tasks.task.list', {
      'filter[GROUP_ID]': '10',
      'filter[%TITLE]': 'apollo',
    } as any) as any;
    expect(byTitle.tasks.map((task: any) => task.id)).toEqual(['1002']);

    const wrongProject = mockHandle('tasks.task.list', {
      'filter[GROUP_ID]': '10',
      'filter[ID]': '1101',
    } as any) as any;
    expect(wrongProject.tasks).toEqual([]);

    mockHandle('tasks.task.chat.message.send', { taskId: '101', text: 'Проверка' } as any);
    const comments = mockHandle('task.commentitem.getlist', { TASKID: '101' } as any) as any[];
    expect(comments.at(-1)).toMatchObject({ POST_MESSAGE: 'Проверка', AUTHOR_ID: '1' });

    const checklistId = mockHandle('task.checklistitem.add', {
      TASKID: '101',
      'fields[TITLE]': 'Пункт',
      'FIELDS[PARENT_ID]': '0',
    } as any) as string;
    mockHandle('task.checklistitem.complete', { TASKID: '101', ITEMID: checklistId } as any);
    expect(
      (mockHandle('task.checklistitem.getlist', { TASKID: '101' } as any) as any[]).at(-1),
    ).toMatchObject({ ID: checklistId, TITLE: 'Пункт', IS_COMPLETE: 'Y' });
    mockHandle('task.checklistitem.renew', { TASKID: '101', ITEMID: checklistId } as any);
    expect(
      (mockHandle('task.checklistitem.getlist', { TASKID: '101' } as any) as any[]).at(-1),
    ).toMatchObject({ IS_COMPLETE: 'N' });

    const timeId = mockHandle('task.elapseditem.add', {
      TASKID: '101',
      'fields[SECONDS]': '3600',
      'fields[COMMENT_TEXT]': 'Работа',
    } as any) as string;
    expect(
      (mockHandle('task.elapseditem.getlist', { TASKID: '101' } as any) as any[]).at(-1),
    ).toMatchObject({
      ID: timeId,
      SECONDS: '3600',
      COMMENT_TEXT: 'Работа',
    });

    const result = mockHandle('tasks.task.result.add', {
      taskId: '101',
      text: 'Итог',
    } as any) as any;
    expect(result.item).toMatchObject({ TEXT: 'Итог', AUTHOR_ID: '1' });
  } finally {
    vi.unstubAllEnvs();
    vi.resetModules();
  }
});
