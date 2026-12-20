import { test, expect } from '@playwright/test';
import { inventoryHistoryPage } from './helpers/inventory-history-page';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_INVENTORY } from './helpers/de-inventory';
import { mockCursorList } from './utils/cursor-list-mock';
import { createMockInventoryItem } from './utils/mock-factories';
import { mockInventoryPageChrome } from './utils/inventory-chrome-mock';
import { trackErrors } from './utils/track-errors';

const ITEM_ID = '5ad848f8-cc70-5887-a187-da4baaa6cccf';
const item = createMockInventoryItem({ id: ITEM_ID, sku: 'OF-1013-CON', name: 'Oelfilter', status: 'IN_STOCK', quantity_available: 11 });
const dialog = DE_INVENTORY.dialogs.adjustStock;

const locations = [
  { id: 'wh-parts', name: 'Teilelager', code: 'WH-VIE-01', type: 'warehouse', parent_id: null },
  { id: 'b-1', name: 'Regal A, Fach 01', code: 'WH-VIE-01-BIN-01', type: 'bin', parent_id: 'wh-parts' },
];

for (const viewport of [
  { name: '1280', width: 1280, height: 800 },
  { name: '375', width: 375, height: 700 },
]) {
  test.describe(`Korrektur unter die reservierte Menge at ${viewport.name}px (AUT-3123)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('WHEN 13 on hand and 2 reserved are counted as 0 THEN the dialog shows Reserviert and links the order', async ({ page }, testInfo) => {
      const errors = trackErrors(page, { status: 400, urlSuffix: `/api/inventory/${ITEM_ID}/adjust` });
      await mockInventoryPageChrome(page);
      await mockCursorList(page, { path: '/api/inventory', rows: [item] });
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: locations }));
      await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}`), (route) => route.fulfill({ json: { ...item, cost_price: 4.5 } }));
      await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-by-location`), (route) =>
        route.fulfill({
          json: [{ location_id: 'b-1', location_code: 'WH-VIE-01-BIN-01', location_name: 'Regal A, Fach 01', quantity_on_hand: 13, quantity_reserved: 2, last_movement_at: null }],
        }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-other-sites`), (route) => route.fulfill({ json: [] }));
      await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/adjustment-valuation`), (route) =>
        route.fulfill({ json: { unitCost: '4.5000', valueSource: 'AVG', quantityOnHand: '13', canOverrideValue: false } }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/history`), (route) =>
        route.fulfill({ json: inventoryHistoryPage([]) }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/adjust`), (route) =>
        route.fulfill({
          status: 400,
          json: {
            statusCode: 400,
            code: 'STOCK_ADJUST_BELOW_RESERVED',
            message: 'Adjustment would take the bin below its reserved quantity.',
            locationName: 'Regal A, Fach 01',
            reserved: '2',
            orderNumbers: 'WO-1001',
            orderIds: 'wo-1',
          },
        }),
      );
      await page.goto(`/inventory/${ITEM_ID}/ledger?sku=${encodeURIComponent(item.sku)}`);
      await page.waitForLoadState('networkidle');
      await page.getByRole('button', { name: DE_INVENTORY.actions.adjust }).click();

      await page.getByRole('combobox', { name: dialog.storageBin }).click();
      await page.getByRole('option', { name: 'WH-VIE-01-BIN-01 — Regal A, Fach 01' }).click();
      await expect(page.getByTestId('adjust-reserved-stock')).toContainText('Reserviert: 2');

      await page.getByRole('combobox').nth(1).click();
      await page.getByRole('option', { name: 'Inventurdifferenz' }).click();
      await page.getByLabel(dialog.countedQuantity).fill('0');
      await page.getByRole('button', { name: DE_INVENTORY.actions.applyAdjustment }).click();

      await expect(page.getByRole('alert').filter({ hasText: 'sind reserviert (WO-1001)' })).toBeVisible();
      const link = page.getByRole('link', { name: 'WO-1001' });
      await expect(link).toHaveAttribute('href', '/workshop/orders/wo-1');
      const box = await link.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      await testInfo.attach(`adjust-below-reserved-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });
      expect(errors).toEqual([]);
    });

    test('WHEN a bin is reserved above on-hand THEN the detail loads with Verfügbar 0, the hint and Korrigieren', async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      const clamped = { ...item, status: 'OUT_OF_STOCK', quantity_available: 0, availability_clamped: true };
      await mockInventoryPageChrome(page);
      await mockCursorList(page, { path: '/api/inventory', rows: [clamped] });
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: locations }));
      await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}`), (route) => route.fulfill({ json: { ...clamped, cost_price: 4.5 } }));
      await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-by-location`), (route) => route.fulfill({ json: [] }));
      await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-other-sites`), (route) => route.fulfill({ json: [] }));
      await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/history`), (route) =>
        route.fulfill({ json: inventoryHistoryPage([]) }),
      );
      await page.goto(`/inventory/${ITEM_ID}/ledger?sku=${encodeURIComponent(item.sku)}`);
      await page.waitForLoadState('networkidle');

      const hint = page.getByText(DE_INVENTORY.itemInfoCard.availabilityClamped);
      await expect(hint).toBeVisible();
      await expect(page.getByRole('button', { name: DE_INVENTORY.actions.adjust })).toBeVisible();
      await hint.scrollIntoViewIfNeeded();
      await testInfo.attach(`item-detail-availability-clamped-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });
      expect(errors).toEqual([]);
    });
  });
}
