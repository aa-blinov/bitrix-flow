import { describe, expect, it } from 'vitest';
import {
  GRID_COLUMN_KEYS,
  normalizeGridColumns,
  normalizeGridSorts,
  normalizeGridWidths,
} from './task-grid-layout';

describe('раскладка таблицы задач', () => {
  it('принимает новые колонки спринта и постановщика', () => {
    // Регресс: сервер не знал эти ключи и выбрасывал их из сохранённой раскладки,
    // поэтому колонки исчезали после перезагрузки.
    expect(GRID_COLUMN_KEYS.has('sprint')).toBe(true);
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
