import { describe, expect, it } from 'vitest';
import { withUniqueGroupLabels } from './group-labels';

describe('подписи групп', () => {
  it('нумерует только совпавшие подписи', () => {
    // Реальный случай: Александр Блинов #9 и служебная #15 называются одинаково.
    expect(
      withUniqueGroupLabels([
        { key: '9', label: 'Александр Блинов' },
        { key: '15', label: 'Александр Блинов' },
        { key: '2', label: 'Дмитрий Соколов' },
      ]).map((group) => group.label),
    ).toEqual(['Александр Блинов #9', 'Александр Блинов #15', 'Дмитрий Соколов']);
  });

  it('для фазы оставляет номер фазы, а не проекта', () => {
    expect(
      withUniqueGroupLabels([
        { key: '10|100', label: 'Разработка API v2 · Фаза' },
        { key: '10|101', label: 'Разработка API v2 · Фаза' },
      ]).map((group) => group.label),
    ).toEqual(['Разработка API v2 · Фаза #100', 'Разработка API v2 · Фаза #101']);
  });

  it('не трогает уникальные подписи', () => {
    const groups = [{ key: '10', label: 'Маркетинг' }];
    expect(withUniqueGroupLabels(groups)).toEqual(groups);
  });
});
