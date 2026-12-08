import { describe, expect, it } from 'vitest';
import {
  GRID_COLUMN_KEYS,
  normalizeGridColumns,
  normalizeGridSorts,
  normalizeGridWidths,
  upgradeGridColumns,
  upgradeGridSorts,
} from './task-grid-layout';

describe('раскладка таблицы задач', () => {
  it('принимает новые колонки спринта и постановщика', () => {
    // Регресс: сервер не знал эти ключи и выбрасывал их из сохранённой раскладки,
    // поэтому колонки исчезали после перезагрузки.
    expect(GRID_COLUMN_KEYS.has('sprint')).toBe(true);
    expect(GRID_COLUMN_KEYS.has('release')).toBe(true);
    expect(GRID_COLUMN_KEYS.has('creator')).toBe(true);
    expect(normalizeGridColumns(['title', 'sprint', 'creator'])).toEqual([
      'title',
      'sprint',
      'creator',
    ]);
  });

  it('выбрасывает неизвестное, дубли и всегда оставляет «Задачу»', () => {
    expect(normalizeGridColumns(['sprint', 'sprint', 'unknown', 42])).toEqual(['title', 'sprint']);
    expect(normalizeGridColumns(null)).toEqual(['title']);
  });

  it('чистит ширины и сортировки по тому же allow-листу', () => {
    expect(normalizeGridWidths({ sprint: 120, unknown: 300, title: 9 })).toEqual({
      sprint: 120,
      title: 80,
    });
    expect(
      normalizeGridSorts([
        { key: 'sprint', direction: 'asc' },
        { key: 'unknown', direction: 'asc' },
        { key: 'title', direction: 'sideways' },
      ]),
    ).toEqual([{ key: 'sprint', direction: 'asc' }]);
  });
});

describe('переход сохранённой раскладки на новую версию', () => {
  it('добавляет «Создана» раскладкам до версии 5 и не трогает новые', () => {
    expect(upgradeGridColumns(['title', 'stage', 'actual', 'sprint'], 4)).toEqual([
      'title',
      'stage',
      'actual',
      'created',
      'sprint',
      'release',
    ]);
    expect(upgradeGridColumns(['title', 'actual'], 6)).toEqual(['title', 'actual']);
  });

  it('не возвращает колонки прошлых версий, которые убрали руками', () => {
    // Регресс: апгрейд добавлял весь список при любой старой версии, и убранный
    // «Спринт» возвращался бы вместе с «Создана».
    expect(upgradeGridColumns(['title', 'stage', 'actual'], 4)).toEqual([
      'title',
      'stage',
      'actual',
      'created',
      'release',
    ]);
    expect(upgradeGridColumns(['title', 'stage'], 3)).toContain('sprint');
    expect(upgradeGridColumns(['title', 'stage'], 3)).toContain('release');
  });

  it('меняет старую сортировку по умолчанию на новую только до версии 5', () => {
    const old = [{ key: 'updated', direction: 'desc' }];
    const fresh = [{ key: 'created', direction: 'desc' }];
    expect(upgradeGridSorts(old, 4, fresh)).toEqual(fresh);
    expect(upgradeGridSorts(old, 5, fresh)).toEqual(old);
    const chosen = [{ key: 'deadline', direction: 'asc' }];
    expect(upgradeGridSorts(chosen, 4, fresh)).toEqual(chosen);
    expect(upgradeGridSorts([], 4, fresh)).toEqual([]);
  });
});
