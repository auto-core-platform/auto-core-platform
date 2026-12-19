import { test, expect, type Page } from '@playwright/test';
import { inventoryHistoryPage } from './helpers/inventory-history-page'
import { DE_INVENTORY } from './helpers/de-inventory';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockInventoryItem } from './utils/mock-factories';
import { pageOverflow } from './utils/phone-layout';
import { trackErrors } from './utils/track-errors';

const ITEM_ID = '01ec0ef3-e21d-5f3f-ad0d-59ff427c06a5';
const text = DE_INVENTORY.stockByLocation;
const move = DE_INVENTORY.moveStock;
const item = createMockInventoryItem({ id: ITEM_ID, sku: 'OF-1007-MAH', name: 'Ölfilter', quantity_available: 13 });

const rows = [
  { location_id: 'bin-a', location_code: 'WH-VIE-01-A01', location_name: 'A01', quantity_on_hand: 3, quantity_reserved: 1, last_movement_at: '2026-11-21T10:00:00.000Z' },
  { location_id: 'bin-b', location_code: 'WH-VIE-01-A02', location_name: 'A02', quantity_on_hand: 10, quantity_reserved: 0, last_movement_at: null },
];

async function openDetail(page: Page, stock: { status: number; body: unknown }, role = 'ADMIN') {
  await page.addInitScript((activeRole) => window.localStorage.setItem('e2e-active-role', activeRole), role);
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
    route.fulfill({
      json: { user: { id: 'u1', email: 'user@example.invalid' }, tenant: { id: 't1', name: 'Demo' }, activeRole: role },
    }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}`), (route) =>
    route.fulfill({ json: { ...item, cost_price: 4.5 } }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/history`), (route) => route.fulfill({ json: inventoryHistoryPage([]) }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-by-location`), (route) =>
    route.fulfill({ status: stock.status, json: stock.body }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
    route.fulfill({
      json: [
        { id: 'bin-a', name: 'A01', code: 'WH-VIE-01-A01', type: 'bin' },
        { id: 'bin-b', name: 'A02', code: 'WH-VIE-01-A02', type: 'bin' },
      ],
    }),
  );
  await page.goto(`/inventory/${ITEM_ID}/ledger?sku=${encodeURIComponent(item.sku)}`);
}

for (const viewport of [
  { name: '375', width: 375, height: 812 },
  { name: '768', width: 768, height: 1024 },
]) {
  test.describe(`Bestand je Lagerplatz at ${viewport.name}px`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('WHEN the detail opens THEN every bin with stock is listed and Umlagern preselects the source bin', async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await openDetail(page, { status: 200, body: rows });
      const card = page.getByTestId('inventory-stock-by-location');
      await expect(card.getByText('WH-VIE-01-A01')).toBeVisible();
      await expect(card.getByText('WH-VIE-01-A02')).toBeVisible();
      await expect(card.getByText('10 Stk.', { exact: true })).toBeVisible();
      expect(await pageOverflow(page)).toBe(0);
      await testInfo.attach(`stock-by-location-list-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });

      const button = card.getByRole('button', { name: text.moveAria.replace('{{location}}', 'A02') });
      const box = await button.boundingBox();
      const cardBox = await card.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(box!.x).toBeGreaterThanOrEqual(cardBox!.x);
      expect(box!.x + box!.width).toBeLessThanOrEqual(cardBox!.x + cardBox!.width);
      await expect(button).toHaveText(move.action);
      await button.click();
      const dialog = page.getByRole('dialog', { name: move.title });
      await expect(dialog.getByRole('combobox', { name: move.from })).toContainText('A02');
      await testInfo.attach(`stock-by-location-move-prefilled-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });
      expect(errors.filter((entry) => entry.startsWith('pageerror') || entry.includes('stock-by-location'))).toEqual([]);
    });

    test('EMPTY: WHEN no bin holds stock THEN the empty text shows', async ({ page }, testInfo) => {
      await openDetail(page, { status: 200, body: [] });
      await expect(page.getByText(text.empty)).toBeVisible();
      await testInfo.attach(`stock-by-location-empty-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });
    });

    test('ERROR: WHEN the request fails THEN the card shows the failure', async ({ page }, testInfo) => {
      await openDetail(page, { status: 500, body: { statusCode: 500, message: 'x' } });
      await expect(page.getByTestId('inventory-stock-by-location').getByRole('alert')).toHaveText(text.failed);
      await testInfo.attach(`stock-by-location-error-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  });
}

test.describe('Bestand je Lagerplatz role gating', () => {
  test.use({ viewport: { width: 768, height: 1024 } });

  test('WHEN the role lacks stock.move THEN bins show without Umlagern', async ({ page }, testInfo) => {
    await openDetail(page, { status: 200, body: rows }, 'DEMO');
    const card = page.getByTestId('inventory-stock-by-location');
    await expect(card.getByText('WH-VIE-01-A01')).toBeVisible();
    await expect(card.getByRole('button', { name: /Umlagern ab/ })).toHaveCount(0);
    await testInfo.attach('stock-by-location-no-move-permission-de-768', { body: await page.screenshot(), contentType: 'image/png' });
  });
});
