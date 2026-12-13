import { expect, test, type Page, type Route } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';
import { mockVehicleStockReports } from './utils/vehicle-stock-reports-mocks';
import deVehicleStock from '../../../locales/de/vehicleStock.json' with { type: 'json' };

/** AUT-1737: salesperson on the sale and in the margin report (column, filter, totals per salesperson). */

const OWN_ID = 'e1e1e1e1-0000-4000-8000-000000000001';
const OTHER_ID = 'e2e2e2e2-0000-4000-8000-000000000002';
const META = { total: 2, page: 1, limit: 25, pageSize: 25, totalPages: 1, pageCount: 1 };
const EMPLOYEES = {
  data: [
    { id: OWN_ID, name: 'Anna Alt', role: 'SALES', isActive: true, sortOrder: 0, userId: 'e2e-test-user' },
    { id: OTHER_ID, name: 'Zora Zeller', role: 'SALES', isActive: true, sortOrder: 1, userId: null },
  ],
  meta: { total: 2, page: 1, limit: 100, pageSize: 100, totalPages: 1, pageCount: 1 },
};

function saleRow(id: string, sellerId: string, sellerName: string, net: string, margin: string) {
  return {
    id, sale_number: `VS-${id}`, vehicle_id: `veh-${id}`, buyer_name: 'Erika Beispiel', make: 'Peugeot', model: '3008', year: 2020,
    inventory_role: 'USED', invoice_id: `inv-${id}`, invoice_number: `RE-${id}`, invoice_date: '2026-12-06T00:00:00.000Z',
    sale_price: net, cost_basis_snapshot: '10000.00', gross_margin_eur: margin, gross_margin_percent: '10.00',
    days_to_sell: 12, margin_taxed: false, site_id: null, seller_employee_id: sellerId, seller_name: sellerName,
  };
}

const sumOf = (rows: ReturnType<typeof saleRow>[], key: 'sale_price' | 'gross_margin_eur') =>
  rows.reduce((sum, row) => sum + Number(row[key]), 0).toFixed(2);

function marginReport(rows: ReturnType<typeof saleRow>[], bySeller: unknown[]) {
  return {
    data: rows,
    meta: { ...META, total: rows.length },
    totals: {
      count: rows.length, gross_margin_total: sumOf(rows, 'gross_margin_eur'), gross_margin_average: rows.length ? (Number(sumOf(rows, 'gross_margin_eur')) / rows.length).toFixed(2) : null, gross_margin_known_count: rows.length,
      gross_margin_unknown_count: 0, sale_price_total: sumOf(rows, 'sale_price'), by_inventory_role: {}, by_seller: bySeller,
    },
  };
}

const BOTH = marginReport(
  [saleRow('1', OWN_ID, 'Anna Alt', '12000.00', '2000.00'), saleRow('2', OTHER_ID, 'Zora Zeller', '12000.00', '1000.00')],
  [
    { seller_employee_id: OWN_ID, seller_name: 'Anna Alt', count: 1, gross_margin_known_count: 1, gross_margin_total: '2000.00', sale_price_total: '12000.00' },
    { seller_employee_id: OTHER_ID, seller_name: 'Zora Zeller', count: 1, gross_margin_known_count: 1, gross_margin_total: '1000.00', sale_price_total: '12000.00' },
  ],
);
const ONLY_OTHER = marginReport(
  [saleRow('2', OTHER_ID, 'Zora Zeller', '12000.00', '1000.00')],
  [{ seller_employee_id: OTHER_ID, seller_name: 'Zora Zeller', count: 1, gross_margin_known_count: 1, gross_margin_total: '1000.00', sale_price_total: '12000.00' }],
);

const fulfillJson = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function mockEmployees(page: Page) {
  await ensureDefaultScopeContextHandshake(page);
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => fulfillJson(route, []));
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) => fulfillJson(route, EMPLOYEES));
}

test.describe('Seller on the sale', () => {
  test.use({ viewport: { width: 375, height: 844 } });

  test('a new sale preselects the signed-in user as seller and lists the other employees', async ({ page }, testInfo) => {
    await mockEmployees(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/vehicle-1'), (route) =>
      fulfillJson(route, { id: 'vehicle-1', year: 2022, make: 'Volvo', model: 'V60', stock_status: 'IN_STOCK', inventory_role: 'USED', cost_basis: 10000, ledger_entries: [], purchases: [], sales: [], workshop_orders: [] }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/vehicle-1/notices'), (route) => fulfillJson(route, { data: [], open_count: 0 }));
    await page.goto('/vehicle-stock/sales/new?vehicleId=vehicle-1');

    const seller = page.getByRole('combobox', { name: deVehicleStock.seller.label });
    await expect(seller).toHaveValue(OWN_ID);
    await expect(seller.locator('option')).toHaveText([deVehicleStock.seller.none, 'Anna Alt', 'Zora Zeller']);
    expect((await seller.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await seller.scrollIntoViewIfNeeded();
    await testInfo.attach('vehicle-sale-seller-prefilled-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });
});

test.describe('Margin report by seller', () => {
  test('shows the seller column and totals per seller (1280)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await mockEmployees(page);
    await mockVehicleStockReports(page, { marginReport: BOTH });
    await page.goto('/vehicle-stock/reports?tab=margin');

    const table = page.getByRole('table');
    await expect(table.getByRole('columnheader', { name: deVehicleStock.reports.marginTable.seller })).toBeVisible();
    await expect(table.getByText('Anna Alt')).toBeVisible();
    const totals = page.getByTestId('margin-seller-totals');
    await expect(totals.getByText('Anna Alt')).toBeVisible();
    await expect(totals.getByText('Zora Zeller')).toBeVisible();
    await testInfo.attach('margin-report-seller-column-and-totals-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('filtering by a seller sends the employee id and narrows rows and totals (375)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 900 });
    await mockEmployees(page);
    await mockVehicleStockReports(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/margin'), (route) =>
      fulfillJson(route, route.request().url().includes(`sellerEmployeeId=${OTHER_ID}`) ? ONLY_OTHER : BOTH),
    );
    await page.goto('/vehicle-stock/reports?tab=margin');

    const filter = page.getByRole('combobox', { name: deVehicleStock.seller.label });
    await expect(filter).toHaveValue('');
    await filter.selectOption(OTHER_ID);

    await expect.poll(() => page.url()).toContain(`seller=${OTHER_ID}`);
    const totals = page.getByTestId('margin-seller-totals');
    await expect(totals.getByText('Zora Zeller')).toBeVisible();
    await expect(totals.getByText('Anna Alt')).toHaveCount(0);
    await expect(page.getByTestId('margin-totals')).toContainText('12.000,00');
    await expect(page.locator('[data-report-cards] button')).toHaveCount(1);
    await totals.scrollIntoViewIfNeeded();
    await testInfo.attach('margin-report-seller-filtered-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  });

  test('a seller without sales in the period shows the empty state (375)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 900 });
    await mockEmployees(page);
    await mockVehicleStockReports(page, { marginReport: marginReport([], []) });
    await page.goto(`/vehicle-stock/reports?tab=margin&seller=${OTHER_ID}`);

    await expect(page.getByRole('combobox', { name: deVehicleStock.seller.label })).toHaveValue(OTHER_ID);
    await expect(page.getByText(deVehicleStock.reports.emptyMargin)).toBeVisible();
    await expect(page.getByTestId('margin-seller-totals')).toHaveCount(0);
    await page.getByText(deVehicleStock.reports.emptyMargin).scrollIntoViewIfNeeded();
    await testInfo.attach('margin-report-seller-empty-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  });

  test('a failed load shows the error with retry (375)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 900 });
    await mockEmployees(page);
    await mockVehicleStockReports(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/margin'), (route) =>
      fulfillJson(route, { statusCode: 500, message: 'boom' }, 500),
    );
    await page.goto(`/vehicle-stock/reports?tab=margin&seller=${OWN_ID}`);

    await expect(page.getByRole('alert')).toContainText(deVehicleStock.reports.loadError.title);
    await expect(page.getByTestId('margin-seller-totals')).toHaveCount(0);
    await testInfo.attach('margin-report-seller-error-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  });
});
