import { expect, test, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockListResponse, createMockVehicleStockRow } from './utils/mock-factories';
import { pageOverflow } from './utils/phone-layout';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';
import { trackErrors } from './utils/track-errors';

/** AUT-1696: no dead "Verkauft" filter; sold vehicles of a period are reachable from the stock list. */

const SALE_ROW = {
  id: 'sale-1', sale_number: 'VS-2026-0011', vehicle_id: 'veh-1', buyer_name: 'Erika Beispiel',
  make: 'Volvo', model: 'V60', year: 2021, inventory_role: 'USED', invoice_date: '2026-12-01T00:00:00.000Z',
  sale_price: '21000.00', cost_basis_snapshot: '19000.00', gross_margin_eur: '2000.00',
  gross_margin_percent: '9.52', days_to_sell: 34, margin_taxed: false,
};
const totals = (count: number) => ({
  count, gross_margin_total: count ? '2000.00' : '0.00', gross_margin_average: count ? '2000.00' : null,
  gross_margin_known_count: count, gross_margin_unknown_count: 0, by_inventory_role: {},
});

async function mockApis(page: Page, rows: unknown[]) {
  const json = (body: unknown) => (route: { fulfill: (o: object) => Promise<void> }) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await ensureDefaultScopeContextHandshake(page);
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), json([]));
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), json([]));
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), json({
    data: [],
    meta: { total: 0, page: 1, limit: 25, pageSize: 25, totalPages: 0, pageCount: 0 },
    summary: { over_90_count: 0, over_90_cost_basis: '0.00', bucket_counts: {} },
  }));
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock'), json(createMockListResponse([createMockVehicleStockRow()])));
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/margin'), json({
    data: rows,
    meta: { total: rows.length, page: 1, limit: 25, pageSize: 25, totalPages: rows.length ? 1 : 0, pageCount: rows.length ? 1 : 0 },
    totals: totals(rows.length),
  }));
}

for (const { name, width, height } of [
  { name: '375', width: 375, height: 800 },
  { name: '1280', width: 1280, height: 800 },
]) {
  test(`stock list: status filter has no Verkauft option and Verkäufe opens the sales list (${name})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height });
    const errors = trackErrors(page);
    await mockApis(page, [SALE_ROW]);
    await page.goto('/vehicle-stock');

    await page.getByRole('combobox', { name: 'Status filtern' }).click();
    await expect(page.getByRole('option', { name: 'Reserviert' })).toBeVisible();
    await expect(page.getByRole('option', { name: 'Verkauft' })).toHaveCount(0);
    await testInfo.attach(`vehicle-stock-filter-without-sold-de-${name}`, { body: await page.screenshot(), contentType: 'image/png' });
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Verkäufe' }).click();
    await expect(page).toHaveURL(/\/vehicle-stock\/reports\?tab=margin/);
    const table = page.getByRole('table');
    await expect(table.getByText('Erika Beispiel')).toBeVisible();
    await expect(table.getByText('VS-2026-0011')).toBeVisible();
    expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0);
    await testInfo.attach(`vehicle-stock-sales-list-de-${name}`, { body: await page.screenshot(), contentType: 'image/png' });

    await table.getByText('VS-2026-0011').click();
    await expect(page).toHaveURL(/\/vehicle-stock\/sales\/sale-1/);
    expect(errors).toEqual([]);
  });
}

test('sales list: empty period shows the empty state (375)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 800 });
  const errors = trackErrors(page);
  await mockApis(page, []);
  await page.goto('/vehicle-stock/reports?tab=margin');
  await expect(page.getByRole('tab', { name: 'Rohertrag' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('table').getByText('Erika Beispiel')).toHaveCount(0);
  await testInfo.attach('vehicle-stock-sales-list-empty-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  expect(errors).toEqual([]);
});
