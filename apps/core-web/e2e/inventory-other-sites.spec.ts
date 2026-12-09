import { test, expect, type Page } from '@playwright/test';
import { DE_INVENTORY } from './helpers/de-inventory';
import { inventoryHistoryPage } from './helpers/inventory-history-page';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockInventoryItem, createMockStockTransfer } from './utils/mock-factories';
import { pageOverflow } from './utils/phone-layout';
import { trackErrors } from './utils/track-errors';

const ITEM_ID = 'item-os-1';
const ACTIVE_SITE = 'e2e-site-id';
const text = DE_INVENTORY.otherSites;
const create = DE_INVENTORY.stockTransfers.create;
const item = createMockInventoryItem({
  id: ITEM_ID,
  sku: 'AF-1012-HEL',
  name: 'Luftfilter',
  status: 'OUT_OF_STOCK',
  quantity_available: 0,
});
const sites = [
  { id: ACTIVE_SITE, code: 'WIE', name: 'Wien', legalEntityId: 'le-1', legalEntityName: 'Demo GmbH' },
  { id: 'site-grz', code: 'GRZ', name: 'Graz', legalEntityId: 'le-1', legalEntityName: 'Demo GmbH' },
];
const grazStock = [{ site_id: 'site-grz', site_code: 'GRZ', site_name: 'Graz', quantity_available: 12 }];

async function openDetail(page: Page, other: { status: number; body: unknown }) {
  await page.addInitScript((activeRole: string) => window.localStorage.setItem('e2e-active-role', activeRole), 'ADMIN');
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
    route.fulfill({
      json: { user: { id: 'u1', email: 'user@example.invalid' }, tenant: { id: 't1', name: 'Demo' }, activeRole: 'ADMIN' },
    }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}`), (route) =>
    route.fulfill({ json: { ...item, cost_price: 4.5 } }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/history`), (route) => route.fulfill({ json: inventoryHistoryPage([]) }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-by-location`), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-other-sites`), (route) =>
    route.fulfill({ status: other.status, json: other.body }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: sites }));
  await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), (route) => route.fulfill({ json: sites }));
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: [] }));
  // With two sites the menu counter loads the transfers (AUT-1682).
  await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers'), (route) => route.fulfill({ json: [] }));
  await page.goto(`/inventory/${ITEM_ID}/ledger?sku=${encodeURIComponent(item.sku)}`);
}

for (const viewport of [
  { name: '375', width: 375, height: 812 },
  { name: '768', width: 768, height: 1024 },
]) {
  test.describe(`Bestand an anderen Standorten at ${viewport.name}px`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('WHEN the item is out of stock here THEN Graz 12 Stk. shows and Umlagerung anfordern opens the prefilled request', async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await openDetail(page, { status: 200, body: grazStock });
      const card = page.getByTestId('inventory-other-sites');
      await expect(card.getByText('Graz: 12 Stk.')).toBeVisible();
      expect(await pageOverflow(page)).toBe(0);
      await testInfo.attach(`other-sites-list-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });

      const button = card.getByRole('button', { name: text.requestAria.replace('{{site}}', 'Graz') });
      expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await expect(button).toHaveText(text.request);
      await button.click();
      const dialog = page.getByRole('dialog', { name: create.title });
      await expect(dialog.getByLabel(create.fromSite)).toContainText('Graz');
      await expect(dialog.getByLabel(create.toSite)).toContainText('Wien');
      await expect(dialog.getByText('AF-1012-HEL')).toBeVisible();
      await expect(dialog.getByRole('spinbutton')).toHaveValue('1');
      await testInfo.attach(`other-sites-request-prefilled-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });

      let posted: unknown = null;
      await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers'), async (route) => {
        if (route.request().method() !== 'POST') {
          await route.fulfill({ json: [] });
          return;
        }
        posted = route.request().postDataJSON();
        await route.fulfill({ status: 201, json: createMockStockTransfer({ id: 'tr-new', fromSiteId: 'site-grz', toSiteId: ACTIVE_SITE }) });
      });
      await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers/tr-new'), (route) =>
        route.fulfill({ json: createMockStockTransfer({ id: 'tr-new', fromSiteId: 'site-grz', toSiteId: ACTIVE_SITE }) }),
      );
      await dialog.getByRole('button', { name: DE_INVENTORY.actions.submitRequest }).click();
      await expect(page).toHaveURL(/\/stock-transfers\/tr-new$/);
      expect(posted).toMatchObject({
        fromSiteId: 'site-grz',
        toSiteId: ACTIVE_SITE,
        lines: [{ catalogItemId: ITEM_ID, requestedQty: 1 }],
      });
      expect(errors.filter((entry) => entry.startsWith('pageerror'))).toEqual([]);
    });

    test('EMPTY: WHEN no other site has stock THEN the card is not shown', async ({ page }, testInfo) => {
      await openDetail(page, { status: 200, body: [] });
      await expect(page.getByTestId('inventory-stock-by-location')).toBeVisible();
      await expect(page.getByTestId('inventory-other-sites')).toHaveCount(0);
      await testInfo.attach(`other-sites-empty-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });
    });

    test('ERROR: WHEN the request fails THEN the card shows the failure', async ({ page }, testInfo) => {
      await openDetail(page, { status: 500, body: { statusCode: 500, message: 'x' } });
      await expect(page.getByTestId('inventory-other-sites').getByRole('alert')).toHaveText(text.failed);
      await testInfo.attach(`other-sites-error-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  });
}
