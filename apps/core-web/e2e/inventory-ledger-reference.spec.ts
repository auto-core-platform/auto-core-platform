import { inventoryHistoryPage } from './helpers/inventory-history-page';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { mockCursorList } from './utils/cursor-list-mock';
import { createMockInventoryItem } from './utils/mock-factories';
import { pageOverflow } from './utils/phone-layout';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';
import { trackErrors } from './utils/track-errors';

const ITEM_ID = 'e86f201f-a09c-5805-abb5-c7e0cc6321d1';
const GROUP_ID = 'f48bcd62-9dcf-404f-b402-a65a58bf76f5';
const item = createMockInventoryItem({ id: ITEM_ID, sku: 'OF-1007-MAH', name: 'Ölfilter', quantity_available: 13 });

function tx(id: string, type: string, referenceId: string, reference: object, createdAt: string) {
  return {
    id,
    quantity: '2',
    type,
    reference_id: referenceId,
    reference,
    cost_basis: '4.5',
    extended_value: '9',
    createdAt,
    item: { sku: item.sku, name: item.name },
    location: { name: 'A01' },
  };
}

const history = [
  tx('t1', 'PURCHASE_RECEIPT', 'manual-receipt', { kind: 'MANUAL_RECEIPT', number: null, document_id: null }, '2026-11-20T10:00:00.000Z'),
  tx('t2', 'ADJUSTMENT', 'manual-adjustment', { kind: 'MANUAL_ADJUSTMENT', number: null, document_id: null }, '2026-11-20T11:00:00.000Z'),
  tx('t3', 'ADJUSTMENT', 'SEED_SCRIPT', { kind: 'OPENING_STOCK', number: null, document_id: null }, '2026-11-20T12:00:00.000Z'),
  tx('t4', 'TRANSFER_IN', GROUP_ID, { kind: 'TRANSFER', number: null, document_id: null }, '2026-11-20T13:00:00.000Z'),
  tx('t5', 'PURCHASE_RECEIPT', 'PO-2026-0003', { kind: 'PURCHASE_ORDER', number: 'PO-2026-0003', document_id: 'po-1' }, '2026-11-20T14:00:00.000Z'),
  tx('t7', 'SALE_ISSUE', 'RE-2026-0042', { kind: 'INVOICE', number: 'RE-2026-0042', document_id: 'inv-1' }, '2026-11-20T16:00:00.000Z'),
  tx('t8', 'PURCHASE_RECEIPT', 'LS-4711', { kind: 'DELIVERY_NOTE', number: 'LS-4711', document_id: null }, '2026-11-20T17:00:00.000Z'),
  tx('t10', 'TRANSFER_OUT', 'ST-1', { kind: 'STOCK_TRANSFER', number: 'ST-2026-0001', document_id: 'st-1' }, '2026-11-20T18:00:00.000Z'),
  tx('t11', 'ADJUSTMENT', 'CNT-2026-0001', { kind: 'INVENTORY_COUNT', number: 'CNT-2026-0001', document_id: 'cnt-1' }, '2026-11-20T19:00:00.000Z'),
  tx('t6', 'WORKSHOP_CONSUMPTION', 'WO-CONSUME-x', { kind: 'WORK_ORDER', number: 'WO-2026-0001', document_id: 'wo-1' }, '2026-11-20T15:00:00.000Z'),
];

/**
 * The page scrolls inside an inner container and fixed bars (top bar, bottom nav) cover rows, so a plain
 * screenshot misses the ledger. Grow the viewport to fit the element, hide the fixed bars, then capture it.
 */
async function screenshotLedger(page: Page, ledger: Locator) {
  const box = await ledger.boundingBox();
  const size = page.viewportSize();
  if (box && size) await page.setViewportSize({ width: size.width, height: Math.ceil(box.y + box.height) + 400 });
  await page.addStyleTag({ content: '.fixed:not(:has([data-testid])) { display: none !important; }' });
  await ledger.scrollIntoViewIfNeeded();
  // Let the resized layout paint before capturing (the first capture of a run was blank without this).
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await expect(ledger).toBeInViewport();
  const area = await ledger.boundingBox();
  const body = area ? await page.screenshot({ clip: area }) : await ledger.screenshot();
  if (size) await page.setViewportSize(size);
  return body;
}

async function open(page: Page, rows: unknown[]) {
  await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'ADMIN'));
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
    route.fulfill({ json: { user: { id: 'u1', email: 'user@example.invalid' }, tenant: { id: 't1', name: 'Demo' }, activeRole: 'ADMIN' } }),
  );
  await ensureDefaultScopeContextHandshake(page);
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }));
  }
  await mockCursorList(page, { path: '/api/inventory', rows: [item] });
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}`), (route) => route.fulfill({ json: { ...item, cost_price: 4.5 } }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/history`), (route) => route.fulfill({ json: inventoryHistoryPage(rows) }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-by-location`), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-other-sites`), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: [] }));
  await page.goto(`/inventory/${ITEM_ID}/ledger?sku=${encodeURIComponent(item.sku)}`);
}

for (const viewport of [
  { name: '375', width: 375, height: 812, listId: 'inventory-ledger-mobile-list' },
  { name: '1280', width: 1280, height: 900, listId: 'inventory-ledger-table' },
]) {
  test.describe(`Bestandsbuch Referenz at ${viewport.name}px`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('WHEN the ledger opens THEN references are translated, linked and never raw', async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await open(page, history);
      const list = page.getByTestId(viewport.listId);
      await expect(list.getByText('Manuell eingebucht')).toBeVisible();
      await expect(list.getByText('Manuelle Korrektur')).toBeVisible();
      await expect(list.getByText('Anfangsbestand')).toBeVisible();
      await expect(list.getByText('Umlagerung', { exact: true })).toBeVisible();
      await expect(list.getByRole('link', { name: 'Bestellung PO-2026-0003' })).toHaveAttribute('href', '/purchase-orders/po-1');
      await expect(list.getByRole('link', { name: 'Auftrag WO-2026-0001' })).toHaveAttribute('href', '/workshop/orders/wo-1');
      await expect(list.getByRole('link', { name: 'Rechnung RE-2026-0042' })).toHaveAttribute('href', '/sales/invoices/inv-1');
      await expect(list.getByRole('link', { name: 'Umlagerung ST-2026-0001' })).toHaveAttribute('href', '/stock-transfers/st-1');
      await expect(list.getByRole('link', { name: 'Inventur CNT-2026-0001' })).toHaveAttribute('href', '/inventory-counts/cnt-1');
      await expect(list.getByText('Lieferschein LS-4711')).toBeVisible();
      for (const raw of ['manual-receipt', 'manual-adjustment', 'SEED_SCRIPT', GROUP_ID]) {
        await expect(page.getByText(raw)).toHaveCount(0);
      }
      expect(await pageOverflow(page)).toBe(0);
      await testInfo.attach(`ledger-reference-translated-de-${viewport.name}`, { body: await screenshotLedger(page, list), contentType: 'image/png' });
      expect(errors).toEqual([]);
    });
  });
}

test.describe('Bestandsbuch Referenz in English', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('WHEN the ledger opens in EN THEN references are translated, linked and never raw', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'));
    await open(page, history);
    const list = page.getByTestId('inventory-ledger-mobile-list');
    await expect(list.getByText('Manual receipt')).toBeVisible();
    await expect(list.getByText('Opening stock')).toBeVisible();
    await expect(list.getByText('Bin transfer')).toBeVisible();
    await expect(list.getByText('Delivery note LS-4711')).toBeVisible();
    await expect(list.getByRole('link', { name: 'Purchase order PO-2026-0003' })).toHaveAttribute('href', '/purchase-orders/po-1');
    await expect(list.getByRole('link', { name: 'Work order WO-2026-0001' })).toHaveAttribute('href', '/workshop/orders/wo-1');
    await expect(list.getByRole('link', { name: 'Invoice RE-2026-0042' })).toHaveAttribute('href', '/sales/invoices/inv-1');
    for (const raw of ['manual-receipt', 'manual-adjustment', 'SEED_SCRIPT', GROUP_ID]) {
      await expect(page.getByText(raw)).toHaveCount(0);
    }
    expect(await pageOverflow(page)).toBe(0);
    await testInfo.attach('ledger-reference-translated-en-375', { body: await screenshotLedger(page, list), contentType: 'image/png' });
    expect(errors).toEqual([]);
  });
});

test.describe('Bestandsbuch Referenz empty and unknown', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('EMPTY: WHEN there are no postings THEN the empty text shows', async ({ page }, testInfo) => {
    await open(page, []);
    const empty = page.getByText('Noch keine Buchungen im Bestandsbuch.').first();
    await expect(empty).toBeVisible();
    await testInfo.attach('ledger-reference-empty-de-375', { body: await screenshotLedger(page, empty.locator('..')), contentType: 'image/png' });
  });

  test('UNKNOWN: WHEN a reference is not classifiable THEN a neutral label shows, not the raw value', async ({ page }, testInfo) => {
    await open(page, [tx('t9', 'ADJUSTMENT', 'weird-code', { kind: 'OTHER', number: null, document_id: null }, '2026-11-20T10:00:00.000Z')]);
    const list = page.getByTestId('inventory-ledger-mobile-list');
    await expect(list.getByText('Sonstige Buchung')).toBeVisible();
    await expect(page.getByText('weird-code')).toHaveCount(0);
    await testInfo.attach('ledger-reference-other-de-375', { body: await screenshotLedger(page, list), contentType: 'image/png' });
  });
});

for (const viewport of [
  { name: '375', width: 375, height: 812, listId: 'inventory-ledger-mobile-list' },
  { name: '1280', width: 1280, height: 900, listId: 'inventory-ledger-table' },
]) {
  test.describe(`Bestandsbuch Währungsformat at ${viewport.name}px`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('WHEN a row has cost and a negative value THEN both use the same currency format', async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      const row = {
        ...tx('t12', 'SALE_ISSUE', 'RE-2026-0042', { kind: 'INVOICE', number: 'RE-2026-0042', document_id: 'inv-1' }, '2026-11-20T10:00:00.000Z'),
        cost_basis: '17',
        extended_value: '-51',
      };
      await open(page, [row]);
      const list = page.getByTestId(viewport.listId);
      await expect(list).toContainText('€ 17,00');
      await expect(list).toContainText('-€ 51,00');
      await expect(list).not.toContainText('17,00 €');
      expect(await pageOverflow(page)).toBe(0);
      await testInfo.attach(`ledger-currency-format-de-${viewport.name}`, { body: await screenshotLedger(page, list), contentType: 'image/png' });
      expect(errors).toEqual([]);
    });
  });
}
