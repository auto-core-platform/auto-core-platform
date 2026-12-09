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

for (const { name, width, height } of [
  { name: '375', width: 375, height: 800 },
  { name: '1280', width: 1280, height: 800 },
]) {
  test(`reports page: margin rows link sale, vehicle and invoice, row click opens the sale (${name})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height });
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(AGE_REPORT) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/margin'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MARGIN_ROW_REPORT) }),
    );
    await page.goto('/vehicle-stock/reports');
    await page.getByRole('tab', { name: 'Rohertrag' }).click();

    const saleLink = page.getByRole('link', { name: 'VS-2026-0001' });
    await expect(saleLink).toHaveAttribute('href', '/vehicle-stock/sales/sale-1');
    await expect(page.getByRole('link', { name: /Peugeot 3008/ })).toHaveAttribute('href', '/vehicle-stock/vehicle-1');
    await expect(page.getByRole('link', { name: 'RE-2026-0001' })).toHaveAttribute('href', '/sales/invoices/inv-1');
    const box = await saleLink.boundingBox();
    expect(box?.height ?? 0, 'link target height').toBeGreaterThanOrEqual(44);
    await saleLink.scrollIntoViewIfNeeded();
    await testInfo.attach(`vehicle-stock-reports-margin-links-de-${name}`, { body: await page.screenshot(), contentType: 'image/png' });

    await page.getByRole('cell', { name: /2\.985,00/ }).first().click();
    await expect(page).toHaveURL(/\/vehicle-stock\/sales\/sale-1$/);
    await testInfo.attach(`vehicle-stock-reports-margin-row-click-sale-de-${name}`, { body: await page.screenshot(), contentType: 'image/png' });
  });
}
