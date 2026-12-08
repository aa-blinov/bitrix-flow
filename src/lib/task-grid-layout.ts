// Раскладка таблицы задач хранится на сервере по allow-листу. Новую колонку
// мало нарисовать в TaskGrid: если её нет здесь, сервер молча выбросит её из
// сохранённой раскладки, и после перезагрузки колонка исчезнет.
export const GRID_COLUMN_KEYS = new Set([
  'title',
  'project',
  'stage',
  'sprint',
  'release',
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

// Версия раскладки: сохранённые до неё таблицы один раз получают новые колонки и
// запоминают это. Кто потом уберёт их сам, больше не увидит: поэтому колонка
// добавляется только раскладкам старше своей версии, а не при каждом подъёме.
// 3: приоритет P, тип, размер и постановщик. 4: спринт. 5: дата создания. 6: релиз.
export const GRID_LAYOUT_VERSION = 6;
const ADDED_COLUMNS = [
  { column: 'sprint', after: 'stage', since: 4 },
  { column: 'prio', after: 'deadline', since: 4 },
  { column: 'taskType', after: 'prio', since: 4 },
  { column: 'size', after: 'taskType', since: 4 },
  { column: 'creator', after: 'assignee', since: 4 },
  { column: 'created', after: 'actual', since: 5 },
  { column: 'release', after: 'sprint', since: 6 },
];

export function upgradeGridColumns<C extends string>(columns: C[], version: number): C[] {
  const next = [...columns];
  for (const { column, after, since } of ADDED_COLUMNS) {
    if (version >= since || next.includes(column as C)) continue;
    const anchor = next.indexOf(after as C);
    next.splice(anchor >= 0 ? anchor + 1 : next.length, 0, column as C);
  }
  return next;
}

// До версии 5 любой экран по умолчанию сортировался по обновлению, и сохранённая
// раскладка запоминала это вместе с колонками. Без замены новый порядок «Моих
// задач» увидели бы только те, кто ни разу не трогал таблицу. Руками выбранную
// сортировку по обновлению от старой по умолчанию не отличить, она тоже меняется.
export function upgradeGridSorts<S extends { key: string; direction: string }>(
  sorts: S[],
  version: number,
  defaults: S[],
): S[] {
  const oldDefault =
    sorts.length === 1 && sorts[0].key === 'updated' && sorts[0].direction === 'desc';
  return version < 5 && oldDefault ? defaults : sorts;
}
