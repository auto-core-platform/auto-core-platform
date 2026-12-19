import { test, expect, type Page } from '@playwright/test';
import { inventoryHistoryPage } from './helpers/inventory-history-page'
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_INVENTORY } from './helpers/de-inventory';
import { DE_COMMON } from './helpers/de-common';
import { mockCursorList } from './utils/cursor-list-mock';
import { createMockInventoryItem, createMockListResponse } from './utils/mock-factories';
import { pageOverflow } from './utils/phone-layout';
import { mockInventoryPageChrome } from './utils/inventory-chrome-mock';
import { trackErrors } from './utils/track-errors';

const move = DE_INVENTORY.moveStock;
const MIN_TARGET = 44;
const ITEM_ID = 'ca741728-ea90-55d8-a2e3-91ee29520c58';
const BIN_ID = 'bin-demo-1';

const stockRows = [
  { location_id: 'bin-a', location_code: 'A1', location_name: 'Fach A1', quantity_on_hand: 8, quantity_reserved: 0, last_movement_at: null },
  { location_id: 'bin-b', location_code: 'B2', location_name: 'Fach B2', quantity_on_hand: 5, quantity_reserved: 2, last_movement_at: null },
];

const binLocations = [
  { id: 'wh-1', name: 'Hauptlager', code: 'W1', type: 'warehouse', parent_id: null },
  { id: 'bin-a', name: 'Fach A1', code: 'A1', type: 'bin', parent_id: 'wh-1' },
  { id: 'bin-b', name: 'Fach B2', code: 'B2', type: 'bin', parent_id: 'wh-1' },
  { id: 'bin-c', name: 'General Bin', code: 'GB', type: 'bin', parent_id: 'wh-1' },
];

const items = [
  { ...createMockInventoryItem({ id: '00000000-0000-4000-8000-000000000001', sku: 'SKU-0001', name: 'Bremsscheibe vorn' }), default_location: 'Fach A1', default_locations: [{ warehouse_root_id: null, location_id: 'bin-b' }] },
  createMockInventoryItem({ id: '00000000-0000-4000-8000-000000000002', sku: 'SKU-0002', name: 'Bremsscheibe hinten' }),
];

async function openParts(page: Page, moveBodies: unknown[], moveStatus = 201, errorCode = 'STOCK_MOVE_INSUFFICIENT_AVAILABLE') {
  await mockCursorList(page, { path: '/api/inventory', rows: items });
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: binLocations }));
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/00000000-0000-4000-8000-000000000001/stock-by-location'), (route) =>
    route.fulfill({ json: stockRows }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/00000000-0000-4000-8000-000000000001/move'), async (route) => {
    moveBodies.push(route.request().postDataJSON());
    await route.fulfill(
      moveStatus === 201
        ? { status: 201, json: { movementGroupId: 'group-1', quantity: '3' } }
        : { status: moveStatus, json: { statusCode: moveStatus, code: errorCode, message: 'too much' } },
    );
  });
  await new AutoCorePage(page, 'Artikel').navigate('/inventory');
  await expect(page.getByRole('heading', { name: DE_INVENTORY.partsList.title })).toBeVisible();
}

async function selectFirstRow(page: Page, phone: boolean) {
  const selectRow = DE_COMMON.dataTable.selectRow;
  const first = phone
    ? page.locator('li[data-table-row="true"]').first().locator('label').filter({ has: page.getByRole('checkbox', { name: selectRow }) })
    : page.locator('tr[data-table-row="true"]').first().getByRole('checkbox', { name: selectRow });
  await first.click();
  const toolbar = page.getByRole('toolbar', { name: DE_COMMON.dataTable.actionBar.label });
  await toolbar.getByRole('button', { name: move.action }).click();
  return page.getByRole('dialog', { name: move.title });
}

async function pickBin(page: Page, label: string, option: string) {
  await page.getByRole('combobox', { name: label }).click();
  await page.getByRole('option', { name: option }).click();
}

async function expectTargets(dialog: ReturnType<Page['getByRole']>) {
  for (const control of [
    dialog.getByRole('combobox', { name: move.from }),
    dialog.getByLabel(move.quantity),
    dialog.getByRole('button', { name: move.submit }),
  ]) {
    expect((await control.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(MIN_TARGET);
  }
}

for (const viewport of [
  { name: '375', width: 375, height: 812, phone: true },
  { name: '1280', width: 1280, height: 800, phone: false },
]) {
  test.describe(`Umlagern at ${viewport.name}px`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('WHEN the source list opens THEN only bins with stock are offered, each with its free quantity', async ({ page }, testInfo) => {
      await openParts(page, []);
      const dialog = await selectFirstRow(page, viewport.phone);
      await dialog.getByRole('combobox', { name: move.from }).click();

      await expect(page.getByRole('option', { name: 'A1 — Fach A1 – 8 frei' })).toBeVisible();
      await expect(page.getByRole('option', { name: 'B2 — Fach B2 – 3 frei, 2 reserviert' })).toBeVisible();
      await expect(page.getByRole('option', { name: /General Bin/ })).toHaveCount(0);
      await expect(page.getByText('W1 — Hauptlager', { exact: true })).toBeVisible();
      await expect(page.getByText('Ohne Lager', { exact: true })).toHaveCount(0);
      await testInfo.attach(`umlagern-source-with-stock-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });
    });

    test('WHEN Umlagern is used THEN the dialog fits and posts the move', async ({ page }, testInfo) => {
      const bodies: unknown[] = [];
      await openParts(page, bodies);
      if (!viewport.phone) {
        await expect(page.getByRole('columnheader', { name: DE_INVENTORY.partsList.columns.defaultLocation })).toBeVisible();
        await expect(page.locator('tr[data-table-row="true"]').first()).toContainText('Fach A1');
        await testInfo.attach('inventory-default-bin-column-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
      }

      const dialog = await selectFirstRow(page, viewport.phone);
      await expect(dialog).toBeVisible();
      await pickBin(page, move.from, 'A1 — Fach A1 – 8 frei');
      await pickBin(page, move.to, 'B2 — Fach B2');
      await dialog.getByLabel(move.quantity).fill('3');
      await dialog.getByRole('checkbox', { name: move.setDefault }).click();
      if (viewport.phone) await expectTargets(dialog);
      expect(await pageOverflow(page)).toBe(0);
      await testInfo.attach(`umlagern-dialog-filled-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });

      await dialog.getByRole('button', { name: move.submit }).click();

      await expect(page.getByText(move.success)).toBeVisible();
      await expect(dialog).toBeHidden();
      expect(bodies).toEqual([{ fromLocationId: 'bin-a', toLocationId: 'bin-b', quantity: 3, setAsDefault: true }]);
      await testInfo.attach(`umlagern-posted-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  });
}

test.describe('Umlagern states at 375px', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('WHEN the quantity exceeds the free stock THEN the field reports it before submit and nothing is posted', { tag: ['@golden-stock'] }, async ({ page }, testInfo) => {
    const bodies: unknown[] = [];
    await openParts(page, bodies);

    const dialog = await selectFirstRow(page, true);
    await pickBin(page, move.from, 'A1 — Fach A1 – 8 frei');
    await pickBin(page, move.to, 'B2 — Fach B2');
    await dialog.getByLabel(move.quantity).fill('99');

    await expect(dialog.getByRole('alert')).toHaveText('Nur 8 frei an diesem Platz.');
    await expect(dialog.getByRole('button', { name: move.submit })).toBeDisabled();
    expect(bodies).toHaveLength(0);
    expect(await pageOverflow(page)).toBe(0);
    await testInfo.attach('umlagern-exceeds-free-de-375', { body: await page.screenshot(), contentType: 'image/png' });

    await dialog.getByRole('button', { name: move.all }).click();
    await expect(dialog.getByLabel(move.quantity)).toHaveValue('8');
    await expect(dialog.getByRole('button', { name: move.submit })).toBeEnabled();
    await testInfo.attach('umlagern-all-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });
});

test.describe('Korrigieren at 375px', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('WHEN a bin is chosen THEN the dialog shows its current stock', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockInventoryPageChrome(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/00000000-0000-4000-8000-000000000001'), (route) => route.fulfill({ json: items[0] }));
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/00000000-0000-4000-8000-000000000001/history'), (route) => route.fulfill({ json: inventoryHistoryPage([]) }));
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/00000000-0000-4000-8000-000000000001/stock-by-location'), (route) => route.fulfill({ json: stockRows }));
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/00000000-0000-4000-8000-000000000001/stock-other-sites'), (route) => route.fulfill({ json: [] }));
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: binLocations }));
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/00000000-0000-4000-8000-000000000001/adjustment-valuation'), (route) =>
      route.fulfill({ json: { unitCost: '5', valueSource: 'AVG', canOverrideValue: false } }),
    );
    await new AutoCorePage(page, '').navigate('/inventory/00000000-0000-4000-8000-000000000001/ledger');
    await page.getByRole('button', { name: DE_INVENTORY.actions.adjust, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: DE_INVENTORY.dialogs.adjustStock.title });

    await dialog.getByRole('combobox').first().click();
    await page.getByRole('option', { name: 'B2 — Fach B2' }).click();

    await expect(dialog.getByTestId('adjust-current-stock')).toHaveText('Aktueller Bestand: 5');
    expect(await pageOverflow(page)).toBe(0);
    expect(errors).toEqual([]);
    await testInfo.attach('korrigieren-current-stock-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });
});

test.describe('Korrigieren count conflict at 375px', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('WHEN the bin stock changes during a count THEN current stock and summary show the same new value', async ({ page }, testInfo) => {
    let onHand = 5;
    let conflicted = false;
    await mockInventoryPageChrome(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/00000000-0000-4000-8000-000000000001'), (route) => route.fulfill({ json: items[0] }));
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/00000000-0000-4000-8000-000000000001/history'), (route) => route.fulfill({ json: inventoryHistoryPage([]) }));
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/00000000-0000-4000-8000-000000000001/stock-by-location'), (route) =>
      route.fulfill({ json: stockRows.map((row) => (row.location_id === 'bin-b' ? { ...row, quantity_on_hand: onHand } : row)) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/00000000-0000-4000-8000-000000000001/stock-other-sites'), (route) => route.fulfill({ json: [] }));
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: binLocations }));
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/00000000-0000-4000-8000-000000000001/adjustment-valuation'), (route) =>
      route.fulfill({ json: { quantityOnHand: String(onHand), unitCost: '5', valueSource: 'AVG', canOverrideValue: false } }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/00000000-0000-4000-8000-000000000001/adjust'), (route) => {
      conflicted = true;
      onHand = 6;
      return route.fulfill({
        status: 409,
        json: { statusCode: 409, code: 'STOCK_ADJUST_COUNT_CONFLICT', message: 'conflict', locationName: 'Fach B2', available: '6' },
      });
    });
    await new AutoCorePage(page, '').navigate('/inventory/00000000-0000-4000-8000-000000000001/ledger');
    await page.getByRole('button', { name: DE_INVENTORY.actions.adjust, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: DE_INVENTORY.dialogs.adjustStock.title });

    await dialog.getByRole('combobox').first().click();
    await page.getByRole('option', { name: 'B2 — Fach B2' }).click();
    await dialog.getByRole('combobox').nth(1).click();
    await page.getByRole('option', { name: 'Inventurdifferenz' }).click();
    await dialog.getByLabel(DE_INVENTORY.dialogs.adjustStock.countedQuantity).fill('3');
    await expect(dialog.getByTestId('adjust-current-stock')).toHaveText('Aktueller Bestand: 5');
    await dialog.getByRole('button', { name: DE_INVENTORY.actions.applyAdjustment }).click();

    await expect.poll(() => conflicted).toBe(true);
    await expect(dialog.getByTestId('adjust-current-stock')).toHaveText('Aktueller Bestand: 6');
    await expect(dialog.getByTestId('adjust-count-summary')).toContainText('Aktuell: 6 Stk.');
    expect(await pageOverflow(page)).toBe(0);
    await testInfo.attach('korrigieren-count-conflict-same-stock-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  });
});

test.describe('Umlagern default bin at 375px', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('WHEN Umlagern opens for an article with a default bin THEN "Nach" is prefilled and marked Standardplatz', async ({ page }, testInfo) => {
    const bodies: unknown[] = [];
    const errors = trackErrors(page);
    await mockInventoryPageChrome(page);
    await openParts(page, bodies);
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/00000000-0000-4000-8000-000000000001'), (route) =>
      route.fulfill({ json: { ...items[0], cost_price: 5, revision: 2 } }),
    );

    const dialog = await selectFirstRow(page, true);
    await pickBin(page, move.from, 'Fach A1');

    await expect(dialog.getByRole('combobox', { name: move.to })).toContainText('Fach B2');
    await expect(dialog.getByText(move.defaultBin, { exact: true })).toBeVisible();
    expect(await pageOverflow(page)).toBe(0);
    await testInfo.attach('umlagern-to-prefilled-default-de-375', { body: await page.screenshot(), contentType: 'image/png' });

    await dialog.getByLabel(move.quantity).fill('3');
    await dialog.getByRole('button', { name: move.submit }).click();
    await expect(page.getByText(move.success)).toBeVisible();
    expect(bodies).toEqual([{ fromLocationId: 'bin-a', toLocationId: 'bin-b', quantity: 3, setAsDefault: false }]);
    expect(errors).toEqual([]);
  });

  test('WHEN the article has no default bin THEN "Nach" stays empty', async ({ page }, testInfo) => {
    await openParts(page, []);
    const phoneRow = page.locator('li[data-table-row="true"]').nth(1);
    await phoneRow
      .locator('label')
      .filter({ has: page.getByRole('checkbox', { name: DE_COMMON.dataTable.selectRow }) })
      .click();
    await page.getByRole('toolbar', { name: DE_COMMON.dataTable.actionBar.label }).getByRole('button', { name: move.action }).click();
    const dialog = page.getByRole('dialog', { name: move.title });

    await expect(dialog.getByRole('combobox', { name: move.to })).toContainText(move.selectBin);
    await expect(dialog.getByText(move.defaultBin, { exact: true })).toBeHidden();
    await testInfo.attach('umlagern-to-empty-no-default-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });
});

test.describe('Umlagern list refresh at 1280px', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('WHEN a move sets the default bin THEN the row shows the new Standardplatz without a reload', async ({ page }, testInfo) => {
    const bodies: unknown[] = [];
    const errors = trackErrors(page);
    await mockInventoryPageChrome(page);
    await openParts(page, bodies);
    let moved = false;
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().includes('/api/inventory/00000000-0000-4000-8000-000000000001/move')) moved = true;
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/00000000-0000-4000-8000-000000000001'), (route) =>
      route.fulfill({
        json: { ...items[0], cost_price: 5, default_location: moved ? 'Fach B2' : 'Fach A1', revision: 2 },
      }),
    );
    const firstRow = page.locator('tr[data-table-row="true"]').first();
    await expect(firstRow).toContainText('Fach A1');

    const dialog = await selectFirstRow(page, false);
    await pickBin(page, move.from, 'A1 — Fach A1 – 8 frei');
    await pickBin(page, move.to, 'B2 — Fach B2');
    await dialog.getByLabel(move.quantity).fill('3');
    await dialog.getByRole('checkbox', { name: move.setDefault }).click();
    await dialog.getByRole('button', { name: move.submit }).click();

    await expect(dialog).toBeHidden();
    await expect(firstRow).toContainText('Fach B2');
    await expect(firstRow).not.toContainText('Fach A1');
    expect(errors).toEqual([]);
    await testInfo.attach('umlagern-row-default-bin-updated-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });
});

test.describe('Einbuchen default bin (AUT-1443, mocked)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  async function openLedger(page: Page, defaultLocationId: string | null) {
    const item = {
      ...createMockInventoryItem({ id: ITEM_ID, sku: 'FILTER-DEMO-01', name: 'Demo oil filter', quantity_available: 0, status: 'OUT_OF_STOCK' }),
      cost_price: 4.5,
      default_locations: defaultLocationId ? [{ warehouse_root_id: null, location_id: defaultLocationId }] : [],
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
      route.fulfill({
        json: { user: { id: 'admin-user', email: 'admin@example.invalid' }, tenant: { id: 'tenant-demo', name: 'Demo tenant' }, activeRole: 'ADMIN' },
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}`), (route) => route.fulfill({ json: item }))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/history`), (route) => route.fulfill({ json: inventoryHistoryPage([]) }))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-by-location`), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/stock-other-sites`), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/adjustment-valuation`), (route) =>
      route.fulfill({ json: { unitCost: '4.5', valueSource: 'AVG', canOverrideValue: false } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) => route.fulfill({ json: createMockListResponse([item]) }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/auth/scope-context'), (route) => route.fulfill({ json: {} }))
    await mockInventoryPageChrome(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
      route.fulfill({
        json: [
          { id: BIN_ID, name: 'Demo bin A1', code: 'BIN-A1', type: 'bin' },
          { id: 'bin-demo-2', name: 'Demo bin B2', code: 'BIN-B2', type: 'bin' },
        ],
      }),
    )
    await page.goto(`/inventory/${ITEM_ID}/ledger?sku=${encodeURIComponent(item.sku)}`)
    await page.getByRole('button', { name: DE_INVENTORY.actions.receive }).click()
    return page.getByRole('dialog', { name: DE_INVENTORY.dialogs.receiveStock.title })
  }

  test('WHEN Einbuchen opens for an article with a default bin THEN "Lagerplatz" is prefilled and marked Standardplatz', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const dialog = await openLedger(page, 'bin-demo-2')

    await expect(dialog.getByRole('combobox')).toContainText('Demo bin B2')
    await expect(dialog.getByText(DE_INVENTORY.dialogs.receiveStock.defaultBin, { exact: true })).toBeVisible()
    expect(await pageOverflow(page)).toBe(0)
    expect(errors).toEqual([])
    await testInfo.attach('einbuchen-bin-prefilled-default-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the article has no default bin THEN "Lagerplatz" stays empty', async ({ page }, testInfo) => {
    const dialog = await openLedger(page, null)

    await expect(dialog.getByRole('combobox')).toContainText(DE_INVENTORY.dialogs.receiveStock.selectBin)
    await expect(dialog.getByText(DE_INVENTORY.dialogs.receiveStock.defaultBin, { exact: true })).toBeHidden()
    await testInfo.attach('einbuchen-bin-empty-no-default-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
