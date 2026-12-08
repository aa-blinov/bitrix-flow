import { DISCOVERY_STAGES, type DiscoveryStatus } from './discovery-shared';

export type BoardColumn = {
  id: string;
  stageId?: string;
  excludeStageIds?: string;
  discoveryStage?: DiscoveryStatus;
  includeDiscoveryConflicts?: boolean;
};

const COLUMN_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const STAGE_IDS = /^[a-zA-Z0-9_,-]{1,200}$/;

// Колонки приходят из браузера одним JSON-параметром. Пустые и дублирующиеся id
// ломают ответ, поэтому фильтр собираем заново, а не доверяем форме входа.
export function parseBoardColumns(raw: string | null): BoardColumn[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value) || value.length === 0 || value.length > 20) return [];
    const columns: BoardColumn[] = [];
    const ids = new Set<string>();
    for (const item of value) {
      if (!item || typeof item !== 'object') return [];
      const row = item as Record<string, unknown>;
      if (typeof row.id !== 'string' || !COLUMN_ID.test(row.id) || ids.has(row.id)) return [];
      const stageId = typeof row.stageId === 'string' ? row.stageId.trim() : '';
      const excludeStageIds =
        typeof row.excludeStageIds === 'string' ? row.excludeStageIds.trim() : '';
      const discoveryStage = DISCOVERY_STAGES.find((stage) => stage.id === row.discoveryStage)?.id;
      const includeDiscoveryConflicts = row.includeDiscoveryConflicts === true;
      const variants = [stageId, excludeStageIds, discoveryStage].filter(Boolean).length;
      if (includeDiscoveryConflicts) {
        if (discoveryStage ? variants !== 1 || discoveryStage !== 'initiative' : variants !== 0)
          return [];
      } else if (variants !== 1) return [];
      if (stageId && !STAGE_IDS.test(stageId)) return [];
      if (excludeStageIds && !STAGE_IDS.test(excludeStageIds)) return [];
      ids.add(row.id);
      columns.push({
        id: row.id,
        ...(stageId ? { stageId } : {}),
        ...(excludeStageIds ? { excludeStageIds } : {}),
        ...(discoveryStage ? { discoveryStage } : {}),
        ...(includeDiscoveryConflicts ? { includeDiscoveryConflicts } : {}),
      });
    }
    return columns;
  } catch {
    return [];
  }
}
