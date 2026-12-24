'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { fetchProjectStages } from '@/lib/bitrix24';
import type { Bx24Stage } from '@/lib/bitrix24';

const TTL_MS = 10 * 60 * 1000;
const EMPTY_STAGES: Bx24Stage[] = [];
const cache = new Map<string, { stages: Bx24Stage[]; expires: number }>();
const inflight = new Map<string, Promise<Bx24Stage[]>>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function loadProjectStagesCached(projectId: string): Promise<Bx24Stage[]> {
  const existing = cache.get(projectId);
  if (existing && existing.expires > Date.now()) return Promise.resolve(existing.stages);
  const running = inflight.get(projectId);
  if (running) return running;
  const job = fetchProjectStages(projectId)
    .then((list) => {
      // Пустой ответ чаще означает сбой запроса (fetchProjectStages гасит ошибку):
      // кэшируем его ненадолго, чтобы повторная попытка была недалеко.
      cache.set(projectId, {
        stages: list,
        expires: Date.now() + (list.length ? TTL_MS : 30_000),
      });
      listeners.forEach((listener) => listener());
      return list;
    })
    .catch(() => [])
    .finally(() => {
      inflight.delete(projectId);
    });
  inflight.set(projectId, job);
  return job;
}

/**
 * Стадии конкретного проекта для инлайн-контролов вне канбана. Глобальный `stages`
 * в zustand принадлежит последнему открытому канбану и в списках пуст или чужой,
 * из-за чего селект фазы показывал «Без фазы» у задач с реальной фазой.
 */
export default function useProjectStagesList(
  projectId: string | number | undefined | null,
): Bx24Stage[] {
  const id = projectId === undefined || projectId === null ? '' : String(projectId);
  const stages = useSyncExternalStore(
    subscribe,
    () => (id ? cache.get(id)?.stages || EMPTY_STAGES : EMPTY_STAGES),
    () => EMPTY_STAGES,
  );
  useEffect(() => {
    if (!id || id === '0') return;
    void loadProjectStagesCached(id);
  }, [id]);
  return id ? stages : EMPTY_STAGES;
}
