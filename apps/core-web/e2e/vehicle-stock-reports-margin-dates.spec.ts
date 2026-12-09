import { expect, test } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';

/** AUT-1715: the margin report defaults "Von"/"Bis" from the local calendar day, not the UTC date. */

test.use({ timezoneId: 'Europe/Vienna' });

const AGE_REPORT = {
  data: [],
  meta: { total: 0, page: 1, limit: 25, pageSize: 25, totalPages: 0, pageCount: 0 },
  summary: { over_90_count: 0, over_90_cost_basis: '0.00', bucket_counts: {} },
};
const MARGIN_REPORT = {
  data: [],
  meta: { total: 0, page: 1, limit: 25, pageSize: 25, totalPages: 0, pageCount: 0 },
  totals: { count: 0, gross_margin_total: '0.00', gross_margin_average: null, gross_margin_known_count: 0, gross_margin_unknown_count: 0, by_inventory_role: {} },
};

for (const { slug, instant, expected } of [
  // 00:30 Vienna on 1 Jan 2027 (UTC is still 31 Dec 2026): from and to must be the same new-year day.
  { slug: 'new-year-night', instant: '2026-12-31T23:30:00Z', expected: { from: '2027-01-01', to: '2027-01-01' } },
  // 00:30 Vienna (summer) on 15 Jul 2026 (UTC is still 14 Jul): "Bis" is today.
  { slug: 'after-midnight', instant: '2026-07-14T22:30:00Z', expected: { from: '2026-01-01', to: '2026-07-15' } },
]) {
  test(`margin report defaults to the local day (${slug})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.clock.setFixedTime(new Date(instant));
    const marginRequests: string[] = [];
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(AGE_REPORT) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/margin'), (route) => {
      marginRequests.push(route.request().url());
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MARGIN_REPORT) });
    });
    await page.goto('/vehicle-stock/reports');
    await page.getByRole('tab', { name: 'Rohertrag' }).click();

    await expect(page.getByLabel('Von')).toHaveValue(expected.from);
    await expect(page.getByLabel('Bis')).toHaveValue(expected.to);
    await expect.poll(() => marginRequests.length).toBeGreaterThan(0);
    expect(marginRequests.every((url) => url.includes(`from=${expected.from}`) && url.includes(`to=${expected.to}`))).toBe(true);
    await expect(page.getByText('Keine Fahrzeuge für diese Auswahl.')).toBeVisible();
    await testInfo.attach(`vehicle-stock-margin-dates-${slug}-de-375`, { body: await page.screenshot(), contentType: 'image/png' });
  });
}
