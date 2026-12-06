// Раскладка таблицы задач хранится на сервере по allow-листу. Новую колонку
// мало нарисовать в TaskGrid: если её нет здесь, сервер молча выбросит её из
// сохранённой раскладки, и после перезагрузки колонка исчезнет.
export const GRID_COLUMN_KEYS = new Set([
  'title',
  'project',
  'stage',
  'sprint',
  'assignee',
  'creator',
  'deadline',
  'actual',
  'updated',
  'description',
  'created',
  'comments',
  'parent',
  'storyPoints',
  'size',
  'prio',
  'taskType',
  'tags',
]);

/** Колонки из запроса: только известные, без дублей, «Задача» всегда первая. */
export function normalizeGridColumns(value: unknown): string[] {
  const columns = Array.isArray(value)
    ? [
        ...new Set(
          value.filter(
            (column): column is string =>
              typeof column === 'string' && GRID_COLUMN_KEYS.has(column),
          ),
        ),
      ]
    : [];
  if (!columns.includes('title')) columns.unshift('title');
  return columns;
}

/** Ширины только известных колонок и в разумных пределах. */
export function normalizeGridWidths(value: unknown): Record<string, number> {
  const widths: Record<string, number> = {};
  if (!value || typeof value !== 'object') return widths;
  for (const [column, width] of Object.entries(value)) {
    if (GRID_COLUMN_KEYS.has(column) && typeof width === 'number' && Number.isFinite(width)) {
      widths[column] = Math.min(800, Math.max(80, Math.round(width)));
    }
  }
  return widths;
}

/** Сортировки: известные колонки, только asc/desc, не больше трёх. */
export function normalizeGridSorts(value: unknown): Array<{ key: string; direction: string }> {
  return (Array.isArray(value) ? value : [])
    .filter(
      (sort: { key?: unknown; direction?: unknown }) =>
        GRID_COLUMN_KEYS.has(String(sort?.key)) &&
        ['asc', 'desc'].includes(String(sort?.direction)),
    )
    .slice(0, 3)
    .map((sort: { key: string; direction: string }) => ({
      key: sort.key,
      direction: sort.direction,
    }));
}
