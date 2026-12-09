import { expect, test } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { pageOverflow } from './utils/phone-layout';

/** AUT-1721: the age report shows stock totals above the table, from the API aggregate. */

const AGE_REPORT = {
  data: [],
  meta: { total: 9, page: 1, limit: 25, pageSize: 25, totalPages: 1, pageCount: 1 },
  summary: {
    over_90_count: 3,
    over_90_cost_basis: '53750.00',
    bucket_counts: { '0_30': 2, '31_60': 2, '61_90': 2, '91_180': 2, over_180: 1 },
    totals: {
      count: 9,
      cost_basis: '148424.00',
      average_days_in_stock: 72.4,
      over_90_count: 3,
      over_90_cost_basis: '53750.00',
      over_90_share_percent: 33.3,
    },
  },
};

for (const { name, width, height } of [
  { name: '375', width: 375, height: 800 },
  { name: '1280', width: 1280, height: 800 },
]) {
  test.describe(`age totals (${name})`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
      );
    });

    test(`WHEN the age report loads THEN the totals row shows count, value, average and over-90 share (${name})`, async ({ page }, testInfo) => {
      await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(AGE_REPORT) }),
      );
      await page.goto('/vehicle-stock/reports');

      const totals = page.getByRole('group', { name: 'Kennzahlen Standzeit' });
      await expect(totals).toContainText('Fahrzeuge: 9');
      await expect(totals).toContainText(/Bestandswert: €\s148\.424,00/);
      await expect(totals).toContainText('Ø Standtage: 72 Tage');
      await expect(totals).toContainText(/Über 90 Tage: 3 · €\s53\.750,00 · 33,3\s?%/);
      expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0);
      await testInfo.attach(`vehicle-stock-age-totals-de-${name}`, { body: await page.screenshot(), contentType: 'image/png' });
    });

    test(`WHEN the age report fails THEN the totals row shows em dashes, not 0 (${name})`, async ({ page }, testInfo) => {
      let hits = 0;
      await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) => {
        hits += 1;
        return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'boom' }) });
      });
      await page.goto('/vehicle-stock/reports');

      // The query client retries once: wait until both 500s are in and the skeleton is gone.
      await expect.poll(() => hits).toBeGreaterThanOrEqual(2);
      await expect(page.locator('tbody .animate-pulse')).toHaveCount(0);
      const totals = page.getByRole('group', { name: 'Kennzahlen Standzeit' });
      await expect(totals).toContainText('Fahrzeuge: —');
      await expect(totals).toContainText('Bestandswert: —');
      await expect(totals).not.toContainText('€ 0,00');
      await expect(page.getByText('Fahrzeuge · Kostenbasis')).toHaveCount(0);
      await testInfo.attach(`vehicle-stock-age-totals-error-de-${name}`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  });
}
