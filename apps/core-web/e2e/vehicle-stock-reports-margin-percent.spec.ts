import { expect, test } from '@playwright/test';
import { mockVehicleStockReports } from './utils/vehicle-stock-reports-mocks';

/** AUT-1733: margin percent column shows one fixed decimal, right-aligned, and names its base (net sales) in the header. */

const META = { total: 2, page: 1, limit: 25, pageSize: 25, totalPages: 1, pageCount: 1 };
const sale = (id: string, percent: string) => ({
  id, sale_number: `VK-${id}`, buyer_name: 'Max Muster', vehicle_id: `v-${id}`, make: 'VW', model: 'Golf', year: 2020,
  inventory_role: 'USED', invoice_date: '2026-10-05T00:00:00.000Z', sale_price: '20000.00', cost_basis_snapshot: '16000.00',
  gross_margin_eur: '4000.00', gross_margin_percent: percent, days_to_sell: 40, margin_taxed: false,
});
const MARGIN_REPORT = {
  data: [sale('1', '15.46'), sale('2', '21.50')],
  meta: META,
  totals: { count: 2, gross_margin_total: '8000.00', gross_margin_average: '4000.00', gross_margin_known_count: 2, gross_margin_unknown_count: 0, by_inventory_role: {} },
};

test.describe('margin percent column', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('shows one decimal for every value, right-aligned, with the sales base in the header (1280)', async ({ page }, testInfo) => {
    await mockVehicleStockReports(page, { marginReport: MARGIN_REPORT });
    await page.goto('/vehicle-stock/reports');
    await page.getByRole('tab', { name: 'Rohertrag' }).click();

    await expect(page.getByRole('columnheader', { name: /Rohertrag % v\. Umsatz/ })).toBeVisible();
    for (const text of [/^15,5\s%$/, /^21,5\s%$/]) {
      const cell = page.getByRole('cell', { name: text });
      await expect(cell).toBeVisible();
      await expect(cell).toHaveCSS('text-align', 'right');
    }
    await page.getByRole('cell', { name: /^15,5\s%$/ }).scrollIntoViewIfNeeded();
    await testInfo.attach('vehicle-stock-margin-percent-fixed-decimal-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });
});

test.describe('margin percent column on a phone', () => {
  test.use({ viewport: { width: 375, height: 800 } });

  test('card shows the percent with one decimal (375)', async ({ page }, testInfo) => {
    await mockVehicleStockReports(page, { marginReport: MARGIN_REPORT });
    await page.goto('/vehicle-stock/reports');
    await page.getByRole('tab', { name: 'Rohertrag' }).click();

    await expect(page.locator('[data-report-cards] li').first()).toContainText(/15,5\s%/);
    await expect(page.locator('[data-report-cards] li').nth(1)).toContainText(/21,5\s%/);
    await page.locator('[data-report-cards]').evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await testInfo.attach('vehicle-stock-margin-percent-cards-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });
});
