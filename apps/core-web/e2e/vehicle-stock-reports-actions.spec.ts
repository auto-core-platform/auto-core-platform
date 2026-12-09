import { expect, test } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { pageOverflow } from './utils/phone-layout';

/** AUT-1167: the reports page actions are registry actions; Cmd+K runs the same ones. */

const AGE_REPORT = {
  data: [],
  meta: { total: 75, page: 1, limit: 25, pageSize: 25, totalPages: 3, pageCount: 3 },
  summary: { over_90_count: 0, over_90_cost_basis: '0.00', bucket_counts: {} },
};
const MARGIN_REPORT = {
  data: [],
  meta: { total: 0, page: 1, limit: 25, pageSize: 25, totalPages: 0, pageCount: 0 },
  totals: { count: 0, gross_margin_total: '0.00', gross_margin_average: null, gross_margin_known_count: 0, gross_margin_unknown_count: 0, by_inventory_role: {} },
};

for (const { name, width, height } of [
  { name: '375', width: 375, height: 800 },
  { name: '1280', width: 1280, height: 800 },
]) {
  test(`reports page: Cmd+K switches to the margin report (${name})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height });
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(AGE_REPORT) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/margin'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MARGIN_REPORT) }),
    );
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

async function mockReports(page: import('@playwright/test').Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
    route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ...AGE_REPORT, data: [AGE_ROW], meta: { ...AGE_REPORT.meta, totalPages: 3, pageCount: 3 }, summary: AGE_SUMMARY }),
    }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/margin'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MARGIN_REPORT) }),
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
