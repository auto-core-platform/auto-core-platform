import { expect, test } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { pageOverflow } from './utils/phone-layout';
import { ensureDefaultScopeContextHandshake, mockScopeContextHandshake } from './utils/scope-context-handshake';
import { trackErrors } from './utils/track-errors';
import { mockVehicleStockReports } from './utils/vehicle-stock-reports-mocks';

/** AUT-1167: the reports page actions are registry actions; Cmd+K runs the same ones. */

for (const { name, width, height } of [
  { name: '375', width: 375, height: 800 },
  { name: '1280', width: 1280, height: 800 },
]) {
  test(`reports page: Cmd+K switches to the margin report (${name})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height });
    await mockVehicleStockReports(page, { ageTotal: 75 });
    await page.goto('/vehicle-stock/reports');

    const ageTab = page.getByRole('tab', { name: 'Standzeit' });
    const marginTab = page.getByRole('tab', { name: 'Rohertrag' });
    await expect(ageTab).toHaveAttribute('data-action-id', 'vehicleStockReports.showAge');
    await expect(ageTab).toHaveAttribute('aria-selected', 'true');
    await testInfo.attach(`vehicle-stock-reports-age-${name}`, { body: await page.screenshot(), contentType: 'image/png' });

    await expect(page.locator('#main-content').getByRole('button', { name: 'Seitenleiste ein- oder ausblenden' })).toBeVisible();
    await page.keyboard.press('ControlOrMeta+k');
    await expect(page.getByRole('option', { name: /Weiter/ })).toBeEnabled();
    await expect(page.getByRole('option', { name: /Zurück/ })).toBeDisabled();
    await testInfo.attach(`vehicle-stock-reports-cmdk-open-${name}`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
    await page.getByRole('option', { name: /Rohertrag/ }).click();

    await expect(marginTab).toHaveAttribute('aria-selected', 'true');
    expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0);
    await testInfo.attach(`vehicle-stock-reports-margin-via-cmdk-${name}`, { body: await page.screenshot(), contentType: 'image/png' });
  });
}

const AGE_REPORT = {
  data: [],
  meta: { total: 0, page: 1, limit: 25, pageSize: 25, totalPages: 0, pageCount: 0 },
  summary: { over_90_count: 0, over_90_cost_basis: '0.00', bucket_counts: {} },
};
const MARGIN_ROW_REPORT = {
  data: [{
    id: 'sale-1', sale_number: 'VS-2026-0001', vehicle_id: 'vehicle-1', invoice_id: 'inv-1', invoice_number: 'RE-2026-0001',
    make: 'Peugeot', model: '3008', year: 2022, inventory_role: 'USED', invoice_date: '2026-10-05T00:00:00.000Z',
    sale_price: '9500.00', cost_basis_snapshot: '6515.00', gross_margin_eur: '2985.00',
    gross_margin_percent: '31.42', days_to_sell: 40, margin_taxed: false,
  }],
  meta: { total: 1, page: 1, limit: 25, pageSize: 25, totalPages: 1, pageCount: 1 },
  totals: { count: 1, gross_margin_total: '2985.00', gross_margin_average: '2985.00', gross_margin_known_count: 1, gross_margin_unknown_count: 0, by_inventory_role: {} },
};

const SALE_DETAIL = {
  id: 'sale-1', sale_number: 'VS-2026-0001', status: 'INVOICED', vehicle_id: 'vehicle-1', customer_id: 'buyer-1',
  sale_price: 9500, contract_concluded_at: '2026-10-01T00:00:00.000Z', handed_over_at: '2026-10-08T00:00:00.000Z',
  buyer_is_consumer: true, gewaehrleistung_shortened_negotiated: false, gewaehrleistung_note: null,
  garantie_months: null, garantie_terms: null, trade_in_purchase: null,
  customer: { id: 'buyer-1', type: 'PRIVATE', first_name: 'Test', last_name: 'Customer', email: null },
};
const SALE_VEHICLE = {
  id: 'vehicle-1', year: 2022, make: 'Peugeot', model: '3008', vin: null, plate: null, color: null,
  stock_status: 'SOLD', inventory_role: 'USED', mileage: null, cost_basis: 6515, first_registration_date: '2022-01-02',
  reserved_for_customer_id: null, location_id: null, key_number: null, registration_certificate_no: null,
  ledger_entries: [], purchases: [], sales: [], workshop_orders: [],
};

/** AUT-1720: report view state lives in the URL (Back, reload, shared links). */
const AGE_ROW = {
  id: 'vehicle-1', make: 'Audi', model: 'A4', year: 2020, vin: 'WAUZZZ8K0AA000001', plate: 'W-123AB',
  inventory_role: 'USED', stock_status: 'IN_STOCK', days_in_stock: 120, missing_stock_in_date: false,
  stock_in_date: '2026-08-01T00:00:00.000Z', age_bucket: '91_180', cost_basis: '12000.00', asking_price: '15000.00', location: 'Halle 1',
};
const AGE_SUMMARY = { over_90_count: 1, over_90_cost_basis: '12000.00', bucket_counts: {} };

/** Console errors, uncaught page errors and failed report responses of the flow (unmocked shell calls are noise). */
function trackFlowErrors(page: import('@playwright/test').Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('response', (response) => {
    if (response.status() >= 400 && response.url().includes('/api/vehicle-stock/reports')) errors.push(`${response.status()} ${response.url()}`);
  });
  return errors;
}

/** Shared sites/margin mocks plus a stock-age report with one row on three pages (the later route wins). */
async function mockReports(page: import('@playwright/test').Page) {
  await mockVehicleStockReports(page);
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
    route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({
        data: [AGE_ROW],
        meta: { total: 75, page: 1, limit: 25, pageSize: 25, totalPages: 3, pageCount: 3 },
        summary: AGE_SUMMARY,
      }),
    }),
  );
}

test('reports page: Über-90-Filter und Seite bleiben nach Zurück aus dem Fahrzeugdetail erhalten', async ({ page }, testInfo) => {
  const errors = trackFlowErrors(page);
  await mockReports(page);
  await page.goto('/vehicle-stock/reports');
  const over90 = page.getByRole('button', { name: /Über 90 Tage/ });
  await over90.click();
  await expect(page).toHaveURL(/bucket=over_90/);
  await page.getByRole('button', { name: /Weiter/ }).click();
  await expect(page).toHaveURL(/page=2/);
  await expect(page.getByText('Seite 2 von 3')).toBeVisible();
  await page.getByRole('row', { name: /Audi A4/ }).click();
  await expect(page).toHaveURL(/\/vehicle-stock\/vehicle-1/);
  await page.goBack();
  await expect(page).toHaveURL(/bucket=over_90/);
  await expect(page).toHaveURL(/page=2/);
  await expect(page.getByText('Seite 2 von 3')).toBeVisible();
  await expect(over90).toHaveClass(/bg-primary/);
  await expect(page.getByRole('button', { name: /^Alle/ })).not.toHaveClass(/bg-primary/);
  await expect(page.getByRole('row', { name: /Audi A4/ })).toHaveCount(1);
  await testInfo.attach('vehicle-stock-reports-over90-page2-after-back-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  expect(errors).toEqual([]);
});

test('reports page: Rohertrag-Zeitraum aus der URL öffnet den Rohertrag und bleibt nach Neuladen', async ({ page }, testInfo) => {
  const errors = trackFlowErrors(page);
  await mockReports(page);
  await page.goto('/vehicle-stock/reports?tab=margin&from=2026-10-01&to=2026-12-31');
  await expect(page.getByRole('tab', { name: 'Rohertrag' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel('Von')).toHaveValue('2026-10-01');
  await expect(page.getByLabel('Bis')).toHaveValue('2026-12-31');
  await page.reload();
  await expect(page.getByRole('tab', { name: 'Rohertrag' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel('Von')).toHaveValue('2026-10-01');
  await expect(page.getByLabel('Bis')).toHaveValue('2026-12-31');
  await testInfo.attach('vehicle-stock-reports-margin-q4-url-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  expect(errors).toEqual([]);
});

/** AUT-1722: the margin KPI row shows net revenue, average margin percent and days to sell. */
const MARGIN_KPI_REPORT = {
  data: [],
  meta: { total: 4, page: 1, limit: 25, pageSize: 25, totalPages: 1, pageCount: 1 },
  totals: {
    count: 4,
    gross_margin_total: '16568.33',
    gross_margin_average: '4142.08',
    gross_margin_percent_average: '18.85',
    sale_price_total: '87886.33',
    days_to_sell_average: '332.00',
    gross_margin_known_count: 4,
    gross_margin_unknown_count: 0,
    by_inventory_role: {},
  },
};

for (const { name, width, height } of [
  { name: '375', width: 375, height: 800 },
  { name: '1280', width: 1280, height: 800 },
]) {
  test(`reports page: load failure shows an error with retry on both tabs (${name})`, async ({ page }, testInfo) => {
    const unexpectedErrors: string[] = [];
    // Resource-load failures are judged per request below (the smoke shard has no backend, so unrelated unmocked calls answer 502).
    page.on('console', (message) => {
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) unexpectedErrors.push(message.text());
    });
    page.on('response', (response) => {
      const { pathname } = new URL(response.url());
      const forced = /\/api\/vehicle-stock\/reports\/(stock-age|margin)$/.test(pathname) && response.status() === 500;
      if (pathname.startsWith('/api/vehicle-stock/') && response.status() >= 400 && !forced) unexpectedErrors.push(`${response.status()} ${pathname}`);
    });
    page.on('pageerror', (error) => unexpectedErrors.push(error.message));
    await page.setViewportSize({ width, height });
    await mockScopeContextHandshake(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/margin'), (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }),
    );
    await page.goto('/vehicle-stock/reports');

    const alert = page.getByRole('alert').filter({ hasText: 'Bericht konnte nicht geladen werden' });
    await expect(alert).toBeVisible();
    await expect(alert.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Kennzahlen Standzeit' }).getByText('—')).toHaveCount(4);
    await expect(page.getByText('Keine Fahrzeuge für diese Auswahl.')).toHaveCount(0);
    await testInfo.attach(`vehicle-stock-reports-age-error-de-${name}`, { body: await page.screenshot(), contentType: 'image/png' });

    await page.getByRole('tab', { name: 'Rohertrag' }).click();
    await expect(alert).toBeVisible();
    await expect(alert.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();
    await expect(page.getByText('Rohertrag gesamt (—/— bekannt)')).toBeVisible();
    await expect(page.getByText('Keine Fahrzeuge für diese Auswahl.')).toHaveCount(0);
    await testInfo.attach(`vehicle-stock-reports-margin-error-de-${name}`, { body: await page.screenshot(), contentType: 'image/png' });

    const retried = page.waitForResponse((response) => /\/reports\/margin/.test(response.url()));
    await alert.getByRole('button', { name: 'Erneut versuchen' }).click();
    await retried;
    await expect(alert).toBeVisible();
    expect(unexpectedErrors, 'no console, page or vehicle-stock network errors besides the forced 500s').toEqual([]);
  });

  test(`reports page: margin rows link sale, vehicle and invoice, row click opens the sale (${name})`, async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width, height });
    await ensureDefaultScopeContextHandshake(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(AGE_REPORT) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/margin'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MARGIN_ROW_REPORT) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-sales/sale-1'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SALE_DETAIL) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/vehicle-1'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SALE_VEHICLE) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/vehicle-1/listing'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/vehicle-1/notices'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], open_count: 0 }) }),
    );
    await page.goto('/vehicle-stock/reports');
    await page.getByRole('tab', { name: 'Rohertrag' }).click();

    if (width >= 768) {
      const saleLink = page.getByRole('link', { name: 'VS-2026-0001' });
      await expect(saleLink).toHaveAttribute('href', '/vehicle-stock/sales/sale-1');
      await expect(page.getByRole('link', { name: /Peugeot 3008/ })).toHaveAttribute('href', '/vehicle-stock/vehicle-1');
      await expect(page.getByRole('link', { name: 'RE-2026-0001' })).toHaveAttribute('href', '/sales/invoices/inv-1');
      const box = await saleLink.boundingBox();
      expect(box?.height ?? 0, 'link target height').toBeGreaterThanOrEqual(44);
      expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0);
      await testInfo.attach(`vehicle-stock-reports-margin-links-de-${name}`, { body: await page.screenshot(), contentType: 'image/png' });
      await page.getByRole('cell', { name: /2\.985,00/ }).first().click();
    } else {
      // Phone: the report renders one tappable card per sale instead of the table.
      const card = page.getByRole('button', { name: /Peugeot 3008/ });
      await expect(card).toBeVisible();
      expect((await card.boundingBox())?.height ?? 0, 'card target height').toBeGreaterThanOrEqual(44);
      expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0);
      await testInfo.attach(`vehicle-stock-reports-margin-cards-de-${name}`, { body: await page.screenshot(), contentType: 'image/png' });
      await card.click();
    }
    await expect(page).toHaveURL(/\/vehicle-stock\/sales\/sale-1$/);
    await expect(page.getByRole('heading', { name: 'Fahrzeugverkauf', level: 1 })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Vertragsdatum' })).toHaveValue('2026-10-01');
    expect(errors, 'console or network errors').toEqual([]);
    await testInfo.attach(`vehicle-stock-reports-margin-row-click-sale-de-${name}`, { body: await page.screenshot(), contentType: 'image/png' });
  });
}

for (const { name, width, height } of [
  { name: '375', width: 375, height: 800 },
  { name: '1280', width: 1280, height: 800 },
]) {
  test(`reports page: margin KPI row shows revenue, margin percent and days to sell (${name})`, async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width, height });
    await mockScopeContextHandshake(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await mockVehicleStockReports(page, { marginReport: MARGIN_KPI_REPORT });
    await page.goto('/vehicle-stock/reports');
    await page.getByRole('tab', { name: 'Rohertrag' }).click();

    const kpis = page.getByTestId('margin-totals');
    await expect(kpis).toContainText('Nettoumsatz');
    await expect(kpis).toContainText('87.886,33');
    await expect(kpis).toContainText('Rohertrag Ø %');
    await expect(kpis).toContainText(/18,9\s?%/);
    await expect(kpis).toContainText('Ø Standzeit bis Verkauf');
    await expect(kpis).toContainText('332 Tage');
    expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0);
    expect(errors, 'console, page or network errors during the flow').toEqual([]);
    await testInfo.attach(`vehicle-stock-reports-margin-kpis-de-${name}`, { body: await page.screenshot(), contentType: 'image/png' });
  });
}
