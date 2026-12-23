import { test, expect, type Page } from '@playwright/test';
import { inventoryHistoryPage } from './helpers/inventory-history-page';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_INVENTORY } from './helpers/de-inventory';
import { mockCursorList } from './utils/cursor-list-mock';
import { createMockInventoryItem } from './utils/mock-factories';
import { pageOverflow } from './utils/phone-layout';
import { mockInventoryPageChrome } from './utils/inventory-chrome-mock';
import { trackErrors } from './utils/track-errors';

const move = DE_INVENTORY.moveStock;
const DE_ENUMS = { TRANSFER_IN: 'Umlagerung (Eingang)' };
const ITEM_ID = 'be126c50-52d6-5dc7-b865-133ef00be69d';
const item = createMockInventoryItem({ id: ITEM_ID, sku: 'OF-1007-MAH', name: 'Ölfilter' });


async function mockBackend(page: Page, role: string, moveBodies: unknown[], counts = { detail: 0, history: 0 }) {
  await page.addInitScript((activeRole) => window.localStorage.setItem('e2e-active-role', activeRole), role);
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
    route.fulfill({ json: { user: { id: 'u1', email: 'user@example.invalid' }, tenant: { id: 't1', name: 'Demo' }, activeRole: role } }),
  );
  await mockInventoryPageChrome(page);
  await mockCursorList(page, { path: '/api/inventory', rows: [item] });
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
    route.fulfill({
      json: [
        { id: 'wh-1', name: 'Hauptlager', code: 'W1', type: 'warehouse', parent_id: null },
        { id: 'bin-a', name: 'Fach 01', code: 'A01', type: 'bin', parent_id: 'wh-1' },
        { id: 'bin-b', name: 'Fach 02', code: 'A02', type: 'bin', parent_id: 'wh-1' },
      ],
    }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}`), (route) => {
    counts.detail += 1;
    return route.fulfill({ json: { ...item, cost_price: 4.5, warehouse_location: moveBodies.length ? 'Regal A, Fach 02' : 'Regal A, Fach 01' } });
  });
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/history`), (route) => {
    counts.history += 1;
    const moved = moveBodies.length > 0;
    return route.fulfill({
      json: inventoryHistoryPage(
        moved
        ? [
            { id: 'mv-out', type: 'TRANSFER_OUT', quantity: '-1', createdAt: '2026-01-02T10:00:00.000Z', item: { sku: item.sku, name: item.name }, location: { name: 'Fach 01', code: 'A01' } },
            { id: 'mv-in', type: 'TRANSFER_IN', quantity: '1', createdAt: '2026-01-02T10:00:00.000Z', item: { sku: item.sku, name: item.name }, location: { name: 'Fach 02', code: 'A02' } },
          ]
        : [],
      ),
    });
  });
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-other-sites`), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-by-location`), (route) =>
    route.fulfill({
      json: [{ location_id: 'bin-a', location_code: 'A01', location_name: 'Fach 01', quantity_on_hand: 5, quantity_reserved: 0, last_movement_at: null }],
    }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/move`), async (route) => {
    moveBodies.push(route.request().postDataJSON());
    await route.fulfill({ status: 201, json: { movementGroupId: 'g1', quantity: '1' } });
  });
}

async function fillAndSubmit(page: Page) {
  const dialog = page.getByRole('dialog', { name: move.title });
  await expect(dialog).toBeVisible();
  await page.getByRole('combobox', { name: move.from }).click();
  await page.getByRole('option', { name: /A01 — Fach 01/ }).click();
  await page.getByRole('combobox', { name: move.to }).click();
  await page.getByRole('option', { name: /A02 — Fach 02/ }).click();
  await dialog.getByLabel(move.quantity).fill('1');
  await dialog.getByRole('button', { name: move.submit }).click();
  await expect(page.getByText(move.success)).toBeVisible();
  await expect(dialog).toBeHidden();
}

for (const viewport of [
  { name: '375', width: 375, height: 812 },
  { name: '1280', width: 1280, height: 800 },
]) {
  test.describe(`Umlagern entry points at ${viewport.name}px`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('WHEN sales opens the detail THEN Umlagern is offered and posts the move', { tag: ['@golden-stock'] }, async ({ page }, testInfo) => {
      const bodies: unknown[] = [];
      const counts = { detail: 0, history: 0 };
      const errors = trackErrors(page);
      await mockBackend(page, 'SALES', bodies, counts);
      await page.goto(`/inventory/${ITEM_ID}/ledger?sku=${encodeURIComponent(item.sku)}`);

      const button = page.getByRole('button', { name: move.action, exact: true }).first();
      await expect(button).toBeVisible();
      // Rounded: the browser can report a 44 px button as 43.99998 px.
      expect(Math.round((await button.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(viewport.width === 375 ? 44 : 28);
      await expect(page.getByRole('button', { name: DE_INVENTORY.actions.edit })).toHaveCount(0);
      expect(await pageOverflow(page)).toBe(0);
      await testInfo.attach(`umlagern-detail-sales-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });

      const before = { ...counts };
      await button.click();
      await fillAndSubmit(page);
      expect(bodies).toEqual([{ fromLocationId: 'bin-a', toLocationId: 'bin-b', quantity: 1, setAsDefault: false }]);
      // Bestandsbuch and Artikelinfo reload and show the booking / the new Lagerort.
      await expect(page.getByText(DE_ENUMS.TRANSFER_IN).locator('visible=true').first()).toBeVisible();
      await expect(page.getByText('Regal A, Fach 02').locator('visible=true').first()).toBeVisible();
      expect(counts.history).toBeGreaterThan(before.history);
      expect(counts.detail).toBeGreaterThan(before.detail);
      expect(errors).toEqual([]);
      // Full page: the Bestandsbuch row and the new Lagerort sit below the fold.
      await testInfo.attach(`umlagern-detail-posted-de-${viewport.name}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
    });

    test('WHEN a row menu is opened without a checkbox THEN Umlagern runs for that row', async ({ page }, testInfo) => {
      const bodies: unknown[] = [];
      const errors = trackErrors(page);
      await mockBackend(page, 'SALES', bodies);
      await page.goto('/inventory');
      await expect(page.getByRole('heading', { name: DE_INVENTORY.partsList.title })).toBeVisible();

      await page.getByRole('button', { name: /Aktionen für OF-1007-MAH/ }).first().click();
      await testInfo.attach(`umlagern-row-menu-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });
      await page.getByRole('menuitem', { name: move.action }).click();
      await fillAndSubmit(page);
      expect(bodies).toHaveLength(1);
      expect(errors).toEqual([]);
    });

    test('WHEN Strg+K is pressed on the detail without a selection THEN Umlagern opens the move dialog', async ({ page }, testInfo) => {
      const bodies: unknown[] = [];
      const errors = trackErrors(page);
      await mockBackend(page, 'SALES', bodies);
      // The palette preloads the workshop resources.
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill({ json: [] }));
      await page.goto(`/inventory/${ITEM_ID}/ledger?sku=${encodeURIComponent(item.sku)}`);
      await expect(page.getByText('Regal A, Fach 01').locator('visible=true').first()).toBeVisible();
      await page.keyboard.press('ControlOrMeta+k');
      const option = page.getByRole('option', { name: new RegExp(move.action) }).first();
      await expect(option).toBeVisible();
      await testInfo.attach(`umlagern-cmdk-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });
      await option.click();
      await expect(page.getByRole('dialog', { name: move.title })).toBeVisible();
      await testInfo.attach(`umlagern-cmdk-dialog-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });
      expect(errors).toEqual([]);
    });
  });
}
