import { describe, expect, it } from 'vitest';
import {
  FIELD_LABELS,
  buildFieldMap,
  elementCode,
  elementFields,
  ensureStatusList,
  mapStatusElement,
  mergeStatusPatch,
  normalizeProjectLink,
  toIsoDate,
  validateStatusPatch,
  validateStatusPayload,
} from './project-status';

// Карта поля по названию, как её строит buildFieldMap с портала.
const fieldMap = Object.fromEntries(
  Object.values(FIELD_LABELS).map((label) => [label, `PROPERTY_${label.replace(/\s/g, '_')}`]),
) as Record<string, string>;

describe('validateStatusPayload', () => {
  it('принимает корректный payload', () => {
    const values = validateStatusPayload({
      projectId: '10',
      status: 'В работе',
      ownerId: '1',
      stepDeadline: '2026-03-20T00:00:00.000Z',
      goal: 'x'.repeat(10_000),
    });
    expect(values).toMatchObject({
      projectId: '10',
      status: 'В работе',
      ownerId: '1',
    });
  });

  it('отбрасывает неизвестные статусы и нецифровой проект', () => {
    expect(validateStatusPayload({ projectId: '10', status: 'Гадание' }).status).toBe('');
    expect(() => validateStatusPayload({ projectId: 'abc' })).toThrow('VALIDATION_FAILED');
  });

  it('обрезает слишком длинные тексты в пустую строку', () => {
    expect(validateStatusPayload({ projectId: '10', risk: 'x'.repeat(10_001) }).risk).toBe('');
  });

  it('приводит ссылки к абсолютному http(s)-адресу', () => {
    expect(
      validateStatusPayload({
        projectId: '10',
        wiki: 'example.com/wiki',
        folder: '//example.com/folder',
        chat: 'example.com:8080/chat',
      }),
    ).toMatchObject({
      wiki: 'https://example.com/wiki',
      folder: 'https://example.com/folder',
      chat: 'https://example.com:8080/chat',
    });
  });

  it('не принимает опасные и битые ссылки', () => {
    expect(normalizeProjectLink('javascript:alert(1)')).toBe('');
    expect(() => validateStatusPayload({ projectId: '10', wiki: 'javascript:alert(1)' })).toThrow(
      'VALIDATION_FAILED',
    );
    expect(() => validateStatusPayload({ projectId: '10', chat: 'https://' })).toThrow(
      'VALIDATION_FAILED',
    );
  });
});

describe('validateStatusPatch и mergeStatusPatch', () => {
  it('не добавляет отсутствующие поля в частичную правку', () => {
    expect(validateStatusPatch({ projectId: '10', wiki: 'example.com' })).toEqual({
      projectId: '10',
      wiki: 'https://example.com/',
    });
  });

  it('доливает только изменённые поля к актуальной записи Bitrix', () => {
    const current = validateStatusPayload({
      projectId: '10',
      client: 'БСПБ',
      wiki: 'https://example.com/wiki',
      board: 'https://example.com/board',
    });
    const merged = mergeStatusPatch('10', { projectId: '10', status: 'В работе' }, current);
    expect(merged).toMatchObject({
      client: 'БСПБ',
      status: 'В работе',
      wiki: 'https://example.com/wiki',
      board: 'https://example.com/board',
    });
  });

  it('пустая строка в частичной правке очищает поле', () => {
    const current = validateStatusPayload({
      projectId: '10',
      wiki: 'https://example.com/wiki',
    });
    expect(mergeStatusPatch('10', { projectId: '10', wiki: '' }, current).wiki).toBe('');
  });
});

describe('mapStatusElement', () => {
  it('маппит поля элемента списка', () => {
    const status = mapStatusElement(
      {
        PROPERTY_ID_проекта: '10',
        PROPERTY_Клиент: 'БСПБ',
        PROPERTY_Статус: 'Ждёт договора',
        PROPERTY_Срок_шага: '20.11.2026',
        PROPERTY_Вики: 'example.com/wiki',
        PROPERTY_Папка_проекта: 'https://example.com/folder',
      },
      fieldMap,
    );
    expect(status).toMatchObject({
      projectId: '10',
      client: 'БСПБ',
      status: 'Ждёт договора',
      wiki: 'https://example.com/wiki',
      folder: 'https://example.com/folder',
    });
    expect(status?.stepDeadline).toBe('2026-11-20T00:00:00.000Z');
  });

  it('ссылка из старого поля «Онлайн» читается как вики, пока поле не переименовано в портале', () => {
    const legacyMap = { ...fieldMap, Онлайн: 'PROPERTY_Онлайн' };
    const status = mapStatusElement(
      {
        PROPERTY_ID_проекта: '10',
        PROPERTY_Онлайн: 'example.com/legacy',
      },
      legacyMap,
    );
    expect(status?.wiki).toBe('https://example.com/legacy');
  });

  it('элемент без проекта не попадает в сводку', () => {
    expect(mapStatusElement({}, fieldMap) === null).toBe(true);
  });
});

describe('elementCode', () => {
  it('стабильный код по проекту', () => {
    expect(elementCode('10')).toBe('project-10');
  });
});

describe('elementFields', () => {
  it('дата уходит в формате портала', () => {
    const values = validateStatusPayload({
      projectId: '10',
      stepDeadline: '2026-11-20T00:00:00.000Z',
      wiki: 'example.com/wiki',
      board: 'example.com/board',
    });
    const fields = elementFields(values, { ...fieldMap, Онлайн: 'PROPERTY_Онлайн' });
    expect(fields[fieldMap['Срок шага']]).toBe('20.11.2026');
    expect(fields[fieldMap['Вики']]).toBe('https://example.com/wiki');
    expect(fields[fieldMap['Борда проекта']]).toBe('https://example.com/board');
    // Старое поле чистится при записи: иначе очистка вики воскрешала бы старую ссылку.
    expect(fields['PROPERTY_Онлайн']).toBe('');
  });
});

describe('toIsoDate', () => {
  it('читает дд.мм.гггг как день и месяц, а не наоборот', () => {
    expect(toIsoDate('03.04.2026')).toBe('2026-04-03T00:00:00.000Z');
    expect(toIsoDate('20.03.2026 10:00:00')).toBe('2026-03-20T00:00:00.000Z');
    expect(toIsoDate('2026-03-20')).toBe('2026-03-20T00:00:00.000Z');
    expect(toIsoDate('ерунда')).toBe('');
  });
});

describe('buildFieldMap', () => {
  it('передаёт код списка: без него портал не отдаёт поля', async () => {
    const calls: Record<string, unknown>[] = [];
    const map = await buildFieldMap(async (_method, params) => {
      calls.push(params);
      return { PROPERTY_1: { NAME: 'Клиент', FIELD_ID: 'PROPERTY_1' } };
    });
    expect(calls[0]).toMatchObject({ IBLOCK_CODE: 'project_status' });
    expect(map).toEqual({ Клиент: 'PROPERTY_1' });
  });
});

describe('ensureStatusList', () => {
  it('добавляет поля ссылок и проверяет каждый портал отдельно', async () => {
    const added: string[] = [];
    const fields: Record<string, { NAME: string; FIELD_ID: string }> = {};
    let listReads = 0;
    const call = async (method: string, params: Record<string, unknown>) => {
      if (method === 'lists.get') {
        listReads += 1;
        return [{ ID: '1', CODE: 'project_status' }];
      }
      if (method === 'lists.field.get') return fields;
      if (method === 'lists.field.add') {
        const values = params.FIELDS as Record<string, string>;
        added.push(values.FIELD_NAME);
        fields[values.FIELD_NAME] = { NAME: values.NAME, FIELD_ID: values.FIELD_NAME };
        return true;
      }
      throw new Error(`Unexpected method ${method}`);
    };
    await ensureStatusList(call, 'portal-a');
    await ensureStatusList(call, 'portal-b');
    expect(added).toEqual(expect.arrayContaining(['WIKI', 'FOLDER', 'CHAT', 'BOARD']));
    expect(listReads).toBe(2);
  });
});
