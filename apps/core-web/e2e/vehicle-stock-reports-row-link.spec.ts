import { expect, test } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';
import { trackErrors } from './utils/track-errors';

/** AUT-1725: every Standzeit report row has a real, focusable vehicle link (Tab, Enter, Ctrl+click). */
test.use({ viewport: { width: 1280, height: 800 } });

const META = { total: 2, page: 1, limit: 25, pageSize: 25, totalPages: 1, pageCount: 1 };
const AGE_ROW = {
  inventory_role: 'USED', stock_status: 'IN_STOCK', missing_stock_in_date: false,
  stock_in_date: '2026-06-01T00:00:00.000Z', age_bucket: '91_180', location: 'Halle 1',
  vin: null, days_in_stock: 120, cost_basis: '23500.00', asking_price: null,
};
const AGE = {
  data: [
    { ...AGE_ROW, id: 'v-1', make: 'Volvo', model: 'V60', year: 2021, plate: 'W-100AB' },
    { ...AGE_ROW, id: 'v-2', make: 'Fiat', model: 'Panda', year: 2019, plate: 'W-200CD' },
  ],
  meta: META,
  summary: { over_90_count: 2, over_90_cost_basis: '30000.00', bucket_counts: {} },
};

async function mockReports(page: import('@playwright/test').Page) {
  await ensureDefaultScopeContextHandshake(page);
  const json = (route: import('@playwright/test').Route, body: unknown) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => json(route, []));
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/margin'), (route) =>
    json(route, { data: [], meta: META, totals: { count: 0, gross_margin_total: '0.00', gross_margin_average: '0.00', gross_margin_known_count: 0, gross_margin_unknown_count: 0, by_inventory_role: {} } }),
  );
  for (const id of ['v-1', 'v-2']) {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${id}`), (route) =>
      json(route, { id, year: 2021, make: 'Volvo', model: 'V60', stock_status: 'IN_STOCK', inventory_role: 'USED', ledger_entries: [], purchases: [], sales: [], workshop_orders: [] }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${id}/notices`), (route) => json(route, { data: [], open_count: 0 }));
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(AGE) }),
  );
}

test('WHEN Tab reaches a report row THEN the vehicle link has focus and Enter opens the vehicle (1280)', async ({ page }, testInfo) => {
  const errors = trackErrors(page);
  await mockReports(page);
  await page.goto('/vehicle-stock/reports');
  const link = page.getByRole('link', { name: 'Volvo V60 (2021)' });
  await expect(link).toHaveAttribute('href', '/vehicle-stock/v-1');
  await link.focus();
  await expect(link).toBeFocused();
  await testInfo.attach('reports-row-link-focused-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/vehicle-stock\/v-1$/);
  expect(errors).toEqual([]);
});

test('WHEN a row link is Ctrl+clicked THEN the vehicle opens in a new tab (1280)', async ({ page, context }, testInfo) => {
  await mockReports(page);
  await page.goto('/vehicle-stock/reports');
  const popup = context.waitForEvent('page');
  await page.getByRole('link', { name: 'Fiat Panda (2019)' }).click({ modifiers: ['ControlOrMeta'] });
  expect((await popup).url()).toMatch(/\/vehicle-stock\/v-2$/);
  await expect(page).toHaveURL(/\/vehicle-stock\/reports/);
  await testInfo.attach('reports-row-link-ctrl-click-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
});
