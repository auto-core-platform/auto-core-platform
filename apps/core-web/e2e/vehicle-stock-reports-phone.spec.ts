import { expect, test, type Page, type Route } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { expectNoPageScroll } from './utils/phone-layout';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';
import { trackErrors } from './utils/track-errors';

/** AUT-1727: on a phone (390 px) the report rows are cards: vehicle and key figures without sideways swiping. */
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const META = { total: 1, page: 1, limit: 25, pageSize: 25, totalPages: 1, pageCount: 1 };
const AGE_ROW = {
  id: 'veh-volvo', make: 'Volvo', model: 'V60', year: 2021, vin: 'YV1ZW12345', plate: 'E12-5', inventory_role: 'USED',
  stock_status: 'IN_STOCK', days_in_stock: 220, cost_basis: '23500.00', asking_price: '25900.00', location: 'Hof Süd',
};
const MARGIN_ROW = {
  id: 'sale-1', sale_number: 'VS-2026-0042', vehicle_id: 'veh-peugeot', buyer_name: 'Erika Beispiel', make: 'Peugeot', model: '3008', year: 2020,
  inventory_role: 'USED', invoice_date: '2026-12-06T00:00:00.000Z', sale_price: '19250.00', cost_basis_snapshot: '16265.00',
  gross_margin_eur: '2985.00', gross_margin_percent: '15.50', days_to_sell: 41, margin_taxed: false,
};
const AGE_SUMMARY = { over_90_count: 1, over_90_cost_basis: '23500.00', bucket_counts: {} };
const TOTALS = { count: 1, gross_margin_total: '2985.00', gross_margin_average: '2985.00', gross_margin_known_count: 1, gross_margin_unknown_count: 0, by_inventory_role: {} };

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function mockApi(page: Page, opts: { empty?: boolean } = {}) {
  await ensureDefaultScopeContextHandshake(page);
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => json(route, []));
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => json(route, []));
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
    json(route, { data: opts.empty ? [] : [AGE_ROW], meta: META, summary: AGE_SUMMARY }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/margin'), (route) =>
    json(route, { data: opts.empty ? [] : [MARGIN_ROW], meta: META, totals: TOTALS }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-sales/sale-1'), (route) =>
    json(route, { id: 'sale-1', sale_number: 'VS-2026-0042', status: 'INVOICED', vehicle_id: 'veh-peugeot', customer_id: 'buyer-1', sale_price: 19250, buyer_is_consumer: true, trade_in_purchase: null, customer: { id: 'buyer-1', type: 'PRIVATE', first_name: 'Test', last_name: 'Customer', email: null } }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-peugeot/notices'), (route) => json(route, { data: [], open_count: 0 }));
  for (const id of ['veh-volvo', 'veh-peugeot']) {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${id}`), (route) =>
      json(route, { id, year: 2021, make: 'Volvo', model: 'V60', stock_status: 'IN_STOCK', inventory_role: 'USED', ledger_entries: [], purchases: [], sales: [], workshop_orders: [] }),
    );
  }
}

async function expectTapTarget(page: Page, name: RegExp) {
  const card = page.locator('[data-report-cards] button', { hasText: name });
  await expect(card).toBeVisible();
  expect((await card.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  return card;
}

test('Standzeit: card shows vehicle, days and cost basis and opens the vehicle (390)', async ({ page }, testInfo) => {
  const errors = trackErrors(page);
  await mockApi(page);
  await page.goto('/vehicle-stock/reports');
  const card = await expectTapTarget(page, /Volvo V60/);
  await expect(card).toContainText('E12-5');
  await expect(card).toContainText('220 Tage');
  await expect(card).toContainText('23.500');
  await expect(page.getByRole('table')).toBeHidden();
  await expectNoPageScroll(page);
  await testInfo.attach('vehicle-stock-reports-age-cards-de-390', { body: await page.screenshot(), contentType: 'image/png' });
  await card.tap();
  await expect(page).toHaveURL(/\/vehicle-stock\/veh-volvo$/);
  expect(errors).toEqual([]);
});

test('Rohertrag: card shows vehicle, gross margin EUR and percent, date and opens the sale (390)', async ({ page }, testInfo) => {
  const errors = trackErrors(page);
  await mockApi(page);
  await page.goto('/vehicle-stock/reports');
  await page.getByRole('tab', { name: 'Rohertrag' }).tap();
  const card = await expectTapTarget(page, /Peugeot 3008/);
  await expect(card).toContainText('2.985');
  await expect(card).toContainText('15,5');
  await expect(card).toContainText('VS-2026-0042');
  await expect(card).toContainText('Erika Beispiel');
  await expect(page.getByRole('table')).toBeHidden();
  await expectNoPageScroll(page);
  await testInfo.attach('vehicle-stock-reports-margin-cards-de-390', { body: await page.screenshot(), contentType: 'image/png' });
  await card.tap();
  await expect(page).toHaveURL(/\/vehicle-stock\/sales\/sale-1$/);
  expect(errors).toEqual([]);
});

test('empty report shows the empty message and no cards (390)', async ({ page }, testInfo) => {
  await mockApi(page, { empty: true });
  await page.goto('/vehicle-stock/reports');
  await expect(page.getByText('Keine Fahrzeuge für diese Auswahl.')).toBeVisible();
  await expect(page.locator('[data-report-cards] button')).toHaveCount(0);
  await testInfo.attach('vehicle-stock-reports-empty-de-390', { body: await page.screenshot(), contentType: 'image/png' });
});
