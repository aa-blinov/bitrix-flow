import { describe, expect, it } from 'vitest';
import {
  groupNotices,
  isImportantNotice,
  isNoisySprintComment,
  isNoticeFor,
  mentionedUserIds,
  notificationGroupKey,
  personalNoticeFilter,
  taskParticipantIds,
} from './notifications';

const notice = (id: string, at: string, message = 'Задача') => ({
  id,
  type: 'task_updated',
  taskId: '1',
  title: 'Изменение задачи',
  message,
  createdAt: at,
});

describe('quiet notifications', () => {
  it('группирует изменения одной задачи в пятиминутном окне', () => {
    const grouped = groupNotices([
      notice('2', '2026-12-07T10:04:00.000Z', 'Второе'),
      notice('1', '2026-12-07T10:01:00.000Z', 'Первое'),
    ]);
    expect(grouped).toHaveLength(1);
    expect(grouped[0]).toMatchObject({ id: '2', count: 2, message: 'Второе' });
  });

  it('не группирует разные задачи и комментарии', () => {
    const items = [
      notice('1', '2026-12-07T10:01:00.000Z'),
      { ...notice('2', '2026-12-07T10:02:00.000Z'), taskId: '2' },
      { ...notice('3', '2026-12-07T10:03:00.000Z'), type: 'comment_added' },
    ];
    expect(groupNotices(items)).toHaveLength(3);
  });

  it('не считает служебный перенос важным комментарием', () => {
    expect(isNoisySprintComment('Перенос: Бэклог → Неделя')).toBe(true);
    expect(
      isImportantNotice({
        id: '1',
        type: 'comment_added',
        title: '',
        message: 'Перенос: Бэклог → Неделя',
      }),
    ).toBe(false);
    expect(
      isImportantNotice({ id: '2', type: 'comment_added', title: '', message: '@Анна посмотри' }),
    ).toBe(true);
  });

  it('даёт стабильный ключ внутри окна и новый на границе', () => {
    expect(notificationGroupKey('1', 0)).toBe(notificationGroupKey('1', 299_999));
    expect(notificationGroupKey('1', 0)).not.toBe(notificationGroupKey('1', 300_000));
  });
});

describe('личные уведомления', () => {
  it('собирает ответственного, постановщика, соисполнителей и наблюдателей', () => {
    expect(
      taskParticipantIds({
        responsibleId: '5',
        createdBy: 7,
        accomplices: ['8', '5'],
        auditors: ['9'],
      }).sort(),
    ).toEqual(['5', '7', '8', '9']);
  });

  it('понимает старый формат и вложенные объекты портала', () => {
    expect(
      taskParticipantIds({
        RESPONSIBLE_ID: '3',
        creator: { id: '4' },
        ACCOMPLICES: ['6'],
        AUDITORS: [],
      }).sort(),
    ).toEqual(['3', '4', '6']);
    expect(taskParticipantIds(null)).toEqual([]);
    expect(taskParticipantIds({ responsibleId: '0', accomplices: {} })).toEqual([]);
  });

  it('находит упомянутых в комментарии', () => {
    expect(
      mentionedUserIds('[USER=12]Анна[/USER], [user=15]Олег[/user] и снова [USER=12]'),
    ).toEqual(['12', '15']);
    expect(mentionedUserIds('@Анна без разметки')).toEqual([]);
  });

  it('адресует уведомление только участникам, а перегруз всем', () => {
    const base = { id: '1', type: 'task_updated', title: '', message: '' };
    expect(isNoticeFor({ ...base, userIds: ['5'] }, '5')).toBe(true);
    expect(isNoticeFor({ ...base, userIds: ['6'] }, '5')).toBe(false);
    expect(isNoticeFor(base, '5')).toBe(false);
    expect(isNoticeFor({ ...base, type: 'sprint_overload' }, '5')).toBe(true);
    expect(personalNoticeFilter('5')).toEqual({
      $or: [{ userIds: '5' }, { type: 'sprint_overload' }],
    });
  });
});
