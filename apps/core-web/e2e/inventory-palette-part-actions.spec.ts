import { expect, test, type Page } from '@playwright/test';
import { inventoryHistoryPage } from './helpers/inventory-history-page'
import { AutoCorePage } from './pom/AutoCorePage';
import { mockCursorList } from './utils/cursor-list-mock';
import { createMockInventoryItem, createMockListResponse } from './utils/mock-factories';
import { mockInventoryPageChrome } from './utils/inventory-chrome-mock';
import { trackErrors } from './utils/track-errors';

/** AUT-1446: Strg+K on /inventory shows stock and bin of a part, offers its stock actions and "Artikel anlegen". */

const PLACEHOLDER = 'Teile, Kunden, Fahrzeuge, Aufträge…';
const ITEM_ID = 'a1000000-0000-4000-8000-000000000001';
const SKU = 'OF-1007-MAH';
const PART_HIT = `Oil Filter - Mahle model 7 ${SKU} · 14 Stk. · Regal A, Fach 01`;

const item = createMockInventoryItem({ id: ITEM_ID, sku: SKU, name: 'Oil Filter - Mahle model 7', quantity_available: 14 });

async function mockInventory(page: Page) {
  await mockInventoryPageChrome(page);
  await mockCursorList(page, { path: '/api/inventory', rows: [item] });
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) => route.fulfill({ json: createMockListResponse([]) }));
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/revenue-groups'), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/x-ndjson',
      body: `${JSON.stringify({
        type: 'part',
        results: [
          {
            type: 'part',
            id: ITEM_ID,
            title: 'Oil Filter - Mahle model 7',
            subtitle: SKU,
            href: `/inventory/${ITEM_ID}/ledger?sku=${SKU}`,
            score: 1,
            availableQuantity: 14,
            binLocation: 'Regal A, Fach 01',
          },
        ],
      })}\n`,
    }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
    route.fulfill({ json: [{ id: 'bin-a-01', name: 'Regal A, Fach 01', code: 'A01', type: 'bin' }] }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}`), (route) => route.fulfill({ json: { ...item, cost_price: 4.5 } }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-other-sites`), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-by-location`), (route) =>
    route.fulfill({
      json: [{ location_id: 'bin-a-01', location_code: 'A01', location_name: 'Regal A, Fach 01', quantity_on_hand: 14, quantity_reserved: 0, last_movement_at: null }],
    }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/history`), (route) => route.fulfill({ json: inventoryHistoryPage([]) }));
}

async function openPalette(page: Page) {
  await new AutoCorePage(page, 'Artikel').navigate('/inventory');
  await expect(page.getByText(SKU).first()).toBeVisible();
  await page.keyboard.press('ControlOrMeta+k');
  const input = page.getByPlaceholder(PLACEHOLDER);
  await expect(input).toBeVisible();
  return input;
}

test.describe('AUT-1446: Strg+K Teile und Lageraktionen', () => {
  for (const width of [1280, 375]) {
    test(`WHEN OF-1007 is typed THEN the hit shows quantity and bin and the stock actions (${width})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await mockInventory(page);
      await page.setViewportSize({ width, height: 812 });
  
      const input = await openPalette(page);
      await input.fill('OF-1007');

      await expect(page.getByRole('option', { name: PART_HIT })).toBeVisible();
      for (const name of ['Einbuchen', 'Umlagern', 'Korrigieren']) {
        const option = page.getByRole('option', { name, exact: true });
        await expect(option).toBeVisible();
        expect((await option.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      }
      expect(errors).toEqual([]);
      await testInfo.attach(`palette-part-stock-and-actions-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  }

  test('WHEN Umlagern is chosen with the keyboard THEN the ledger opens with the move dialog', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockInventory(page);

    const input = await openPalette(page);
    await input.fill('OF-1007');
    await expect(page.getByRole('option', { name: PART_HIT })).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('option', { name: 'Umlagern', exact: true })).toHaveAttribute('data-selected', 'true');
    await page.keyboard.press('Enter');

    await expect(page).toHaveURL(new RegExp(`/inventory/${ITEM_ID}/ledger\\?sku=${SKU}$`));
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(errors).toEqual([]);
    await testInfo.attach('palette-part-move-dialog-open-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN Artikel anlegen is typed THEN the command opens the create dialog', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockInventory(page);

    const input = await openPalette(page);
    await input.fill('Artikel anlegen');
    await page.getByRole('option', { name: /Artikel anlegen/ }).click();

    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page).toHaveURL(/\/inventory$/);
    expect(errors).toEqual([]);
    await testInfo.attach('palette-create-item-dialog-open-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN nothing matches THEN the palette shows the empty state without errors', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockInventory(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '' }),
    );

    const input = await openPalette(page);
    await input.fill('zzzzqq');

    await expect(page.getByText('Keine Treffer für „zzzzqq“.')).toBeVisible();
    expect(errors).toEqual([]);
    await testInfo.attach('palette-part-no-match-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });
});
