import { mapStage, type Bx24Stage } from '@/lib/bitrix24';
import { stagesCacheGet, stagesCacheSet } from '@/lib/mongo';
import { bx24OAuth } from '@/lib/oauth-client';
import { isMockEnabled, mockHandle } from '@/lib/mock-b24';

// Серверный вариант для bootstrap доски: клиенту не нужен отдельный круг
// к /api/bitrix/task.stages.get перед загрузкой колонок.
export async function fetchProjectStagesServer(
  memberId: string,
  entityId: string,
): Promise<Bx24Stage[]> {
  const cached = await stagesCacheGet(entityId);
  if (cached) return cached.map(mapStage).sort((a, b) => a.sort - b.sort);
  const result = isMockEnabled()
    ? mockHandle('task.stages.get', { entityId })
    : await bx24OAuth(memberId, 'task.stages.get', { entityId }, { parallel: true });
  const raw = Object.values(result || {}) as any[];
  await stagesCacheSet(entityId, raw);
  return raw.map(mapStage).sort((a, b) => a.sort - b.sort);
}
