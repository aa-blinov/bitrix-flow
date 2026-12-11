// Статусы проектов: одна запись на проект Битрикса хранится в универсальном
// списке портала (lists), приложение зеркалит её в MongoDB и рисует на сводке.
// Битрикс — источник правды: правки через REST идут в lists.element, зеркало
// нужно только чтобы списки читались из MongoDB, а не ходили в портал.

export const STATUS_LIST_CODE = 'project_status';
export const STATUS_LIST_TITLE = 'Статусы проектов';
export const STATUS_LIST_TYPE_ID = 'lists';

export const STATUS_OPTIONS = [
  'В работе',
  'Ждёт договора',
  'Не оформлен',
  'Под угрозой',
  'Готово',
] as const;

export type ProjectStatus = {
  projectId: string;
  client: string;
  status: string;
  goal: string;
  state: string;
  step: string;
  stepDeadline: string;
  risk: string;
  ownerId: string;
  wiki: string;
  folder: string;
  chat: string;
  board: string;
  updatedAt: string;
};

// Списки REST создают свойства с системными кодами PROPERTY_<id>: назвать
// поле своими кодом нельзя. Карта строится по названию поля — она же даёт
// коды для записи.
export type StatusFieldMap = Record<string, string>; // название поля -> FIELD_ID

export const FIELD_LABELS = {
  client: 'Клиент',
  status: 'Статус',
  goal: 'Цель',
  state: 'Текущее состояние',
  step: 'Ближайший шаг',
  stepDeadline: 'Срок шага',
  risk: 'Главный риск',
  owner: 'Ответственный сейчас',
  project: 'ID проекта',
  wiki: 'Вики',
  folder: 'Папка проекта',
  chat: 'Чат / каналы',
  board: 'Борда проекта',
} as const;

// Поле ссылок называлось «Онлайн» до переименования в «Вики»: на уже созданных
// порталах значение лежит в свойстве со старым названием. Читаем его запасным,
// а при записи значение переезжает в «Вики» и старое свойство чистится.
export const LEGACY_ONLINE_LABEL = 'Онлайн';

export const PROJECT_LINK_FIELDS = [
  { key: 'wiki', label: FIELD_LABELS.wiki },
  { key: 'folder', label: FIELD_LABELS.folder },
  { key: 'chat', label: FIELD_LABELS.chat },
  { key: 'board', label: FIELD_LABELS.board },
] as const;

export async function buildFieldMap(
  call: (method: string, params: Record<string, unknown>) => Promise<any>,
): Promise<StatusFieldMap> {
  // Без IBLOCK_CODE портал отвечает REQUIRED_PARAMETERS_MISSING: чтение списка
  // падало целиком, и экран молча жил на зеркале.
  const fields = await call('lists.field.get', {
    IBLOCK_TYPE_ID: STATUS_LIST_TYPE_ID,
    IBLOCK_CODE: STATUS_LIST_CODE,
  });
  const map: StatusFieldMap = {};
  for (const field of Object.values(fields || {}) as any[]) {
    if (field?.NAME && field?.FIELD_ID && !map[field.NAME]) map[field.NAME] = field.FIELD_ID;
  }
  return map;
}

// Строку 15.11.2026 и прочие локальные форматы Битрикса приводим к ISO:
// фронт не должен зависеть от настроек портала.
export function toIsoDate(value: unknown): string {
  const raw = String(value || '').trim();
  if (!raw) return '';
  // Формат портала разбираем первым: new Date('03.04.2026') в V8 это 4 марта,
  // день и месяц менялись местами у всех дат до 12-го числа.
  const match = raw.match(/^(\d{2})\.(\d{2})\.(\d{4})(?:\s+\d{2}:\d{2}(?::\d{2})?)?$/);
  const parsed = new Date(match ? `${match[3]}-${match[2]}-${match[1]}T00:00:00.000Z` : raw);
  return Number.isNaN(parsed.getTime()) ? '' : parsed.toISOString();
}

// Значение свойства приходит вложенным ({<id>: value}) или плоским.
function propertyValue(fields: Record<string, unknown>, fieldId: string): string {
  if (!fieldId) return '';
  const raw = fields[fieldId];
  if (raw === undefined || raw === null) return '';
  if (typeof raw === 'object') {
    const own = Object.values(raw as Record<string, unknown>)[0];
    return own === undefined || own === null ? '' : String(own);
  }
  return String(raw);
}

// В поле достаточно вставить «example.com/path»: сохраняем абсолютный http(s)-адрес.
// Относительные пути и javascript: здесь не нужны, это ссылки на внешние ресурсы проекта.
export function normalizeProjectLink(value: unknown): string {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (raw.length > 2_000 || /\s/.test(raw)) return '';
  const hasScheme =
    /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) || /^(javascript|data|mailto|tel):/i.test(raw);
  const candidate = hasScheme ? raw : raw.startsWith('//') ? `https:${raw}` : `https://${raw}`;
  try {
    const url = new URL(candidate);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

export function mapStatusElement(
  element: Record<string, unknown>,
  map: StatusFieldMap,
): ProjectStatus | null {
  const fields = (element.fields || element.FIELDS || element) as Record<string, unknown>;
  const projectId =
    propertyValue(fields, map[FIELD_LABELS.project]) || String(fields.NAME ?? '').trim();
  if (!projectId || projectId === '0' || projectId === 'unknown') return null;
  return {
    projectId,
    client: propertyValue(fields, map[FIELD_LABELS.client]),
    status: propertyValue(fields, map[FIELD_LABELS.status]),
    goal: propertyValue(fields, map[FIELD_LABELS.goal]),
    state: propertyValue(fields, map[FIELD_LABELS.state]),
    step: propertyValue(fields, map[FIELD_LABELS.step]),
    stepDeadline: toIsoDate(propertyValue(fields, map[FIELD_LABELS.stepDeadline])),
    risk: propertyValue(fields, map[FIELD_LABELS.risk]),
    ownerId: propertyValue(fields, map[FIELD_LABELS.owner]),
    wiki: normalizeProjectLink(
      propertyValue(fields, map[FIELD_LABELS.wiki]) ||
        propertyValue(fields, map[LEGACY_ONLINE_LABEL]),
    ),
    folder: normalizeProjectLink(propertyValue(fields, map[FIELD_LABELS.folder])),
    chat: normalizeProjectLink(propertyValue(fields, map[FIELD_LABELS.chat])),
    board: normalizeProjectLink(propertyValue(fields, map[FIELD_LABELS.board])),
    updatedAt: new Date().toISOString(),
  };
}

// Элемент списка адресуем стабильным кодом: повторное редактирование не должно
// создавать вторую запись по проекту.
export function elementCode(projectId: string) {
  return `project-${projectId}`;
}

export type StatusPayload = {
  projectId: string;
  client: string;
  status: string;
  goal: string;
  state: string;
  step: string;
  stepDeadline: string;
  risk: string;
  ownerId: string;
  wiki: string;
  folder: string;
  chat: string;
  board: string;
};

export type StatusPatch = Partial<Omit<StatusPayload, 'projectId'>> & { projectId: string };

// Ключ формы — что вводит пользователь. Валидация отсекает неизвестные статусы
// и слишком длинные тексты: отказ лучше ловить до запроса в портал.
export function validateStatusPatch(input: unknown): StatusPatch {
  if (typeof input !== 'object' || input === null) throw new Error('VALIDATION_FAILED');
  const body = input as Record<string, unknown>;
  const projectId = String(body.projectId || '').trim();
  if (!/^\d+$/.test(projectId)) throw new Error('VALIDATION_FAILED');
  const patch: StatusPatch = { projectId };
  const text = (key: keyof StatusPayload, max: number) => {
    const raw = String(body[key] ?? '').trim();
    return raw.length > max ? '' : raw;
  };
  const link = (key: 'wiki' | 'folder' | 'chat' | 'board') => {
    const raw = String(body[key] ?? '').trim();
    const normalized = normalizeProjectLink(raw);
    if (raw && !normalized) throw new Error('VALIDATION_FAILED');
    return normalized;
  };
  if ('client' in body) patch.client = text('client', 200);
  if ('status' in body) {
    const status = text('status', 100);
    patch.status = (STATUS_OPTIONS as readonly string[]).includes(status) ? status : '';
  }
  if ('goal' in body) patch.goal = text('goal', 10_000);
  if ('state' in body) patch.state = text('state', 10_000);
  if ('step' in body) patch.step = text('step', 2_000);
  if ('stepDeadline' in body) patch.stepDeadline = toIsoDate(body.stepDeadline);
  if ('risk' in body) patch.risk = text('risk', 10_000);
  if ('ownerId' in body) patch.ownerId = text('ownerId', 32).replace(/\D/g, '');
  if ('wiki' in body) patch.wiki = link('wiki');
  if ('folder' in body) patch.folder = link('folder');
  if ('chat' in body) patch.chat = link('chat');
  if ('board' in body) patch.board = link('board');
  return patch;
}

export function validateStatusPayload(input: unknown): StatusPayload {
  const patch = validateStatusPatch(input);
  return {
    projectId: patch.projectId,
    client: patch.client || '',
    status: patch.status || '',
    goal: patch.goal || '',
    state: patch.state || '',
    step: patch.step || '',
    stepDeadline: patch.stepDeadline || '',
    risk: patch.risk || '',
    ownerId: patch.ownerId || '',
    wiki: patch.wiki || '',
    folder: patch.folder || '',
    chat: patch.chat || '',
    board: patch.board || '',
  };
}

export function mergeStatusPatch(
  projectId: string,
  patch: StatusPatch,
  current: StatusPayload | null,
): StatusPayload {
  return validateStatusPayload({
    projectId,
    client: patch.client ?? current?.client ?? '',
    status: patch.status ?? current?.status ?? '',
    goal: patch.goal ?? current?.goal ?? '',
    state: patch.state ?? current?.state ?? '',
    step: patch.step ?? current?.step ?? '',
    stepDeadline: patch.stepDeadline ?? current?.stepDeadline ?? '',
    risk: patch.risk ?? current?.risk ?? '',
    ownerId: patch.ownerId ?? current?.ownerId ?? '',
    wiki: patch.wiki ?? current?.wiki ?? '',
    folder: patch.folder ?? current?.folder ?? '',
    chat: patch.chat ?? current?.chat ?? '',
    board: patch.board ?? current?.board ?? '',
  });
}

// Формат даты для списков REST — дд.мм.гггг.
function toPortalDate(iso: string) {
  return iso ? iso.slice(0, 10).split('-').reverse().join('.') : '';
}

export function elementFields(values: StatusPayload, map: StatusFieldMap) {
  return {
    NAME: values.projectId,
    [map[FIELD_LABELS.project]]: values.projectId,
    [map[FIELD_LABELS.client]]: values.client,
    [map[FIELD_LABELS.status]]: values.status,
    [map[FIELD_LABELS.goal]]: values.goal,
    [map[FIELD_LABELS.state]]: values.state,
    [map[FIELD_LABELS.step]]: values.step,
    [map[FIELD_LABELS.stepDeadline]]: toPortalDate(values.stepDeadline),
    [map[FIELD_LABELS.risk]]: values.risk,
    [map[FIELD_LABELS.owner]]: values.ownerId,
    [map[FIELD_LABELS.wiki]]: values.wiki,
    // Значение переехало из «Онлайн» в «Вики»: старое свойство чистим, иначе
    // очистка вики при чтении подтягивала бы прежнюю ссылку обратно.
    ...(map[LEGACY_ONLINE_LABEL] ? { [map[LEGACY_ONLINE_LABEL]]: '' } : {}),
    [map[FIELD_LABELS.folder]]: values.folder,
    [map[FIELD_LABELS.chat]]: values.chat,
    [map[FIELD_LABELS.board]]: values.board,
  };
}

// Список и поля создаются один раз на портал за жизнь процесса: у установленного
// приложения список уже может быть создан руками, лишних вызовов не делаем.
const ensuredLists = new Set<string>();

type BitrixCall = (method: string, params: Record<string, unknown>) => Promise<any>;

// Статусы списков REST: TYPE 'S' строка, 'N' число. USER_TYPE порталом на этой
// установке игнорируется (возвращает false), поэтому дата и ответственный —
// тоже строки: приложение приводить форматы само.
const FIELD_DEFS = [
  { code: 'CLIENT', type: 'S', name: FIELD_LABELS.client },
  { code: 'STATUS', type: 'S', name: FIELD_LABELS.status },
  { code: 'GOAL', type: 'S', name: FIELD_LABELS.goal, rows: true },
  { code: 'STATE', type: 'S', name: FIELD_LABELS.state, rows: true },
  { code: 'STEP', type: 'S', name: FIELD_LABELS.step, rows: true },
  { code: 'STEP_DEADLINE', type: 'S', name: FIELD_LABELS.stepDeadline },
  { code: 'RISK', type: 'S', name: FIELD_LABELS.risk, rows: true },
  { code: 'OWNER', type: 'S', name: FIELD_LABELS.owner },
  { code: 'PROJECT_ID', type: 'N', name: FIELD_LABELS.project },
  { code: 'WIKI', type: 'S', name: FIELD_LABELS.wiki },
  { code: 'FOLDER', type: 'S', name: FIELD_LABELS.folder },
  { code: 'CHAT', type: 'S', name: FIELD_LABELS.chat },
  { code: 'BOARD', type: 'S', name: FIELD_LABELS.board },
];

async function ensureFields(
  call: BitrixCall,
  typeParams: Record<string, unknown>,
  iblockId: string,
): Promise<{ changed: boolean; complete: boolean }> {
  const fieldParams = { ...typeParams, IBLOCK_ID: iblockId, IBLOCK_CODE: STATUS_LIST_CODE };
  const existing = await call('lists.field.get', fieldParams);
  const byName = new Map<string, string>();
  for (const field of Object.values(existing || {}) as any[]) {
    if (field?.NAME) byName.set(String(field.NAME), String(field.FIELD_ID));
  }
  let changed = false;
  for (const def of FIELD_DEFS) {
    if (byName.has(def.name)) continue;
    try {
      // ERROR_SAVE_FIELD в ответе — ложная тревога этой установки: свойство
      // при этом сохраняется. Проверяем не по ответу, а по фактическому
      // набору полей после добавления.
      await call('lists.field.add', {
        ...fieldParams,
        FIELDS: {
          NAME: def.name,
          FIELD_NAME: def.code,
          TYPE: def.type,
          IS_REQUIRED: 'N',
          LIST_COLUMN_SHOW: 'Y',
          ...(def.rows ? { SETTINGS: { ROW_COUNT: 3, COL_COUNT: 40 } } : {}),
        },
      });
      changed = true;
    } catch (error) {
      console.warn(`[project-status] поле ${def.code} не создалось:`, error);
    }
  }
  const verified = await call('lists.field.get', fieldParams);
  const names = new Set(
    Object.values(verified || {}).map((field: any) => String(field?.NAME || '')),
  );
  return { changed, complete: FIELD_DEFS.every((def) => names.has(def.name)) };
}

export async function ensureStatusList(
  call: BitrixCall,
  portalKey = 'default',
): Promise<{ changed: boolean; complete: boolean }> {
  if (ensuredLists.has(portalKey)) return { changed: false, complete: true };
  let changed = false;
  try {
    const typeParams = { IBLOCK_TYPE_ID: STATUS_LIST_TYPE_ID };
    const lists = await call('lists.get', typeParams);
    // У списков REST ключ кода — CODE, на старых порталах встречается IBLOCK_CODE.
    const known = (lists || []).find(
      (item: any) => item?.CODE === STATUS_LIST_CODE || item?.IBLOCK_CODE === STATUS_LIST_CODE,
    );
    let iblockId = known?.ID || known?.IBLOCK_ID;
    if (!iblockId) {
      // Название списка передаётся внутри FIELDS: на верхнем уровне портал
      // отвечает «Required parameter NAME is missing».
      await call('lists.add', {
        ...typeParams,
        IBLOCK_CODE: STATUS_LIST_CODE,
        FIELDS: { NAME: STATUS_LIST_TITLE },
      });
      changed = true;
      const created = await call('lists.get', typeParams);
      const found = (created || []).find(
        (item: any) => item?.CODE === STATUS_LIST_CODE || item?.IBLOCK_CODE === STATUS_LIST_CODE,
      );
      iblockId = found?.ID || found?.IBLOCK_ID;
    }
    if (!iblockId) throw new Error('STATUS_LIST_MISSING');
    const fields = await ensureFields(call, typeParams, String(iblockId));
    changed ||= fields.changed;
    if (!fields.complete) {
      console.warn('[project-status] не все поля списка создались, повторим на следующем запросе');
      return { changed, complete: false };
    }
    ensuredLists.add(portalKey);
    return { changed, complete: true };
  } catch (error) {
    console.warn('[project-status] список статусов не создался:', error);
    return { changed, complete: false };
  }
}
