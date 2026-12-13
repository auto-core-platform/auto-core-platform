import { expect, test } from '@playwright/test';
import { mockVehicleStockReports } from './utils/vehicle-stock-reports-mocks';

/** AUT-1732: the margin report names the tax scheme "Differenzbesteuert"/"Regelbesteuert", not "Marge"/"Standard". */

const META = { total: 2, page: 1, limit: 25, pageSize: 25, totalPages: 1, pageCount: 1 };
const row = (id: string, marginTaxed: boolean) => ({
  id, sale_number: `VK-${id}`, vehicle_id: `v-${id}`, buyer_name: 'Max Muster', make: 'Audi', model: 'A4', year: 2024,
  inventory_role: 'USED', invoice_date: '2026-10-05T00:00:00.000Z', sale_price: '9500.00',
  cost_basis_snapshot: '9000.00', gross_margin_eur: '500.00', gross_margin_percent: '5.26',
  days_to_sell: 10, margin_taxed: marginTaxed,
});
const MARGIN_REPORT = {
  data: [row('1', true), row('2', false)],
  meta: META,
  totals: { count: 2, gross_margin_total: '1000.00', gross_margin_average: '500.00', gross_margin_known_count: 2, gross_margin_unknown_count: 0, by_inventory_role: {} },
};

// The phone card list has no tax column, so the labels are only checked in the table layout.
test('margin report shows Differenzbesteuert and Regelbesteuert (1280)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mockVehicleStockReports(page, { marginReport: MARGIN_REPORT });
  await page.goto('/vehicle-stock/reports?tab=margin&from=2026-10-01&to=2026-12-31');
  const differenz = page.getByRole('cell', { name: 'Differenzbesteuert' });
  const regel = page.getByRole('cell', { name: 'Regelbesteuert' });
  // The column is the last one and can sit outside the scrolled table: bring it into view first.
  await regel.scrollIntoViewIfNeeded();
  await expect(page.getByRole('columnheader', { name: 'Besteuerung' })).toBeInViewport();
  await expect(differenz).toBeInViewport();
  await expect(regel).toBeInViewport();
  await expect(page.getByText('Marge', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Standard', { exact: true })).toHaveCount(0);
  await testInfo.attach('vehicle-stock-reports-tax-mode-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
});
