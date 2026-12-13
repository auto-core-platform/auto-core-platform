import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockCustomer } from './utils/mock-factories';
import { mockCursorList } from './utils/cursor-list-mock';
import { E2E_SCOPE_CONTEXT } from './utils/scope-context-handshake';
import { DE_COMMON } from './helpers/de-common';

/** AUT-1242: a failed scope handshake shows the list error state with retry instead of an endless skeleton. */
async function openCustomersWithFailingHandshake(page: Page, failureStatus = 503) {
  await mockCursorList(page, {
    path: '/api/customers',
    rows: [createMockCustomer({ id: 'cust-1', first_name: 'Klaus', last_name: 'Kombi' })],
  });
  const state = { healthy: false };
  await page.unroute(/\/api\/auth\/scope-context(\?.*)?$/);
  await page.route(/\/api\/auth\/scope-context(\?.*)?$/, async (route) => {
    if (!state.healthy) {
      await route.fulfill({ status: failureStatus, contentType: 'application/json', body: '{}' });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(E2E_SCOPE_CONTEXT) });
  });
  await new AutoCorePage(page, 'Kunden').navigate('/customers');
  return state;
}

for (const viewport of [
  { name: 'de-1280', width: 1280, height: 800 },
  { name: 'de-375', width: 375, height: 812 },
]) {
  test.describe(`Scope handshake failure on /customers (${viewport.name})`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('WHEN scope-context answers 503 THEN the list shows the error within 10 s and retry loads the rows', async ({
      page,
    }, testInfo) => {
      const state = await openCustomersWithFailingHandshake(page);

      const alert = page.getByRole('alert').filter({ hasText: DE_COMMON.dataTable.loading.scopeFailed });
      await expect(alert).toBeVisible({ timeout: 10_000 });
      await expect(page.getByRole('button', { name: DE_COMMON.dataTable.refreshList })).toBeHidden();
      await testInfo.attach(`scope-handshake-failed-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      const retry = alert.getByRole('button', { name: DE_COMMON.dataTable.loading.retry });
      const box = await retry.boundingBox();
      if (viewport.width < 768) expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);

      state.healthy = true;
      await retry.click();
      await expect(page.getByText('Kombi').first()).toBeVisible();
      await expect(alert).toBeHidden();
      await testInfo.attach(`scope-handshake-retry-loaded-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });
}

/** AUT-2230: recovering from a failed handshake raises no console error (React setState-in-render warning). */
for (const status of [401, 403, 500, 503]) {
  test(`WHEN scope-context answers ${status} and retry succeeds THEN no console error is logged`, async ({ page }, testInfo) => {
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    const state = await openCustomersWithFailingHandshake(page, status);
    const alert = page.getByRole('alert').filter({ hasText: DE_COMMON.dataTable.loading.scopeFailed });
    await expect(alert).toBeVisible({ timeout: 10_000 });

    state.healthy = true;
    await alert.getByRole('button', { name: DE_COMMON.dataTable.loading.retry }).click();
    await expect(page.getByText('Kombi').first()).toBeVisible();
    expect(consoleErrors.filter((text) => text.includes('Cannot update a component'))).toEqual([]);
    await testInfo.attach(`scope-handshake-${status}-recovered-no-console-error`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
}
