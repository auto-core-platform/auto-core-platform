import { expect, test, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { inventoryHistoryPage } from './helpers/inventory-history-page';
import { mockCursorList } from './utils/cursor-list-mock';
import { mockInventoryPageChrome } from './utils/inventory-chrome-mock';
import { expectNoPageScroll } from './utils/phone-layout';
import { trackErrors } from './utils/track-errors';
import { createMockInventoryItem, createMockListResponse, createMockPurchaseOrder, createMockVendor } from './utils/mock-factories';

/** AUT-1576: open order quantity ("bestellt") in parts list, Strg+K and the purchase-order quick add. */

const SKU = 'OF-1007-MAH';
const ITEM_ID = 'a1000000-0000-4000-8000-000000000001';
const PO_SOURCE = { kind: 'PURCHASE_ORDER', id: 'po-2026-0002', number: 'PO-2026-0002', quantity: 4, partner_name: 'Mahle' };
const TRANSFER_SOURCE = { kind: 'STOCK_TRANSFER', id: 'tr-2026-0003', number: 'TR-2026-0003', quantity: 2, partner_name: 'Wien' };
const onOrder = { quantity_on_order: 6, on_order_sources: [PO_SOURCE, TRANSFER_SOURCE] };
const item = { ...createMockInventoryItem({ id: ITEM_ID, sku: SKU, name: 'Oil Filter - Mahle model 7', brand: 'Mahle', quantity_available: 14 }), ...onOrder };
const noOrderItem = createMockInventoryItem({ id: 'a1000000-0000-4000-8000-000000000002', sku: 'BP-2000', name: 'Brake pad', quantity_available: 3 });

const stored = { warehouse_location: 'WH-VIE-01-A01 — Regal A', warehouse_location_quantity: 8, warehouse_location_more: 1 };
const superseded = {
  ...createMockInventoryItem({ id: 'a1000000-0000-4000-8000-000000000003', sku: '06J-115-403-C', name: 'Oil Filter (Legacy)', status: 'SUPERSEDED', quantity_available: 0 }),
  superseded_by: { id: 'a1000000-0000-4000-8000-000000000004', sku: '06J-115-403-Q' },
};

async function mockList(page: Page, rows: unknown[]) {
  await mockInventoryPageChrome(page);
  await mockCursorList(page, { path: '/api/inventory', rows });
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) => route.fulfill({ json: createMockListResponse([]) }));
}

for (const width of [1280, 375]) {
  test(`WHEN the parts list shows an article with open orders THEN "bestellt" links to order and transfer (${width})`, async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockList(page, [item, noOrderItem]);
    await page.setViewportSize({ width, height: 812 });
    await new AutoCorePage(page, 'Artikel').navigate('/inventory');

    const row = page.locator(width === 375 ? 'li[data-table-row="true"]' : 'tr').filter({ hasText: SKU });
    await expect(row.getByText('6 Stk.')).toBeVisible();
    await expect(row.getByText('14 Stk.')).toBeVisible();
    const orderLink = row.getByRole('link', { name: /Bestellung PO-2026-0002/ });
    await expect(orderLink).toHaveAttribute('href', '/purchase-orders/po-2026-0002');
    await expect(row.getByRole('link', { name: /Umlagerung TR-2026-0003/ })).toHaveAttribute('href', '/stock-transfers/tr-2026-0003');
    if (width < 1024) {
      expect((await orderLink.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      await expectNoPageScroll(page);
    }
    expect(errors).toEqual([]);
    await testInfo.attach(`inventory-on-order-links-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
  });
}

test('WHEN the parts list is shown on a 768px tablet THEN location, price and successor fit without side scroll', async ({ page }, testInfo) => {
  const errors = trackErrors(page);
  await mockList(page, [{ ...item, ...stored }, superseded]);
  await page.setViewportSize({ width: 768, height: 1024 });
  await new AutoCorePage(page, 'Artikel').navigate('/inventory');

  const row = page.locator('tr[data-table-row="true"]').filter({ hasText: SKU });
  await expect(row.getByText('14 Stk.', { exact: true })).toBeVisible();
  await expect(row.getByText(/WH-VIE-01-A01 — Regal A \+1/)).toBeInViewport();
  await expect(row.getByText(/€/)).toBeInViewport();
  // "bestellt" is the total only, on a single line.
  const onOrderTotal = row.getByText('6 Stk.', { exact: true });
  await expect.poll(async () => Math.round((await onOrderTotal.boundingBox())?.height ?? Number.POSITIVE_INFINITY)).toBeLessThanOrEqual(24);
  await expect(page.getByRole('link', { name: /Bestellung PO-2026-0002/ })).toHaveCount(0);

  const successor = page.getByRole('link', { name: 'Ersetzt durch 06J-115-403-Q' });
  await expect(successor).toBeInViewport();
  await expect.poll(async () => Math.round((await successor.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44);
  await expect(page.getByTestId('table-scroll-fade-right')).toHaveCount(0);
  await expect(row.getByRole('button').last()).toBeInViewport();
  await expectNoPageScroll(page);
  expect(errors).toEqual([]);
  await testInfo.attach('inventory-list-tablet-de-768', { body: await page.screenshot(), contentType: 'image/png' });
});

test('WHEN the parts list is shown on a 390px phone THEN the card names the location', async ({ page }, testInfo) => {
  const errors = trackErrors(page);
  await mockList(page, [{ ...item, ...stored }]);
  await page.setViewportSize({ width: 390, height: 844 });
  await new AutoCorePage(page, 'Artikel').navigate('/inventory');

  const card = page.locator('li[data-table-row="true"]').filter({ hasText: SKU });
  const location = card.getByText(/WH-VIE-01-A01 — Regal A \+1/);
  await expect(location).toBeVisible();
  await location.scrollIntoViewIfNeeded();
  await expectNoPageScroll(page);
  expect(errors).toEqual([]);
  await testInfo.attach('inventory-list-phone-location-de-390', { body: await page.screenshot(), contentType: 'image/png' });
});

test('WHEN an article has nothing on order THEN the list shows no "bestellt" entry', async ({ page }, testInfo) => {
  const errors = trackErrors(page);
  await mockList(page, [noOrderItem]);
  await new AutoCorePage(page, 'Artikel').navigate('/inventory');

  await expect(page.getByText('BP-2000').first()).toBeVisible();
  await expect(page.getByTestId('on-order-links')).toHaveCount(0);
  expect(errors).toEqual([]);
  await testInfo.attach('inventory-no-on-order-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
});

for (const width of [1280, 768]) {
  test(`WHEN the article detail is opened THEN "Bestellt / unterwegs" shows the open orders with links (${width})`, async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockList(page, [item]);
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}`), (route) => route.fulfill({ json: { ...item, cost_price: 4.5 } }));
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-other-sites`), (route) => route.fulfill({ json: [] }));
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-by-location`), (route) => route.fulfill({ json: [] }));
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/history`), (route) => route.fulfill({ json: inventoryHistoryPage([]) }));
    await page.setViewportSize({ width, height: 1024 });
    await new AutoCorePage(page, 'Artikel').navigate(`/inventory/${ITEM_ID}/ledger?sku=${SKU}`);

    await expect(page.getByText('Bestellt / unterwegs')).toBeVisible();
    const link = page.getByRole('link', { name: /Bestellung PO-2026-0002/ });
    await expect(link).toBeVisible();
    if (width < 1024) expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    expect(errors).toEqual([]);
    await testInfo.attach(`inventory-detail-on-order-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
  });
}

test('WHEN OF-1007 is typed in Strg+K THEN the part hit shows the on-order quantity', async ({ page }, testInfo) => {
  const errors = trackErrors(page);
  await mockList(page, [item]);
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
            onOrderQuantity: 4,
          },
        ],
      })}\n`,
    }),
  );
  await new AutoCorePage(page, 'Artikel').navigate('/inventory');
  await expect(page.getByText(SKU).first()).toBeVisible();
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByPlaceholder('Teile, Kunden, Fahrzeuge, Aufträge…').fill('OF-1007');

  await expect(page.getByRole('option', { name: /14 Stk\. · Regal A, Fach 01 · 4 bestellt/ })).toBeVisible();
  expect(errors).toEqual([]);
  await testInfo.attach('palette-part-on-order-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
});

test('WHEN a part with an open order is staged in the purchase-order quick add THEN a linked hint names quantity, supplier and order', async ({ page }, testInfo) => {
  const errors = trackErrors(page);
  await mockInventoryPageChrome(page);
  const vendor = createMockVendor({ id: 'vendor-1576', name: 'Mahle', supportedBrands: [{ id: 1, name: 'Mahle' }] });
  const order = createMockPurchaseOrder({ id: 'po-1576', order_number: 'PO-2026-0009', status: 'DRAFT', vendor_id: vendor.id, vendor, items: [] });
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/po-1576'), (route) => route.fulfill({ json: order }));
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/po-1576/receipts'), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) => route.fulfill({ json: createMockListResponse([vendor]) }));
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) => route.fulfill({ json: createMockListResponse([{ ...item, ...{ quantity_on_order: 4, on_order_sources: [PO_SOURCE] } }]) }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${vendor.id}/unbilled-receipts`), (route) => route.fulfill({ json: [] }));
  // The staged line asks for the supplier's article number of the part.
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${vendor.id}/articles`), (route) => route.fulfill({ json: [] }));
  await new AutoCorePage(page, 'Bestellung').navigate('/purchase-orders/po-1576');

  await page.getByPlaceholder('Teilenummer oder Bezeichnung suchen…').fill('OF-1007');
  await expect(page.getByText('4 bestellt')).toBeVisible();
  await page.getByText(SKU).first().click();

  const hint = page.getByTestId('po-already-ordered-hint');
  await expect(hint).toContainText('Bereits 4 Stk. bei Mahle bestellt (PO-2026-0002)');
  await expect(hint.getByRole('link')).toHaveAttribute('href', '/purchase-orders/po-2026-0002');
  expect(errors).toEqual([]);
  await testInfo.attach('purchase-order-already-ordered-hint-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
});
