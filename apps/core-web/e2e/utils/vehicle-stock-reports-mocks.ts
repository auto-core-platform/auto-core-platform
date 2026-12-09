import type { Page } from '@playwright/test';
import { AutoCorePage } from '../pom/AutoCorePage';

const EMPTY_META = { total: 0, page: 1, limit: 25, pageSize: 25, totalPages: 0, pageCount: 0 };

/** Empty stock-age report; `total` > 0 only fakes the pagination meta. */
function ageReport(total: number) {
  const totalPages = Math.ceil(total / 25);
  return {
    data: [],
    meta: total === 0 ? EMPTY_META : { ...EMPTY_META, total, totalPages, pageCount: totalPages },
    summary: { over_90_count: 0, over_90_cost_basis: '0.00', bucket_counts: {} },
  };
}

const MARGIN_REPORT = {
  data: [],
  meta: EMPTY_META,
  totals: { count: 0, gross_margin_total: '0.00', gross_margin_average: null, gross_margin_known_count: 0, gross_margin_unknown_count: 0, by_inventory_role: {} },
};

/** Mocks the vehicle-stock reports page APIs (sites, stock-age, margin). `marginReport` replaces the empty margin body; `onMarginRequest` receives each margin URL. */
export async function mockVehicleStockReports(
  page: Page,
  options: { ageTotal?: number; marginReport?: unknown; onMarginRequest?: (url: string) => void } = {},
): Promise<void> {
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])));
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
    route.fulfill(json(ageReport(options.ageTotal ?? 0))),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/margin'), (route) => {
    options.onMarginRequest?.(route.request().url());
    return route.fulfill(json(options.marginReport ?? MARGIN_REPORT));
  });
}
