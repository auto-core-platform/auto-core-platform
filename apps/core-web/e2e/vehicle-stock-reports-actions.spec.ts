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

/** AUT-1717: the margin report shows the role each sale had when it was invoiced. */
const roleRow = (id: string, role: 'USED' | 'NEW' | 'DEMO' | null) => ({
  id, sale_number: id, vehicle_id: `v-${id}`, buyer_name: 'Max Muster', make: 'Audi', model: 'A4', year: 2024,
  inventory_role: role, invoice_date: '2026-10-05T00:00:00.000Z', sale_price: '9500.00',
  cost_basis_snapshot: '9000.00', gross_margin_eur: '500.00', gross_margin_percent: '5.26',
  days_to_sell: 10, margin_taxed: true,
});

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

for (const { name, width, height } of [
  { name: '375', width: 375, height: 800 },
  { name: '1280', width: 1280, height: 800 },
]) {
  test(`margin report shows New, Demo and Unknown roles per sale (${name})`, async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width, height });
    await mockScopeContextHandshake(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await mockVehicleStockReports(page, {
      marginReport: {
        data: [roleRow('VS-N', 'NEW'), roleRow('VS-D', 'DEMO'), roleRow('VS-U', null)],
        meta: { total: 3, page: 1, limit: 25, pageSize: 25, totalPages: 1, pageCount: 1 },
        totals: { count: 3, gross_margin_total: '1500.00', gross_margin_average: '500.00', gross_margin_known_count: 3, gross_margin_unknown_count: 0, by_inventory_role: {} },
      },
    });
    await page.goto('/vehicle-stock/reports');
    await page.getByRole('tab', { name: 'Rohertrag' }).click();

    // Phones show cards, wider screens the table; both name the role of each sale.
    const results = page.locator('#main-content').getByRole(width < 768 ? 'list' : 'table');
    await expect(results).toContainText('Neu');
    await expect(results).toContainText('Vorführwagen');
    await expect(results).toContainText('Unbekannt');
    await expect(results).not.toContainText('Gebraucht');
    expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0);
    expect(errors).toEqual([]);
    await testInfo.attach(`vehicle-stock-margin-roles-de-${name}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  });
}
