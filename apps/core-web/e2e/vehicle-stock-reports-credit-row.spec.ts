import { expect, test } from '@playwright/test';
import { mockVehicleStockReports } from './utils/vehicle-stock-reports-mocks';
import { trackErrors } from './utils/track-errors';
import { AutoCorePage } from './pom/AutoCorePage';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';

/** AUT-3607: a credit note of a later month is its own minus row with a link to the credit note. */
const CREDIT_ROW = {
  id: 'sale-1', sale_number: 'VS-2026-0001', vehicle_id: 'v-1', buyer_name: 'Max Muster',
  make: 'Volkswagen', model: 'Golf', year: 2021, inventory_role: 'USED',
  invoice_id: 'inv-1', invoice_number: 'RE-2026-0001', invoice_date: '2026-12-20T00:00:00.000Z',
  credit_note_id: 'cn-1', credit_note_number: 'CN-2026-0001',
  sale_price: '-11666.67', cost_basis_snapshot: '-10000.00', gross_margin_eur: '-1666.67', gross_margin_percent: null,
  days_to_sell: null, margin_taxed: true, site_id: null, seller_employee_id: null, seller_name: null,
};
const REPORT = {
  data: [CREDIT_ROW],
  meta: { total: 1, page: 1, limit: 25, pageSize: 25, totalPages: 1, pageCount: 1 },
  totals: {
    count: -1, gross_margin_total: '-1666.67', gross_margin_average: null, gross_margin_percent_average: null,
    sale_price_total: '-11666.67', days_to_sell_average: null,
    gross_margin_known_count: -1, gross_margin_unknown_count: 0, by_inventory_role: {},
    by_seller: [{ seller_employee_id: null, seller_name: null, count: -1, gross_margin_known_count: -1, gross_margin_total: '-1666.67', sale_price_total: '-11666.67' }],
  },
};
const URL = '/vehicle-stock/reports?tab=margin&from=2026-12-01&to=2026-12-31';

for (const { language, width, label } of [
  { language: 'de', width: 1280, label: 'Gutschrift CN-2026-0001 zu RE-2026-0001' },
  { language: 'de', width: 375, label: 'Gutschrift CN-2026-0001 zu RE-2026-0001' },
  { language: 'en', width: 1280, label: 'Credit note CN-2026-0001 for RE-2026-0001' },
]) {
  test(`margin report shows the credit note minus row (${language}, ${width})`, async ({ page }, testInfo) => {
    await page.addInitScript((value) => window.localStorage.setItem('acp:ui-language', value), language);
    await page.setViewportSize({ width, height: 900 });
    const errors = trackErrors(page);
    await mockVehicleStockReports(page, { marginReport: REPORT });
    await ensureDefaultScopeContextHandshake(page);
    for (const path of ['/api/saved-views', '/api/employees']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: path.endsWith('employees') ? '{"data":[]}' : '[]' }),
      );
    }
    await page.goto(URL);

    // Phone shows one tappable card per row, desktop a table with a link.
    const target = width < 768
      ? page.getByRole('button', { name: new RegExp(label) })
      : page.getByRole('link', { name: label });
    await expect(target).toBeVisible();
    if (width >= 768) await expect(target).toHaveAttribute('href', '/finance/credit-notes/cn-1');
    expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(page.getByTestId('margin-totals')).toContainText('-1');
    expect(errors).toEqual([]);
    await target.scrollIntoViewIfNeeded();
    await testInfo.attach(`margin-credit-row-${language}-${width}`, { body: await page.screenshot(), contentType: 'image/png' });

    await target.click();
    await expect(page).toHaveURL(/\/finance\/credit-notes\/cn-1$/);
  });
}
