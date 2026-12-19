import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockCustomer, createMockInventoryItem, createMockVehicleStockRow } from './utils/mock-factories';
import { mockCursorList } from './utils/cursor-list-mock';
import { E2E_SCOPE_CONTEXT } from './utils/scope-context-handshake';
import { DE_COMMON } from './helpers/de-common';
import { DE_VEHICLE_STOCK } from './helpers/de-vehicle-stock';

/** AUT-1242: a failed scope handshake shows the list error state with retry instead of an endless skeleton. */
async function openCustomersWithFailingHandshake(page: Page, failureStatus = 503) {
  return openListWithFailingHandshake(page, failureStatus, {
    entity: 'Kunden',
    route: '/customers',
    path: '/api/customers',
    rows: [createMockCustomer({ id: 'cust-1', first_name: 'Klaus', last_name: 'Kombi' })],
  });
}

type ListTarget = { entity: string; route: string; path: string; rows: { id: string }[] };

async function openListWithFailingHandshake(page: Page, failureStatus: number, target: ListTarget) {
  await mockCursorList(page, { path: target.path, rows: target.rows });
  const state = { healthy: false };
  await page.unroute(/\/api\/auth\/scope-context(\?.*)?$/);
  await page.route(/\/api\/auth\/scope-context(\?.*)?$/, async (route) => {
    if (!state.healthy) {
      await route.fulfill({ status: failureStatus, contentType: 'application/json', body: '{}' });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(E2E_SCOPE_CONTEXT) });
  });
  await new AutoCorePage(page, target.entity).navigate(target.route);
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

/** AUT-2230: after "Erneut laden" the recovered list logs no console error and throws no page error. */
const RECOVERY_TARGETS: (ListTarget & { rowText: string })[] = [
  {
    entity: 'Kunden',
    route: '/customers',
    path: '/api/customers',
    rows: [createMockCustomer({ id: 'cust-1', first_name: 'Klaus', last_name: 'Kombi' })],
    rowText: 'Kombi',
  },
  {
    entity: DE_VEHICLE_STOCK.stockList.addVehicle,
    route: '/vehicle-stock',
    path: '/api/vehicle-stock',
    rows: [createMockVehicleStockRow({ id: 'stock-1', make: 'Marke00' })],
    rowText: 'Marke00',
  },
  {
    entity: 'Artikel',
    route: '/inventory',
    path: '/api/inventory',
    rows: [createMockInventoryItem({ id: '00000000-0000-4000-8000-000000000001', name: 'Bremsscheibe Vorne' })],
    rowText: 'Bremsscheibe Vorne',
  },
];

for (const target of RECOVERY_TARGETS) {
  for (const status of [401, 403, 500, 503]) {
    test(`WHEN scope-context answers ${status} on ${target.route} and retry succeeds THEN the rows load without console or page errors`, async ({
      page,
    }, testInfo) => {
      const problems: string[] = [];
      page.on('console', (message) => {
        // "Failed to load resource" lines come from calls this spec does not mock (the preview server has no backend).
        if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(message.text());
      });
      page.on('pageerror', (error) => problems.push(error.message));
      const state = await openListWithFailingHandshake(page, status, target);
      const alert = page.getByRole('alert').filter({ hasText: DE_COMMON.dataTable.loading.scopeFailed });
      await expect(alert).toBeVisible({ timeout: 10_000 });

      // The failed handshake itself logs its HTTP error; only what the recovery adds is under test.
      problems.length = 0;
      state.healthy = true;
      await alert.getByRole('button', { name: DE_COMMON.dataTable.loading.retry }).click();
      await expect(page.getByText(target.rowText).first()).toBeVisible();
      await expect(alert).toBeHidden();
      expect(problems).toEqual([]);
      await testInfo.attach(`scope-handshake-${target.route.slice(1)}-${status}-recovered`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  }
}
