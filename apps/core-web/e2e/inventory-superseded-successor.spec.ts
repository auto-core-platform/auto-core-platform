import { test, expect } from '@playwright/test';
import { inventoryHistoryPage } from './helpers/inventory-history-page';
import { AutoCorePage } from './pom/AutoCorePage';
import { mockCursorList } from './utils/cursor-list-mock';
import { createMockInventoryItem, createMockListResponse } from './utils/mock-factories';
import { mockInventoryPageChrome } from './utils/inventory-chrome-mock';
import { pageOverflow } from './utils/phone-layout';
import { trackErrors } from './utils/track-errors';

const OLD_ID = '52f6d82e-ed1b-5fc5-a44b-268e7e6a5d81';
const NEXT_ID = '7f75dd47-8981-532b-bb32-6f975918e62a';
const END_ID = '101c9278-8154-5c3f-a925-828b677b4da2';
const successor = { id: NEXT_ID, sku: '06J-115-403-Q' };
const old = {
  ...createMockInventoryItem({ id: OLD_ID, sku: '06J-115-403-C', name: 'Oil Filter (Legacy)', status: 'SUPERSEDED', quantity_available: 0 }),
  warehouse_location: null,
  revision: 1,
  superseded_by: successor,
};
const next = {
  ...createMockInventoryItem({ id: NEXT_ID, sku: '06J-115-403-Q', name: 'Oil Filter', status: 'OUT_OF_STOCK', quantity_available: 0 }),
  warehouse_location: null,
  revision: 1,
  superseded_by: { id: END_ID, sku: '06J-115-561-B' },
};

async function mockDetail(page: import('@playwright/test').Page, withChain = true) {
  await mockInventoryPageChrome(page);
  await mockCursorList(page, { path: '/api/inventory', rows: [old] });
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${OLD_ID}`), (route) =>
    route.fulfill({
      json: { ...old, cost_price: 4.5, available_successor: withChain ? { id: END_ID, sku: '06J-115-561-B', quantity_available: 23 } : null },
    }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${NEXT_ID}`), (route) =>
    route.fulfill({ json: { ...next, cost_price: 4.5, available_successor: { id: END_ID, sku: '06J-115-561-B', quantity_available: 23 } } }),
  );
  for (const id of [OLD_ID, NEXT_ID]) {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${id}/stock-by-location`), (route) => route.fulfill({ json: [] }));
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${id}/history`), (route) => route.fulfill({ json: inventoryHistoryPage([]) }));
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${id}/stock-other-sites`), (route) => route.fulfill({ json: [] }));
  }
}

for (const viewport of [
  { name: '375', width: 375, height: 812 },
  { name: '1280', width: 1280, height: 800 },
]) {
  test.describe(`Ersetzter Artikel at ${viewport.name}px (AUT-1472)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('WHEN a superseded item is listed THEN the row names the direct successor as link', async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await mockDetail(page);
      await new AutoCorePage(page, 'Artikel').navigate('/inventory');
      const link = page.getByTestId('superseded-by-link').first();
      await expect(link).toHaveText('Ersetzt durch 06J-115-403-Q');
      // AUT-2562: one statement per row, no extra "Ersetzt" badge next to the link.
      await expect(link.locator('xpath=..').getByText(/Ersetzt/)).toHaveCount(1);
      await expect(link).toHaveAttribute('href', `/inventory/${NEXT_ID}/ledger`);
      expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(await pageOverflow(page)).toBe(0);
      await testInfo.attach(`superseded-list-successor-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });
      expect(errors).toEqual([]);
    });

    test('WHEN the detail opens THEN it shows the direct successor and the available end of the chain with quantity', async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await mockDetail(page);
      await page.goto(`/inventory/${OLD_ID}/ledger`);
      await expect(page.getByTestId('superseded-by-link')).toHaveText('Ersetzt durch 06J-115-403-Q');
      const end = page.getByTestId('available-successor-link');
      await expect(end).toHaveText('06J-115-561-B');
      await expect(end.locator('xpath=..')).toContainText('Aktuell verfügbar: 06J-115-561-B (23 Stk.)');
      expect(await pageOverflow(page)).toBe(0);
      await testInfo.attach(`superseded-detail-chain-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });

      await page.getByTestId('superseded-by-link').click();
      await expect(page).toHaveURL(new RegExp(`/inventory/${NEXT_ID}/ledger`));
      expect(errors).toEqual([]);
    });
  });
}

test.describe('Weitere Nummern at 375px (AUT-3132)', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('WHEN an EAN is scanned and a successor picked in the edit dialog THEN Enter does not save and the dialog fits', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockDetail(page);
    let patched: unknown;
    // Read by the edit dialog's brand and revenue group fields.
    await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) => route.fulfill({ json: createMockListResponse([]) }));
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/revenue-groups'), (route) => route.fulfill({ json: [] }));
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${NEXT_ID}`), (route) => {
      if (route.request().method() === 'PATCH') patched = route.request().postDataJSON();
      return route.fulfill({ json: { ...next, cost_price: 4.5, superseded_by: null, ean: null, oem_numbers: [] } });
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
      route.fulfill({ json: { data: [old], meta: { total: 1, page: 1, pageSize: 8, pageCount: 1 } } }),
    );
    await page.goto(`/inventory/${NEXT_ID}/ledger`);
    await page.getByRole('button', { name: 'Bearbeiten' }).click();
    const dialog = page.getByRole('dialog');

    const ean = dialog.getByLabel('EAN');
    await ean.fill('4006381333931');
    await ean.press('Enter');
    await expect(dialog).toBeVisible();
    expect(patched).toBeUndefined();

    await dialog.getByLabel('OE-Nummern').fill('04E 115 561 H');
    await dialog.getByLabel('OE-Nummern').press('Enter');
    await dialog.getByLabel('Ersetzt durch').fill('06J');
    await dialog.getByRole('button', { name: /06J-115-403-C/ }).click();
    await expect(dialog.getByRole('button', { name: 'Nachfolger entfernen' })).toBeVisible();
    expect(await pageOverflow(page)).toBe(0);
    await dialog.getByRole('button', { name: 'Nachfolger entfernen' }).scrollIntoViewIfNeeded();
    await testInfo.attach('inventory-edit-further-numbers-de-375', { body: await page.screenshot(), contentType: 'image/png' });

    await dialog.getByRole('button', { name: 'Änderungen speichern' }).click();
    await expect.poll(() => patched).toMatchObject({ ean: '4006381333931', oem_numbers: ['04E 115 561 H'], superseded_by_id: OLD_ID });
    expect(errors).toEqual([]);
  });
});
