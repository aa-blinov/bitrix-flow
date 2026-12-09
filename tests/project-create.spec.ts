import { test, expect } from './fixtures';

test('новый проект виден сразу, не дожидаясь обновления справочника', async ({ page }) => {
  const name = `Проект ${Date.now()}`;
  let releaseRefresh!: () => void;
  const refreshGate = new Promise<void>((resolve) => (releaseRefresh = resolve));
  await page.route('**/api/bitrix/sonet_group.create', (route) =>
    route.fulfill({ json: { result: { ID: '9999' } } }),
  );
  await page.route('**/api/dashboard?force=1&projectId=*', async (route) => {
    await refreshGate;
    await route.fulfill({
      json: {
        projects: [{ id: '9999', name, description: '', membersCount: 1, isArchived: false }],
        users: [],
        hiddenUsers: [],
        currentUser: { id: '1', name: 'Анна Кузнецова' },
      },
    });
  });

  await page.goto('/delivery');
  await expect(page.getByRole('heading', { name: 'Delivery Board', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Создать проект', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Новый проект' });
  await dialog.getByLabel('Название проекта').fill(name);
  await dialog.getByRole('button', { name: 'Создать проект', exact: true }).click();

  await expect(dialog).toBeHidden();
  await expect(page.getByRole('link', { name, exact: true })).toBeVisible({ timeout: 2000 });
  releaseRefresh();
});
