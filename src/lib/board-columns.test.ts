import { describe, expect, it } from 'vitest';
import { parseBoardColumns } from './board-columns';

describe('parseBoardColumns', () => {
  it('принимает колонки фаз и колонку остальных фаз', () => {
    expect(
      parseBoardColumns(
        JSON.stringify([
          { id: '100', stageId: '100,0' },
          { id: '__rest__', excludeStageIds: '100,101' },
        ]),
      ),
    ).toEqual([
      { id: '100', stageId: '100,0' },
      { id: '__rest__', excludeStageIds: '100,101' },
    ]);
  });

  it('отбрасывает битый JSON и слишком длинный список', () => {
    expect(parseBoardColumns('{')).toEqual([]);
    expect(
      parseBoardColumns(
        JSON.stringify(Array.from({ length: 21 }, (_, i) => ({ id: `${i}`, stageId: '1' }))),
      ),
    ).toEqual([]);
  });

  it('не пропускает опасные id и пустые колонки', () => {
    expect(parseBoardColumns(JSON.stringify([{ id: 'bad.id', stageId: '1' }]))).toEqual([]);
    expect(parseBoardColumns(JSON.stringify([{ id: '100' }]))).toEqual([]);
    expect(parseBoardColumns(JSON.stringify([{ id: '100', stageId: '1;drop' }]))).toEqual([]);
  });

  it('не принимает повторяющиеся id', () => {
    expect(
      parseBoardColumns(
        JSON.stringify([
          { id: '100', stageId: '1' },
          { id: '100', stageId: '2' },
        ]),
      ),
    ).toEqual([]);
  });
});
