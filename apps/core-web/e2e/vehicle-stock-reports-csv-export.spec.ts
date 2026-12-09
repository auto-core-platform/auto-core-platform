import { expect, test, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';

/** AUT-1719: "CSV exportieren" on the reports page exports every page, not only the rendered one. */

const META = (pageCount: number) => ({ total: pageCount * 100, page: 1, limit: 25, pageSize: 25, totalPages: pageCount, pageCount });
const ageRow = (i: number) => ({
  id: `v-${i}`, make: 'Audi', model: 'A4', year: 2020, vin: null, plate: `W-${i}`, inventory_role: 'USED', stock_status: 'IN_STOCK',
  days_in_stock: 10, missing_stock_in_date: false, stock_in_date: '2026-07-01T00:00:00.000Z', age_bucket: '0_30',
  cost_basis: '100.00', asking_price: '200.00', location: null,
});
const MARGIN = {
  data: [],
  meta: META(0),
  totals: { count: 0, gross_margin_total: '0.00', gross_margin_average: null, gross_margin_known_count: 0, gross_margin_unknown_count: 0, by_inventory_role: {} },
};

async function mockReports(page: Page, pageCount: number, rowsOnLastPage: number) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/margin'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MARGIN) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) => {
    const url = new URL(route.request().url());
    const current = Number(url.searchParams.get('page') ?? '1');
    const limit = Number(url.searchParams.get('limit') ?? '25');
    const count = url.searchParams.get('limit') === '100' ? (current === pageCount ? rowsOnLastPage : 100) : Math.min(limit, 25);
    const data = Array.from({ length: count }, (_, i) => ageRow((current - 1) * 100 + i));
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data, meta: { ...META(pageCount), page: current }, summary: { over_90_count: 0, over_90_cost_basis: '0.00', bucket_counts: {} } }),
    });
  });
}

for (const { name, width } of [{ name: '375', width: 375 }, { name: '1280', width: 1280 }]) {
  test(`reports CSV export loads every page (${name})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 800 });
    await mockReports(page, 2, 30);
    await page.goto('/vehicle-stock/reports');
    const button = page.getByRole('button', { name: 'CSV exportieren' });
    await expect(button).toBeVisible();

    const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk));
    const lines = Buffer.concat(chunks).toString('utf8').split('\r\n').filter((line) => line.length > 0);
    expect(lines).toHaveLength(131);
    await testInfo.attach(`vehicle-stock-reports-csv-all-pages-de-${name}`, { body: await page.screenshot(), contentType: 'image/png' });
  });
}

test('reports CSV export over the row cap shows a notice', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mockReports(page, 25, 100);
  await page.goto('/vehicle-stock/reports');

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'CSV exportieren' }).click()]);
  expect(download.suggestedFilename()).toContain('standzeit');
  await expect(page.getByText('Export auf 2.000 Zeilen begrenzt – Filter eingrenzen')).toBeVisible();
  await expect(page.locator('[data-sonner-toast]')).toHaveAttribute('data-mounted', 'true');
  await expect(page.locator('[data-sonner-toast]')).toHaveCSS('opacity', '1');
  await testInfo.attach('vehicle-stock-reports-csv-capped-notice-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
});

test('reports CSV export failure shows an error and no file', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mockReports(page, 2, 30);
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) => {
    if (new URL(route.request().url()).searchParams.get('limit') === '100') return route.fulfill({ status: 500, contentType: 'application/json', body: '{}' });
    return route.fallback();
  });
  await page.goto('/vehicle-stock/reports');

  await page.getByRole('button', { name: 'CSV exportieren' }).click();
  await expect(page.getByText('CSV-Export fehlgeschlagen. Bitte erneut versuchen.')).toBeVisible();
  await expect(page.locator('[data-sonner-toast]')).toHaveAttribute('data-mounted', 'true');
  await expect(page.locator('[data-sonner-toast]')).toHaveCSS('opacity', '1');
  await testInfo.attach('vehicle-stock-reports-csv-failed-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
});
