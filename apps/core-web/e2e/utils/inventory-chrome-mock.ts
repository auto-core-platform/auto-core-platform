import type { Page } from '@playwright/test';
import { AutoCorePage } from '../pom/AutoCorePage';

/** Answers the side requests of the parts list (sites, saved views, price operations) so error tracking sees only real failures. */
export async function mockInventoryPageChrome(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }));
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/price-operations'), (route) =>
    route.fulfill({ json: { data: [], meta: { limit: 50, hasNextPage: false, nextCursor: null } } }),
  );
}
