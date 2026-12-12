import type { Page } from '@playwright/test';
import { AutoCorePage } from '../pom/AutoCorePage';

/** Answers the side requests of the parts list (sites, saved views, price operations) so error tracking sees only real failures. */
export async function mockInventoryPageChrome(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }));
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/price-operations'), (route) =>
    route.fulfill({ json: { data: [], meta: { limit: 50, hasNextPage: false, nextCursor: null } } }),
  );
  // Margin rules suggest a retail price once a cost is typed (AUT-2179); no rule here, so no hint.
  await page.route(/\/api\/margin-rules\/retail-suggestion/, (route) =>
    route.fulfill({ json: { retail_price: null, rule_name: null } }),
  );
  await page.route(/\/api\/margin-rules\/threshold/, (route) =>
    route.fulfill({ json: { price_jump_threshold_percent: 20, threshold_percent: 20 } }),
  );
}
