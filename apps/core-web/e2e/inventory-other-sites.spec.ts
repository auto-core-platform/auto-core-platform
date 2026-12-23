import { test, expect, type Page } from '@playwright/test';
import { DE_INVENTORY } from './helpers/de-inventory';
import { inventoryHistoryPage } from './helpers/inventory-history-page';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockInventoryItem, createMockListResponse, createMockStockTransfer, createMockWorkshopOrder } from './utils/mock-factories';
import { pageOverflow } from './utils/phone-layout';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';
import { trackErrors } from './utils/track-errors';

const ITEM_ID = 'ef7fd022-4a3b-5b79-85e1-d50a05e72063';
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
  await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers/open-steps'), (route) => route.fulfill({ json: { count: 0 } }));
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
      await expect(dialog.getByRole('textbox', { name: /AF-1012-HEL/ })).toHaveValue('1');
      await testInfo.attach(`other-sites-request-prefilled-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });

      let posted: unknown = null;
      await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers'), async (route) => {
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

const ORDER_NUMBER = 'WO-2026-0068';
const NOTE = 'Kunde wartet, Herr Huber';
const stored = createMockStockTransfer({
  id: 'tr-new',
  fromSiteId: 'site-grz',
  fromSiteName: 'Graz',
  toSiteId: ACTIVE_SITE,
  toSiteName: 'Wien',
  note: NOTE,
  neededBy: '2099-12-22',
  workshopOrderId: 'order-68',
  workshopOrderNumber: ORDER_NUMBER,
});
stored.lines = [
  {
    ...stored.lines[0],
    catalogItemId: ITEM_ID,
    sku: item.sku,
    name: item.name,
    requestedQty: 7,
    sourceLocationId: 'bin-1',
    fromBinCode: 'A-01',
    fromBinName: 'A-01',
  },
];

/** Opens the article's request dialog with order, needed-by date, note, source bin and quantity 7 filled in. */
async function fillArticleRequest(page: Page) {
  await ensureDefaultScopeContextHandshake(page);
  await openDetail(page, { status: 200, body: grazStock });
  for (const [path, body] of [
    ['/api/saved-views', []],
    ['/api/inventory/stock-at-site', []],
    ['/api/bays', createMockListResponse([])],
    ['/api/inventory', createMockListResponse([item])],
  ] as const) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: body }));
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
    route.fulfill({ json: [{ id: 'bin-1', code: 'A-01', name: 'A-01', type: 'bin', site_id: 'site-grz' }] }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
    route.fulfill({ json: createMockListResponse([createMockWorkshopOrder({ id: 'order-68', order_number: ORDER_NUMBER })]) }),
  );
  await page.getByRole('button', { name: text.requestAria.replace('{{site}}', 'Graz') }).click();
  const dialog = page.getByRole('dialog', { name: create.title });
  await dialog.getByRole('textbox', { name: /AF-1012-HEL/ }).first().fill('7');
  await dialog.locator('#transfer-needed-by').fill('22.12.2099');
  await dialog.locator('#transfer-workshop-order').click();
  await page.getByRole('option', { name: new RegExp(ORDER_NUMBER) }).click();
  await dialog.getByLabel(create.note).fill(NOTE);
  await dialog.getByRole('combobox', { name: create.sourceBinAria.replace('{{sku}}', item.sku) }).click();
  await page.getByRole('option', { name: /A-01/ }).click();
  return dialog;
}

for (const width of [375, 1280]) {
  test.describe(`Umlagerung von der Artikelseite at ${width}px (AUT-3544)`, () => {
    test.use({ viewport: { width, height: width === 375 ? 812 : 900 } });

    test('WHEN a request is filed from the article page THEN order, needed-by date, note and source bin are in the transfer', async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      let posted: unknown = null;
      const dialog = await fillArticleRequest(page);
      await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers'), async (route) => {
        posted = route.request().postDataJSON();
        await route.fulfill({ status: 201, json: stored });
      });
      await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers/tr-new'), (route) => route.fulfill({ json: stored }));
      await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers/tr-new/history'), (route) => route.fulfill({ json: [] }));
      await dialog.getByRole('button', { name: DE_INVENTORY.actions.submitRequest }).click();

      await expect(page).toHaveURL(/\/stock-transfers\/tr-new$/);
      expect(posted).toMatchObject({
        note: NOTE,
        neededBy: '2099-12-22',
        workshopOrderId: 'order-68',
        lines: [{ catalogItemId: ITEM_ID, requestedQty: 7, sourceLocationId: 'bin-1' }],
      });
      await expect(page.getByText(NOTE)).toBeVisible();
      await expect(page.getByText('22.12.2099')).toBeVisible();
      await expect(page.getByRole('link', { name: ORDER_NUMBER })).toBeVisible();
      await expect(page.getByText(/A-01/).filter({ visible: true }).first()).toBeVisible();
      // A tall viewport keeps the toast and the phone navigation below the source bin row.
      await page.setViewportSize({ width, height: 1800 });
      await testInfo.attach(`other-sites-request-created-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
      expect(errors).toEqual([]);
    });

    test('ERROR: WHEN the network fails THEN the dialog stays open with every entry', async ({ page }, testInfo) => {
      const dialog = await fillArticleRequest(page);
      await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers'), (route) => route.abort('failed'));
      await dialog.locator('.dialog-body').evaluate((body) => body.scrollTo(0, 0));
      await dialog.getByRole('button', { name: DE_INVENTORY.actions.submitRequest }).click();

      const refusal = dialog.getByTestId('transfer-create-refused');
      await expect(refusal).toHaveText(create.createUnconfirmed);
      await expect(refusal).toBeInViewport();
      expect(await pageOverflow(page)).toBe(0);
      await testInfo.attach(`other-sites-request-network-error-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
      await expect(dialog.getByRole('textbox', { name: /AF-1012-HEL/ }).first()).toHaveValue('7');
      await expect(dialog.locator('#transfer-needed-by')).toHaveValue('22.12.2099');
      await expect(dialog.locator('#transfer-workshop-order')).toContainText(ORDER_NUMBER);
      await expect(dialog.getByLabel(create.note)).toHaveValue(NOTE);
      await expect(dialog.getByRole('combobox', { name: create.sourceBinAria.replace('{{sku}}', item.sku) })).toContainText('A-01');
      await page.setViewportSize({ width, height: 1400 });
      await testInfo.attach(`other-sites-request-network-error-entries-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  });
}
