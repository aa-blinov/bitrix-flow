import { bitrixTaskTags } from './task-tags';
import { isSprintService, isSprintServiceGroup, isSprintSystemTag } from './sprint-shared';
import { isReleaseService, isReleaseServiceGroup, isReleaseSystemTag } from './release-shared';

// Служебные задачи спринтов и релизов живут в Bitrix, но не являются работой
// проекта. Общие списки, отчёты и классы часов должны скрывать их одним правилом.
export const isServiceTask = (tags: string[]) => isSprintService(tags) || isReleaseService(tags);
export const isServiceGroup = (group: Record<string, unknown> | null | undefined) =>
  isSprintServiceGroup(group) || isReleaseServiceGroup(group);
export const isServiceSystemTag = (tag: string) =>
  isSprintSystemTag(tag) || isReleaseSystemTag(tag);

export class ServiceTaskError extends Error {
  portalCode: string;
  status: number;
  details?: Record<string, unknown>;

  constructor(code: string, message: string, status = 409, details?: Record<string, unknown>) {
    super(message);
    this.portalCode = code;
    this.status = status;
    this.details = details;
  }
}

type ServiceCall = (method: string, params?: Record<string, unknown>) => Promise<any>;

async function readServiceTask(call: ServiceCall, taskId: string) {
  const [full, tagged] = await Promise.all([
    call('tasks.task.get', { taskId: Number(taskId) }),
    call('tasks.task.get', { taskId: Number(taskId), 'select[0]': 'ID', 'select[1]': 'TAGS' }),
  ]);
  const task = full?.task ?? full;
  const selected = tagged?.task ?? tagged;
  if (!task) throw new ServiceTaskError('TASK_NOT_FOUND', `Задача ${taskId} не найдена`, 404);
  return {
    task: task as Record<string, any>,
    tags: bitrixTaskTags(selected?.tags ?? selected?.TAGS ?? task.tags ?? task.TAGS),
  };
}

const projectIdOf = (task: Record<string, any>) =>
  String(task.group?.id || task.groupId || task.GROUP_ID || '0');

export async function assertServiceTaskNotDeleted(call: ServiceCall, taskId: string) {
  const { tags } = await readServiceTask(call, taskId);
  if (isServiceTask(tags))
    throw new ServiceTaskError(
      'SERVICE_TASK_DELETE',
      'Служебную задачу спринта или релиза нельзя удалять обычным действием',
    );
}

export async function assertServiceTaskUpdateAllowed(
  call: ServiceCall,
  taskId: string,
  admin: boolean,
) {
  const { tags } = await readServiceTask(call, taskId);
  if (isServiceTask(tags) && !admin)
    throw new ServiceTaskError(
      'SERVICE_TASK_UPDATE_FORBIDDEN',
      'Служебную задачу спринта или релиза может менять только администратор',
      403,
    );
}

export async function assertServiceTaskStatusNotChanged(call: ServiceCall, taskId: string) {
  const { tags } = await readServiceTask(call, taskId);
  if (isServiceTask(tags))
    throw new ServiceTaskError(
      'SERVICE_TASK_STATUS_CHANGE',
      'Статус служебной задачи меняется только в разделе спринтов или релизов',
    );
}

export async function assertServiceTaskProjectChange(
  call: ServiceCall,
  taskId: string,
  nextProjectId: string,
) {
  const { task, tags } = await readServiceTask(call, taskId);
  if (isServiceTask(tags) && projectIdOf(task) !== String(nextProjectId))
    throw new ServiceTaskError(
      'SERVICE_TASK_PROJECT_CHANGE',
      'Служебную задачу спринта или релиза нельзя переносить в другой проект',
      409,
      { taskId, fromProjectId: projectIdOf(task), toProjectId: String(nextProjectId) },
    );
}

export async function assertServiceTaskTagUpdate(
  call: ServiceCall,
  taskId: string,
  nextTags: string[],
) {
  const { tags } = await readServiceTask(call, taskId);
  if (isServiceTask(tags) || isServiceTask(nextTags))
    throw new ServiceTaskError(
      'SERVICE_TASK_TAG_UPDATE',
      'Теги служебной задачи меняются только в разделе спринтов или релизов',
    );
}

export function assertNoServiceTaskCreate(tags: string[], admin: boolean) {
  if (!admin && isServiceTask(tags))
    throw new ServiceTaskError(
      'SERVICE_TASK_CREATE_FORBIDDEN',
      'Служебную задачу спринта или релиза может создавать только администратор',
      403,
    );
}
