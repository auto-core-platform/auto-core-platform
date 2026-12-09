import { expect, test } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { pageOverflow } from './utils/phone-layout';
import { mockScopeContextHandshake } from './utils/scope-context-handshake';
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

/** AUT-1728: reports cover one site or all authorized sites; the page says which. */
const SITE_WIEN = { id: '11111111-1111-4111-8111-111111111111', code: 'W', name: 'Wien', legalEntityId: 'le-1' };
const SITE_GRAZ = { id: '22222222-2222-4222-8222-222222222222', code: 'G', name: 'Graz', legalEntityId: 'le-1' };

const SITE_AGE_REPORT = {
  meta: { total: 2, page: 1, limit: 25, pageSize: 25, totalPages: 1, pageCount: 1 },
  summary: { over_90_count: 0, over_90_cost_basis: '0.00', bucket_counts: {} },
};

function ageRow(id: string, siteId: string) {
  return {
    id, make: 'VW', model: 'Golf', year: 2020, vin: null, plate: null, inventory_role: 'USED', stock_status: 'IN_STOCK',
    days_in_stock: 10, missing_stock_in_date: false, stock_in_date: null, age_bucket: '0_30', cost_basis: '10000.00',
    asking_price: null, location: null, site_id: siteId,
  };
}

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
  test(`reports page: site selector shows all sites and one site (${name})`, async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width, height });
    await mockScopeContextHandshake(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([SITE_WIEN, SITE_GRAZ]) }),
    );
    const requestedSites: (string | null)[] = [];
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) => {
      const siteId = new URL(route.request().url()).searchParams.get('siteId');
      requestedSites.push(siteId);
      const data = siteId === SITE_GRAZ.id ? [ageRow('v-g', SITE_GRAZ.id)] : [ageRow('v-w', SITE_WIEN.id), ageRow('v-g', SITE_GRAZ.id)];
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...SITE_AGE_REPORT, data }) });
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/margin'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [],
          meta: { total: 0, page: 1, limit: 25, pageSize: 25, totalPages: 0, pageCount: 0 },
          totals: { count: 0, gross_margin_total: '0.00', gross_margin_average: null, gross_margin_known_count: 0, gross_margin_unknown_count: 0, by_inventory_role: {} },
        }),
      }),
    );
    await page.goto('/vehicle-stock/reports');

    const picker = page.getByRole('combobox', { name: 'Standort' });
    await expect(page.getByTestId('reports-site-scope')).toHaveCount(0);
    await picker.click();
    await page.getByRole('option', { name: 'Alle meine Standorte' }).click();
    await expect(page.getByTestId('reports-site-scope')).toHaveText('Alle Standorte');
    // 375px shows cards (site in the subtitle), wider screens the table with a site column.
    const siteView = width < 768 ? page.locator('#main-content') : page.getByRole('table');
    if (width >= 768) {
      await expect(page.getByRole('columnheader', { name: 'Standort', exact: true })).toBeVisible();
      await expect(page.getByRole('columnheader', { name: 'Stellplatz' })).toBeVisible();
    }
    await expect(siteView.getByText('Wien').first()).toBeVisible();
    await expect(siteView.getByText('Graz').first()).toBeVisible();
    expect(requestedSites).toContain('ALL');
    await testInfo.attach(`vehicle-stock-reports-all-sites-${name}`, { body: await page.screenshot(), contentType: 'image/png' });

    await picker.click();
    await page.getByRole('option', { name: 'Graz' }).click();
    await expect(page.getByTestId('reports-site-scope')).toHaveText('Standort: Graz');
    await expect(siteView.getByText('Wien')).toHaveCount(0);
    expect(requestedSites).toContain(SITE_GRAZ.id);
    expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0);
    expect(errors, 'console, page or network errors during the flow').toEqual([]);
    await testInfo.attach(`vehicle-stock-reports-one-site-${name}`, { body: await page.screenshot(), contentType: 'image/png' });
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
