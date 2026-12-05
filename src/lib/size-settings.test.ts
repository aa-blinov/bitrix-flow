import { describe, expect, it } from 'vitest';
import { normalizeSizeHours } from './size-settings';
import { SIZE_HOURS } from './sprint-shared';

describe('часы размеров из настроек', () => {
  it('принимает полную карту', () => {
    expect(normalizeSizeHours({ hours: { XXS: 1, XS: 2, S: 6, M: 12, L: 24 } })).toEqual({
      XXS: 1,
      XS: 2,
      S: 6,
      M: 12,
      L: 24,
    });
  });

  it('недостающие размеры берёт по умолчанию', () => {
    expect(normalizeSizeHours({ hours: { M: 12 } })).toEqual({ ...SIZE_HOURS, M: 12 });
  });

  it('без размеров ничего не сохраняет', () => {
    expect(normalizeSizeHours({ hours: {} })).toBeNull();
    expect(normalizeSizeHours(null)).toBeNull();
  });

  it('отклоняет мусор в часах, а не записывает ноль', () => {
    expect(normalizeSizeHours({ hours: { M: 0 } })).toBeNull();
    expect(normalizeSizeHours({ hours: { M: -2 } })).toBeNull();
    expect(normalizeSizeHours({ hours: { M: 'много' } })).toBeNull();
    expect(normalizeSizeHours({ hours: { M: 500 } })).toBeNull();
  });
});
