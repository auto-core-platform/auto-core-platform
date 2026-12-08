import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_INVENTORY } from './helpers/de-inventory';
import { DE_COMMON } from './helpers/de-common';
import { mockCursorList } from './utils/cursor-list-mock';
import { createMockInventoryItem } from './utils/mock-factories';
import { pageOverflow } from './utils/phone-layout';
import { mockInventoryPageChrome } from './utils/inventory-chrome-mock';
import { trackErrors } from './utils/track-errors';

const move = DE_INVENTORY.moveStock;
const MIN_TARGET = 44;

const items = [
  { ...createMockInventoryItem({ id: 'item-0001', sku: 'SKU-0001', name: 'Bremsscheibe vorn' }), default_location: 'Fach A1', default_locations: [{ warehouse_root_id: null, location_id: 'bin-b' }] },
  createMockInventoryItem({ id: 'item-0002', sku: 'SKU-0002', name: 'Bremsscheibe hinten' }),
];

async function openParts(page: Page, moveBodies: unknown[], moveStatus = 201) {
  await mockCursorList(page, { path: '/api/inventory', rows: items });
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
    route.fulfill({
      json: [
        { id: 'wh-1', name: 'Lager 1', code: 'W1', type: 'warehouse', parent_id: null },
        { id: 'bin-a', name: 'Fach A1', code: 'A1', type: 'bin', parent_id: 'wh-1' },
        { id: 'bin-b', name: 'Fach B2', code: 'B2', type: 'bin', parent_id: 'wh-1' },
      ],
    }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/item-0001/move'), async (route) => {
    moveBodies.push(route.request().postDataJSON());
    await route.fulfill(
      moveStatus === 201
        ? { status: 201, json: { movementGroupId: 'group-1', quantity: '3' } }
        : { status: moveStatus, json: { statusCode: moveStatus, code: 'STOCK_MOVE_INSUFFICIENT_AVAILABLE', message: 'too much' } },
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
      await pickBin(page, move.from, 'A1 — Fach A1');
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

  test('EMPTY: WHEN nothing is filled in THEN the dialog shows the validation message and posts nothing', async ({ page }, testInfo) => {
    const bodies: unknown[] = [];
    await openParts(page, bodies);

    const dialog = await selectFirstRow(page, true);
    await dialog.getByRole('button', { name: move.submit }).click();

    await expect(dialog.getByRole('alert')).toHaveText(move.validation);
    expect(bodies).toHaveLength(0);
    expect(await pageOverflow(page)).toBe(0);
    await testInfo.attach('umlagern-empty-validation-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('ERROR: WHEN the quantity exceeds the free stock THEN the refusal stays in the dialog', async ({ page }, testInfo) => {
    const bodies: unknown[] = [];
    await openParts(page, bodies, 422);

    const dialog = await selectFirstRow(page, true);
    await pickBin(page, move.from, 'A1 — Fach A1');
    await pickBin(page, move.to, 'B2 — Fach B2');
    await dialog.getByLabel(move.quantity).fill('99');
    await dialog.getByRole('button', { name: move.submit }).click();

    await expect(dialog.getByRole('alert')).toBeVisible();
    await expect(dialog).toBeVisible();
    expect(bodies).toHaveLength(1);
    expect(await pageOverflow(page)).toBe(0);
    await testInfo.attach('umlagern-refused-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });
});

test.describe('Umlagern default bin at 375px', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('WHEN Umlagern opens for an article with a default bin THEN "Nach" is prefilled and marked Standardplatz', async ({ page }, testInfo) => {
    const bodies: unknown[] = [];
    const errors = trackErrors(page);
    await mockInventoryPageChrome(page);
    await openParts(page, bodies);
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/item-0001'), (route) =>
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
      if (request.method() === 'POST' && request.url().includes('/api/inventory/item-0001/move')) moved = true;
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/item-0001'), (route) =>
      route.fulfill({
        json: { ...items[0], cost_price: 5, default_location: moved ? 'Fach B2' : 'Fach A1', revision: 2 },
      }),
    );
    const firstRow = page.locator('tr[data-table-row="true"]').first();
    await expect(firstRow).toContainText('Fach A1');

    const dialog = await selectFirstRow(page, false);
    await pickBin(page, move.from, 'A1 — Fach A1');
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
