import { test } from './fixtures';
test('modal first open', async ({ page }) => {
  await page.goto('/all-tasks');
  await page.getByText('Перевести справочники на GraphQL').first().waitFor();
  await page.route('**/_next/static/chunks/**', async (route) => {
    await new Promise((r) => setTimeout(r, 1200));
    await route.continue();
  });
  await page.getByText('Перевести справочники на GraphQL').first().click();
  const marks: string[] = [];
  for (let i = 0; i < 10; i += 1) {
    await page.waitForTimeout(250);
    marks.push(
      `${i}:d${await page.getByRole('dialog').count()}/l${await page.locator('[role="status"]').filter({ hasText: 'Загрузка' }).count()}/t${await page.getByText('Перевести справочники на GraphQL').count()}`,
    );
  }
  console.log('MARKS', marks.join(' '));
});
