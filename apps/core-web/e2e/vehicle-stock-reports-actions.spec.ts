import { expect, test } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { pageOverflow } from './utils/phone-layout';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';
import { trackErrors } from './utils/track-errors';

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

/** AUT-1717: the margin report shows the role each sale had when it was invoiced. */
const roleRow = (id: string, role: 'USED' | 'NEW' | 'DEMO' | null) => ({
  id, sale_number: id, vehicle_id: `v-${id}`, make: 'Audi', model: 'A4', year: 2024,
  inventory_role: role, invoice_date: '2026-10-05T00:00:00.000Z', sale_price: '9500.00',
  cost_basis_snapshot: '9000.00', gross_margin_eur: '500.00', gross_margin_percent: '5.26',
  days_to_sell: 10, margin_taxed: true,
});

for (const { name, width, height } of [
  { name: '375', width: 375, height: 800 },
  { name: '1280', width: 1280, height: 800 },
]) {
  test(`margin report shows New, Demo and Unknown roles per sale (${name})`, async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width, height });
    await ensureDefaultScopeContextHandshake(page);
    for (const path of ['/api/me/sites', '/api/saved-views']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
      );
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(AGE_REPORT) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/margin'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [roleRow('VS-N', 'NEW'), roleRow('VS-D', 'DEMO'), roleRow('VS-U', null)],
          meta: { total: 3, page: 1, limit: 25, pageSize: 25, totalPages: 1, pageCount: 1 },
          totals: { count: 3, gross_margin_total: '1500.00', gross_margin_average: '500.00', gross_margin_known_count: 3, gross_margin_unknown_count: 0, by_inventory_role: {} },
        }),
      }),
    );
    await page.goto('/vehicle-stock/reports');
    await page.getByRole('tab', { name: 'Rohertrag' }).click();

    const table = page.getByRole('table');
    await expect(table.getByText('Neu', { exact: true })).toBeVisible();
    await expect(table.getByText('Vorführwagen')).toBeVisible();
    await expect(table.getByText('Unbekannt')).toBeVisible();
    await expect(table.getByText('Gebraucht')).toHaveCount(0);
    expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0);
    expect(errors).toEqual([]);
    await testInfo.attach(`vehicle-stock-margin-roles-de-${name}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  });
}
