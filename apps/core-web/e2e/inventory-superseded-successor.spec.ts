import { test, expect } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { mockCursorList } from './utils/cursor-list-mock';
import { createMockInventoryItem } from './utils/mock-factories';
import { mockInventoryPageChrome } from './utils/inventory-chrome-mock';
import { pageOverflow } from './utils/phone-layout';
import { trackErrors } from './utils/track-errors';

const OLD_ID = 'item-old';
const NEXT_ID = 'item-next';
const END_ID = 'item-end';
const successor = { id: NEXT_ID, sku: '06J-115-403-Q' };
const old = {
  ...createMockInventoryItem({ id: OLD_ID, sku: '06J-115-403-C', name: 'Oil Filter (Legacy)', status: 'SUPERSEDED', quantity_available: 0 }),
  warehouse_location: 'N/A',
  revision: 1,
  superseded_by: successor,
};
const next = {
  ...createMockInventoryItem({ id: NEXT_ID, sku: '06J-115-403-Q', name: 'Oil Filter', status: 'OUT_OF_STOCK', quantity_available: 0 }),
  warehouse_location: 'N/A',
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
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${id}/stock-other-sites`), (route) => route.fulfill({ json: [] }));
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${id}/history`), (route) => route.fulfill({ json: [] }));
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

    test('EMPTY: WHEN a regular item opens THEN no successor line shows', async ({ page }, testInfo) => {
      await mockInventoryPageChrome(page);
      await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${OLD_ID}`), (route) =>
        route.fulfill({ json: { ...old, status: 'IN_STOCK', quantity_available: 4, superseded_by: null, available_successor: null, cost_price: 4.5 } }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${OLD_ID}/stock-by-location`), (route) => route.fulfill({ json: [] }));
      await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${OLD_ID}/stock-other-sites`), (route) => route.fulfill({ json: [] }));
      await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${OLD_ID}/history`), (route) => route.fulfill({ json: [] }));
      await page.goto(`/inventory/${OLD_ID}/ledger`);
      await expect(page.getByText('4 Stk.').first()).toBeVisible();
      await expect(page.getByTestId('superseded-by-link')).toHaveCount(0);
      await expect(page.getByTestId('available-successor-link')).toHaveCount(0);
      await testInfo.attach(`superseded-detail-regular-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  });
}
