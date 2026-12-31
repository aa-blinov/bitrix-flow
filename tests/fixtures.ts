// Тест ходит в сервер и базу своего потока: parallelIndex не выходит за число
// потоков и сохраняется, когда упавший поток перезапускается.
import { test as base, expect, type Page } from '@playwright/test';
import { dbName, serverUrl, statePath } from './workers';

export const test = base.extend<{ testDb: string }>({
  baseURL: async ({}, provide, testInfo) => provide(serverUrl(testInfo.parallelIndex)),
  storageState: async ({}, provide, testInfo) => provide(statePath(testInfo.parallelIndex)),
  // Меню предзагружает два десятка соседних экранов на каждом открытии: для теста это лишняя
  // работа сервера и секунда ожидания тишины. Отвечаем на предзагрузку отказом прямо в
  // браузере (переход тогда грузит экран сам) и заодно считаем незавершённые запросы.
  context: async ({ context }, provide) => {
    await context.addInitScript(() => {
      const net = { pending: 0, last: 0 };
      (window as unknown as { __net: typeof net }).__net = net;
      const original = window.fetch;
      window.fetch = (input, init) => {
        const headers = new Headers(
          init?.headers ?? (input instanceof Request ? input.headers : undefined),
        );
        if (headers.has('next-router-prefetch'))
          return Promise.resolve(new Response(null, { status: 404 }));
        net.pending += 1;
        return original(input, init).finally(() => {
          net.pending -= 1;
          net.last = performance.now();
        });
      };
    });
    await provide(context);
  },
  testDb: async ({}, provide, testInfo) => provide(dbName(testInfo.parallelIndex)),
});

/**
 * Ждём, пока экран догрузит данные: запросы завершились и новых нет 150 мс. Обычному тесту
 * хватает: дальше повторяется сам `expect`. Снимок сравнивается один раз, как только картинка
 * замерла, поэтому перед ним (`snapshot`) тишина длиннее и ждём ещё и скелетоны.
 */
export async function settle(page: Page, { snapshot = false } = {}) {
  await page
    .waitForFunction(
      (ms) => {
        const { pending, last } = (
          window as unknown as { __net: { pending: number; last: number } }
        ).__net;
        // Без единого запроса ждём недолго: значит, экрану грузить нечего.
        return (
          document.readyState === 'complete' &&
          pending === 0 &&
          performance.now() - (last || 1000) > ms
        );
      },
      snapshot ? 500 : 150,
      { timeout: 20_000 },
    )
    .catch(() => {});
  const loading = page.getByText('Загрузка…');
  await expect(snapshot ? loading.or(page.locator('.animate-pulse')) : loading)
    .toHaveCount(0, { timeout: 20_000 })
    .catch(() => {});
}

/** Конечные анимации доиграли: мерить и щупать панель на полпути нельзя. Крутилки не в счёт. */
export async function animationsDone(page: Page) {
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        (animation) =>
          animation.playState !== 'running' ||
          animation.effect?.getTiming().iterations === Infinity,
      ),
  );
}

export { expect } from '@playwright/test';
export type { Locator, Page } from '@playwright/test';
