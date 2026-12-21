import { test, expect, type Page } from '@playwright/test';
import { inventoryHistoryPage } from './helpers/inventory-history-page'
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_INVENTORY } from './helpers/de-inventory';
import { mockCursorList } from './utils/cursor-list-mock';
import { createMockInventoryItem } from './utils/mock-factories';
import { mockInventoryPageChrome } from './utils/inventory-chrome-mock';
import { trackErrors } from './utils/track-errors';

const ITEM_ID = '355ddc7d-e0d9-59c3-8eba-23870290f101';
const BIN_ID = 'bin-a-01';
const OUT_OF_STOCK = 'Nicht auf Lager';
const BIN_NAME = 'Regal A, Fach 01';

const outOfStock = createMockInventoryItem({
  id: ITEM_ID,
  sku: 'AF-1018-MER',
  name: 'Luftfilter',
  status: 'OUT_OF_STOCK',
  quantity_available: 0,
});
const inStock = { ...outOfStock, status: 'IN_STOCK' as const, quantity_available: 2, warehouse_location: BIN_NAME, revision: 2 };

type Booking = { startsIn: 'out' | 'in'; reversible?: boolean };

/**
 * The list endpoint keeps answering with the stale row for the whole test, so the new state can only reach the row
 * through the cache patch after the booking, never through a list refetch.
 */
async function openLedger(page: Page, { startsIn, reversible = false }: Booking) {
  const start = startsIn === 'out' ? outOfStock : inStock;
  let current: typeof start = start;
  const history: Array<Record<string, unknown>> = reversible
    ? [{ id: 'tx-adj-1', quantity: '-2', type: 'ADJUSTMENT', reference_id: 'manual-adjustment', cost_basis: '4.5', extended_value: '-9', reason: 'BREAKAGE', value_source: 'AVG', createdAt: '2026-11-21T10:00:00.000Z', item: { sku: start.sku, name: start.name }, location: { name: BIN_NAME } }]
    : [];

  await mockInventoryPageChrome(page);
  await mockCursorList(page, { path: '/api/inventory', rows: [start] });
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
    route.fulfill({ json: [{ id: BIN_ID, name: BIN_NAME, code: 'A01', type: 'bin' }] }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}`), (route) =>
    route.fulfill({ json: { ...current, cost_price: 4.5 } }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-by-location`), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-other-sites`), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/history`), (route) => route.fulfill({ json: inventoryHistoryPage(history) }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/adjustment-valuation`), (route) =>
    route.fulfill({ json: { unitCost: '4.5', valueSource: 'AVG', canOverrideValue: false } }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/receive`), async (route) => {
    current = inStock;
    await route.fulfill({ status: 204, body: '' });
  });
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/adjust`), async (route) => {
    current = { ...outOfStock, warehouse_location: BIN_NAME, revision: 3 };
    await route.fulfill({ status: 201, json: {} });
  });
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/transactions/tx-adj-1/reverse'), async (route) => {
    current = { ...inStock, revision: 4 };
    history[0] = { ...history[0], reversed_by_transaction_id: 'tx-rev-1' };
    await route.fulfill({ status: 201, json: { id: 'tx-rev-1', quantity: '2', type: 'ADJUSTMENT', reversal_of_transaction_id: 'tx-adj-1' } });
  });

  await new AutoCorePage(page, 'Artikel').navigate('/inventory');
  const row = page.locator('tr[data-table-row="true"]').first();
  await expect(row).toContainText(start.sku);
  await row.click();
  await expect(page.getByRole('button', { name: DE_INVENTORY.actions.receive })).toBeVisible();
  return row;
}

async function backToList(page: Page) {
  await page.getByRole('link', { name: DE_INVENTORY.ledger.backToInventory }).click();
  const row = page.locator('tr[data-table-row="true"]').first();
  await expect(row).toBeVisible();
  return row;
}

test.describe('Teileliste nach Lagerbuchung at 1280px (AUT-1438)', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('WHEN Einbuchen in the detail and Zurück zum Lager THEN the row shows Auf Lager and the new Lagerort', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const listRow = await openLedger(page, { startsIn: 'out' });
    await expect(listRow).toBeHidden(); // on the detail page the list is not shown

    await page.getByRole('button', { name: DE_INVENTORY.actions.receive }).click();
    await page.getByRole('combobox').click();
    await page.getByRole('option', { name: `A01 — ${BIN_NAME}` }).click();
    await page.getByRole('textbox', { name: DE_INVENTORY.dialogs.receiveStock.quantity }).fill('2');
    await page.getByRole('button', { name: DE_INVENTORY.dialogs.receiveStock.submit, exact: true }).click();
    await expect(page.getByText(DE_INVENTORY.dialogs.receiveStock.success)).toBeVisible();

    const row = await backToList(page);
    await expect(row).toContainText(BIN_NAME);
    await expect(row).not.toContainText(OUT_OF_STOCK);
    expect(errors).toEqual([]);
    await testInfo.attach('einbuchen-row-status-updated-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN Einbuchen fails THEN the row keeps Nicht auf Lager', async ({ page }, testInfo) => {
    await openLedger(page, { startsIn: 'out' });
    await page.unroute(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/receive`));
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/receive`), (route) =>
      route.fulfill({ status: 422, json: { statusCode: 422, message: 'nope' } }),
    );
    await page.getByRole('button', { name: DE_INVENTORY.actions.receive }).click();
    await page.getByRole('combobox').click();
    await page.getByRole('option', { name: `A01 — ${BIN_NAME}` }).click();
    await page.getByRole('textbox', { name: DE_INVENTORY.dialogs.receiveStock.quantity }).fill('2');
    await page.getByRole('button', { name: DE_INVENTORY.dialogs.receiveStock.submit, exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');

    const row = await backToList(page);
    await expect(row).toContainText(OUT_OF_STOCK);
    await testInfo.attach('einbuchen-failed-row-unchanged-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  async function adjustStock(page: Page) {
    await page.getByRole('button', { name: DE_INVENTORY.actions.adjust }).click();
    await page.getByRole('combobox').first().click();
    await page.getByRole('option', { name: `A01 — ${BIN_NAME}` }).click();
    await page.getByLabel(DE_INVENTORY.dialogs.adjustStock.signedQuantity).fill('-2');
    await page.getByRole('combobox').nth(1).click();
    await page.getByRole('option', { name: 'Bruch/Beschädigung' }).click();
    await page.getByRole('button', { name: DE_INVENTORY.actions.applyAdjustment }).click();
    await expect(page.getByText(DE_INVENTORY.dialogs.adjustStock.success)).toBeVisible();
  }

  async function reverseBooking(page: Page) {
    const ledger = page.getByTestId('inventory-ledger-table');
    await ledger.getByRole('button', { name: DE_INVENTORY.ledger.reverseAction }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: DE_INVENTORY.ledger.reverseAction }).click();
    await expect(ledger.getByText(DE_INVENTORY.ledger.reversedBadge)).toBeVisible();
  }

  test('WHEN Korrigieren in the detail and Zurück zum Lager THEN the row shows Nicht auf Lager', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await openLedger(page, { startsIn: 'in' });
    await adjustStock(page);
    const row = await backToList(page);
    await expect(row).toContainText(OUT_OF_STOCK);
    expect(errors).toEqual([]);
    await testInfo.attach('korrigieren-row-status-updated-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN Gegenbuchung in the detail and Zurück zum Lager THEN the row shows Auf Lager and the Lagerort', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await openLedger(page, { startsIn: 'out', reversible: true });
    await reverseBooking(page);
    const row = await backToList(page);
    await expect(row).not.toContainText(OUT_OF_STOCK);
    await expect(row).toContainText(BIN_NAME);
    expect(errors).toEqual([]);
    await testInfo.attach('gegenbuchung-row-status-updated-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });
});
