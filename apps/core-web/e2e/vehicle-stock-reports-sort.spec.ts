import { expect, test, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { pageOverflow } from './utils/phone-layout';

/** AUT-1726: sortable columns and plate/VIN/make search on the vehicle stock reports. */

const META = { total: 2, page: 1, limit: 25, pageSize: 25, totalPages: 1, pageCount: 1 };
const AGE_ROW = {
  inventory_role: 'USED', stock_status: 'IN_STOCK', missing_stock_in_date: false,
  stock_in_date: '2026-06-01T00:00:00.000Z', age_bucket: '91_180', location: 'Halle 1',
};
const AGE_BY_COST_DESC = {
  data: [
    { ...AGE_ROW, id: 'v-1', make: 'Volvo', model: 'V60', year: 2021, vin: 'YV1ZW123', plate: 'W-100AB', days_in_stock: 120, cost_basis: '23500.00', asking_price: '26000.00' },
    { ...AGE_ROW, id: 'v-2', make: 'Fiat', model: 'Panda', year: 2019, vin: null, plate: 'W-200CD', days_in_stock: 200, cost_basis: '6500.00', asking_price: null },
  ],
  meta: META,
  summary: { over_90_count: 2, over_90_cost_basis: '30000.00', bucket_counts: {} },
};
const MARGIN_WEAKEST_FIRST = {
  data: [
    { id: 's-1', sale_number: 'VK-1', vehicle_id: 'v-1', make: 'VW', model: 'Golf', year: 2020, inventory_role: 'USED', invoice_date: '2026-10-05T00:00:00.000Z', sale_price: '9000.00', cost_basis_snapshot: '9500.00', gross_margin_eur: '-500.00', gross_margin_percent: '-5.56', days_to_sell: 40, margin_taxed: false },
    { id: 's-2', sale_number: 'VK-2', vehicle_id: 'v-2', make: 'Audi', model: 'A4', year: 2021, inventory_role: 'USED', invoice_date: '2026-10-06T00:00:00.000Z', sale_price: '20000.00', cost_basis_snapshot: '17000.00', gross_margin_eur: '3000.00', gross_margin_percent: '15.00', days_to_sell: 20, margin_taxed: true },
  ],
  meta: META,
  totals: { count: 2, gross_margin_total: '2500.00', gross_margin_average: '1250.00', gross_margin_known_count: 2, gross_margin_unknown_count: 0, by_inventory_role: {} },
};

// Uncaught page errors, app console errors and failing report requests count; unmocked app-shell endpoints are ignored.
function watchErrors(page: Page) {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource')) problems.push(`console: ${msg.text()}`);
  });
  page.on('response', (res) => {
    if (res.url().includes('/api/vehicle-stock/reports') && res.status() >= 400) problems.push(`http ${res.status()}: ${res.url()}`);
  });
  return problems;
}

async function mockReports(page: Page, requests: URL[], age: unknown = AGE_BY_COST_DESC) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) => {
    const url = new URL(route.request().url());
    requests.push(url);
    const q = url.searchParams.get('q')?.toLowerCase();
    const matches = (age as typeof AGE_BY_COST_DESC).data.filter((row) => !q || [row.plate, row.vin, row.make, row.model].some((value) => value?.toLowerCase().includes(q)));
    const body = { ...(age as typeof AGE_BY_COST_DESC), data: matches, meta: { ...META, total: matches.length } };
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/margin'), (route) => {
    requests.push(new URL(route.request().url()));
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MARGIN_WEAKEST_FIRST) });
  });
}

for (const { name, width, height } of [
  { name: '375', width: 375, height: 800 },
  { name: '1280', width: 1280, height: 800 },
]) {
  test.describe(`reports sorting (${name})`, () => {
    test.use({ viewport: { width, height } });

    test(`WHEN the cost basis header is clicked THEN the most expensive vehicle is on top (${name})`, async ({ page }, testInfo) => {
      const requests: URL[] = [];
      const problems = watchErrors(page);
      await mockReports(page, requests);
      await page.goto('/vehicle-stock/reports');

      const header = page.getByRole('button', { name: 'Sortieren nach Kostenbasis' });
      expect((await header.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      await header.click();

      await expect(page).toHaveURL(/sort=cost_basis%3Adesc/);
      await expect(page.getByRole('columnheader', { name: /Kostenbasis/ })).toHaveAttribute('aria-sort', 'descending');
      await expect.poll(() => requests.at(-1)?.searchParams.get('sort')).toBe('cost_basis:desc');
      await expect(page.getByRole('row').nth(1)).toContainText('Volvo V60');
      await expect(page.getByRole('row').nth(1)).toContainText('23.500,00');
      expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0);
      expect(problems, 'console, page or report request errors').toEqual([]);
      await testInfo.attach(`reports-sort-cost-basis-desc-de-${name}`, { body: await page.screenshot(), contentType: 'image/png' });
    });

    test(`WHEN the gross margin header is clicked twice THEN the weakest margin is on top (${name})`, async ({ page }, testInfo) => {
      const requests: URL[] = [];
      const problems = watchErrors(page);
      await mockReports(page, requests);
      await page.goto('/vehicle-stock/reports');
      await page.getByRole('tab', { name: 'Rohertrag' }).click();

      const header = page.getByRole('button', { name: 'Sortieren nach Rohertrag', exact: true });
      await header.click();
      await expect.poll(() => requests.at(-1)?.searchParams.get('sort')).toBe('gross_margin_eur:desc');
      await header.click();

      await expect.poll(() => requests.at(-1)?.searchParams.get('sort')).toBe('gross_margin_eur:asc');
      await expect(page.getByRole('columnheader', { name: 'Sortieren nach Rohertrag', exact: true })).toHaveAttribute('aria-sort', 'ascending');
      await expect(page.getByRole('row').nth(1)).toContainText('VK-1');
      expect(problems, 'console, page or report request errors').toEqual([]);
      await testInfo.attach(`reports-sort-margin-asc-de-${name}`, { body: await page.screenshot(), contentType: 'image/png' });
    });

    test(`WHEN a plate is searched THEN the report is filtered and a miss shows the empty state (${name})`, async ({ page }, testInfo) => {
      const requests: URL[] = [];
      const problems = watchErrors(page);
      await mockReports(page, requests);
      await page.goto('/vehicle-stock/reports');
      await expect(page.getByRole('row').nth(2)).toContainText('W-200CD');

      await page.getByRole('searchbox', { name: 'Fahrzeug suchen' }).fill('W-100');
      await expect.poll(() => requests.at(-1)?.searchParams.get('q')).toBe('W-100');
      await expect(page).toHaveURL(/q=W-100/);
      await expect(page.getByText('W-200CD')).toHaveCount(0);
      await expect(page.getByRole('row')).toHaveCount(2);
      await expect(page.getByRole('row').nth(1)).toContainText('W-100AB');
      await testInfo.attach(`reports-search-plate-de-${name}`, { body: await page.screenshot(), contentType: 'image/png' });

      await page.getByRole('searchbox', { name: 'Fahrzeug suchen' }).fill('ZZZ');
      const empty = page.getByText('Kein Fahrzeug passt zur Suche.');
      await expect(empty).toBeVisible();
      await empty.scrollIntoViewIfNeeded();
      expect(problems, 'console, page or report request errors').toEqual([]);
      await testInfo.attach(`reports-search-empty-de-${name}`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  });
}

test('WHEN the report request is failing THEN the sortable headers stay visible without raw keys', async ({ page }, testInfo) => {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }),
  );
  await page.goto('/vehicle-stock/reports');

  await expect(page.getByRole('button', { name: 'Sortieren nach Kostenbasis' })).toBeVisible();
  await expect(page.locator('#main-content')).not.toContainText(/reports\.\w+/);
  await testInfo.attach('reports-sort-error-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
});
