import { test, expect, type Page } from '@playwright/test';
import { inventoryHistoryPage } from './helpers/inventory-history-page'
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_INVENTORY } from './helpers/de-inventory';
import { mockCursorList } from './utils/cursor-list-mock';
import { createMockInventoryItem } from './utils/mock-factories';
import { mockInventoryPageChrome } from './utils/inventory-chrome-mock';
import { trackErrors } from './utils/track-errors';

const ITEM_ID = '5ad848f8-cc70-5887-a187-da4baaa6cccf';
const item = createMockInventoryItem({ id: ITEM_ID, sku: 'BP-1001', name: 'Luftfilter', status: 'IN_STOCK', quantity_available: 3 });
const picker = DE_INVENTORY.dialogs.receiveStock;

const locations = [
  { id: 'wh-tire', name: 'Reifenhotel', code: 'WH-TIRE-01', type: 'warehouse', parent_id: null },
  { id: 'wh-parts', name: 'Teilelager', code: 'WH-VIE-01', type: 'warehouse', parent_id: null },
  { id: 'b-gen', name: 'General Bin', code: 'WH-TIRE-01-GEN', type: 'bin', parent_id: 'wh-tire' },
  { id: 'b-1', name: 'Regal A, Fach 01', code: 'WH-VIE-01-A01', type: 'bin', parent_id: 'wh-parts' },
  { id: 'b-2', name: 'Regal A, Fach 02', code: 'WH-VIE-01-A02', type: 'bin', parent_id: 'wh-parts' },
];

async function openLedger(page: Page, { openReceive = true } = {}) {
  await mockInventoryPageChrome(page);
  await mockCursorList(page, { path: '/api/inventory', rows: [item] });
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: locations }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}`), (route) => route.fulfill({ json: { ...item, cost_price: 4.5 } }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-by-location`), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-other-sites`), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/history`), (route) =>
    route.fulfill({
      json: inventoryHistoryPage([
        { id: 'tx-1', quantity: '2', type: 'PURCHASE_RECEIPT', reference_id: 'manual-receipt', cost_basis: '4.5', extended_value: '9', createdAt: '2026-11-21T10:00:00.000Z', item: { sku: item.sku, name: item.name }, location: { name: 'Regal A, Fach 01', code: 'WH-VIE-01-A01' } },
      ]),
    }),
  );
  await page.goto(`/inventory/${ITEM_ID}/ledger?sku=${encodeURIComponent(item.sku)}`);
  await page.waitForLoadState('networkidle');
  if (openReceive) await page.getByRole('button', { name: DE_INVENTORY.actions.receive }).click();
}

for (const viewport of [
  { name: '1280', width: 1280, height: 800 },
  { name: '375', width: 375, height: 700 },
]) {
  test.describe(`Lagerplatz-Auswahl at ${viewport.name}px (AUT-1441)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('WHEN the picker opens THEN bins are grouped by warehouse as Code — Name', async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await openLedger(page);
      await page.getByRole('combobox', { name: picker.storageBin }).click();

      await expect(page.getByText('WH-TIRE-01 — Reifenhotel')).toBeVisible();
      await expect(page.getByText('WH-VIE-01 — Teilelager')).toBeVisible();
      await expect(page.getByRole('option', { name: 'WH-TIRE-01-GEN — General Bin' })).toBeVisible();
      const box = await page.getByRole('option', { name: 'WH-VIE-01-A01 — Regal A, Fach 01' }).boundingBox();
      if (viewport.width < 640) expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      await testInfo.attach(`bin-picker-grouped-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });
      expect(errors).toEqual([]);
    });

    test('WHEN a code is typed THEN the list is filtered and the pick shows Code — Name', async ({ page }, testInfo) => {
      await openLedger(page);
      await page.getByRole('combobox', { name: picker.storageBin }).click();
      await page.getByPlaceholder(DE_INVENTORY.shared.binPicker.search).fill('tire-01-gen');

      await expect(page.getByRole('option')).toHaveCount(1);
      await testInfo.attach(`bin-picker-filtered-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });
      await page.getByRole('option', { name: 'WH-TIRE-01-GEN — General Bin' }).click();
      await expect(page.getByRole('combobox', { name: picker.storageBin })).toContainText('WH-TIRE-01-GEN — General Bin');
    });

    test('EMPTY: WHEN nothing matches THEN the empty text shows', async ({ page }, testInfo) => {
      await openLedger(page);
      await page.getByRole('combobox', { name: picker.storageBin }).click();
      await page.getByPlaceholder(DE_INVENTORY.shared.binPicker.search).fill('zzz');

      await expect(page.getByText(DE_INVENTORY.shared.binPicker.empty)).toBeVisible();
      await testInfo.attach(`bin-picker-empty-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });
    });

    test('WHEN the ledger lists a booking THEN its bin shows with the code', async ({ page }, testInfo) => {
      await openLedger(page, { openReceive: false });

      const entry = page.getByText('WH-VIE-01-A01 — Regal A, Fach 01').locator('visible=true').first();
      await expect(entry).toBeVisible();
      await entry.scrollIntoViewIfNeeded();
      await testInfo.attach(`ledger-location-code-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  });
}
