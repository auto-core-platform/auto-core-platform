import { expect, test } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { pageOverflow } from './utils/phone-layout';

/** AUT-1723: asking price = listing price, else sale draft price; calculated gross profit per vehicle. */

const ROW = {
  make: 'VW', model: 'Golf', year: 2020, vin: null, plate: null, inventory_role: 'USED',
  stock_status: 'IN_STOCK', days_in_stock: 120, missing_stock_in_date: false,
  stock_in_date: '2026-08-01T00:00:00.000Z', age_bucket: '91_180', location: null,
};
const AGE_REPORT = {
  data: [
    { ...ROW, id: 'v-listing', make: 'Audi', model: 'A4', cost_basis: '18000.00', asking_price: '24990.00', asking_price_source: 'LISTING', calculated_profit: '2825.00' },
    { ...ROW, id: 'v-draft', cost_basis: '10000.00', asking_price: '12000.00', asking_price_source: 'SALE_DRAFT', calculated_profit: '1666.67' },
    { ...ROW, id: 'v-none', model: 'Polo', cost_basis: '5000.00', asking_price: null, asking_price_source: null, calculated_profit: null },
  ],
  meta: { total: 3, page: 1, limit: 25, pageSize: 25, totalPages: 1, pageCount: 1 },
  summary: { over_90_count: 3, over_90_cost_basis: '33000.00', page_calculated_profit_total: '4491.67', bucket_counts: {} },
};
const EMPTY_REPORT = {
  ...AGE_REPORT,
  data: [],
  meta: { total: 0, page: 1, limit: 25, pageSize: 25, totalPages: 0, pageCount: 0 },
  summary: { over_90_count: 0, over_90_cost_basis: '0.00', page_calculated_profit_total: '0.00', bucket_counts: {} },
};

for (const { name, width, height } of [
  { name: '375', width: 375, height: 800 },
  { name: '1280', width: 1280, height: 800 },
]) {
  test(`reports age tab: listing price, draft price and calculated profit (${name})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height });
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(AGE_REPORT) }),
    );
    await page.goto('/vehicle-stock/reports');

    if (width < 768) {
      const cards = page.locator('[data-report-cards="true"] li');
      await expect(cards.filter({ hasText: 'Audi A4' })).toContainText(/Angebotspreis\s€\s24\.990,00 · Kalk\. Rohertrag\s€\s2\.825,00/);
      await expect(cards.filter({ hasText: 'VW Golf' })).toContainText(/Angebotspreis\s€\s12\.000,00 · Kalk\. Rohertrag\s€\s1\.666,67/);
      await expect(cards.filter({ hasText: 'VW Polo' })).toContainText(/Angebotspreis\s—\s·\sKalk\. Rohertrag\s—/);
    } else {
      await expect(page.getByRole('columnheader', { name: 'Kalk. Rohertrag' })).toBeVisible();
      const listingRow = page.getByRole('row', { name: /Audi A4/ });
      await expect(listingRow.getByText(/24\.990,00/)).toHaveAttribute('title', 'Quelle: Inserat');
      await expect(listingRow.getByText(/2\.825,00/)).toBeVisible();
      const draftRow = page.getByRole('row', { name: /VW Golf/ });
      await expect(draftRow.getByText(/12\.000,00/)).toHaveAttribute('title', 'Quelle: Verkaufsentwurf');
      const noneRow = page.getByRole('row', { name: /VW Polo/ });
      await expect(noneRow.getByRole('cell').nth(7)).toHaveText('—');
      await expect(noneRow.getByRole('cell').nth(8)).toHaveText('—');
    }
    await expect(page.getByText(/Kalk\. Rohertrag \(Seite\): .*4\.491,67/)).toBeVisible();
    expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0);
    await testInfo.attach(`vehicle-stock-reports-asking-price-de-${name}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  });
}

test('reports age tab: empty state without vehicles (375)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(EMPTY_REPORT) }),
  );
  await page.goto('/vehicle-stock/reports');

  await expect(page.getByText('Keine Fahrzeuge für diese Auswahl.')).toBeVisible();
  await testInfo.attach('vehicle-stock-reports-asking-price-empty-de-375', { body: await page.screenshot(), contentType: 'image/png' });
});
