import { inventoryHistoryPage } from './helpers/inventory-history-page';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { mockCursorList } from './utils/cursor-list-mock';
import { createMockInventoryItem } from './utils/mock-factories';
import { pageOverflow } from './utils/phone-layout';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';

const ITEM_ID = 'e86f201f-a09c-5805-abb5-c7e0cc6321d1';
const item = createMockInventoryItem({ id: ITEM_ID, sku: 'OF-1007-MAH', name: 'Ölfilter', quantity_available: 13 });

function tx(id: string, extendedValue: string, location: { code: string; name: string }) {
  return {
    id,
    quantity: '-1',
    type: 'ADJUSTMENT',
    reference_id: 'manual-adjustment',
    reference: { kind: 'MANUAL_ADJUSTMENT', number: null, document_id: null },
    cost_basis: '10.75',
    extended_value: extendedValue,
    createdAt: '2026-11-20T10:00:00.000Z',
    item: { sku: item.sku, name: item.name },
    location,
  };
}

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

async function open(page: Page, rows: unknown[], detail: typeof item = item) {
  await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'ADMIN'));
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
    route.fulfill({ json: { user: { id: 'u1', email: 'user@example.invalid' }, tenant: { id: 't1', name: 'Demo' }, activeRole: 'ADMIN' } }),
  );
  await ensureDefaultScopeContextHandshake(page);
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }));
  }
  await mockCursorList(page, { path: '/api/inventory', rows: [item] });
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}`), (route) => route.fulfill({ json: { ...detail, cost_price: 4.5 } }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/history`), (route) => route.fulfill({ json: inventoryHistoryPage(rows) }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-by-location`), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-other-sites`), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: [] }));
  await page.goto(`/inventory/${ITEM_ID}/ledger?sku=${encodeURIComponent(item.sku)}`);
}

const detailItem = { ...item, brand: '', brand_id: undefined };

const rows = [
  tx('t1', '-1075', { code: 'TRANSIT', name: 'In Transit' }),
  tx('t2', '-10.75', { code: 'A01', name: 'Fach A01' }),
];

for (const viewport of [
  { name: '375', width: 375, height: 812, listId: 'inventory-ledger-mobile-list' },
  { name: '1280', width: 1280, height: 900, listId: 'inventory-ledger-table' },
]) {
  test.describe(`Lager Währung und Begriffe at ${viewport.name}px`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('WHEN -1075 is shown in the ledger THEN the shared de-AT format with the minus first is used and the transit location is German', async ({ page }, testInfo) => {
      await open(page, rows);
      const list = page.getByTestId(viewport.listId);
      await expect(list.getByText('-€ 1.075,00')).toBeVisible();
      await expect(list.getByText('-€ 10,75')).toBeVisible();
      await expect(list.getByText('TRANSIT — Unterwegs')).toBeVisible();
      await expect(page.getByText('In Transit')).toHaveCount(0);
      await expect(page.getByText(/- € |10,75 €/)).toHaveCount(0);
      expect(await pageOverflow(page)).toBe(0);
      await testInfo.attach(`lager-betrag-minus-vorn-de-${viewport.name}`, { body: await screenshotLedger(page, list), contentType: 'image/png' });
    });
  });
}

for (const viewport of [
  { name: '375', width: 375, height: 812 },
  { name: '1280', width: 1280, height: 900 },
]) {
  test.describe(`Teiledetail ohne Marke und englische Labels at ${viewport.name}px`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('WHEN the part detail opens in DE without a brand THEN no empty Marke label and no English term is shown', async ({ page }, testInfo) => {
      await open(page, rows, detailItem);
      await expect(page.getByText('OF-1007-MAH').first()).toBeVisible();
      await expect(page.getByText('Artikelnr.', { exact: true }).first()).toBeVisible();
      await expect(page.getByText('Marke', { exact: true })).toHaveCount(0);
      for (const english of ['SKU', 'MPN', 'In Transit']) {
        await expect(page.getByText(english)).toHaveCount(0);
      }
      expect(await pageOverflow(page)).toBe(0);
      await testInfo.attach(`teiledetail-ohne-marke-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  });
}
