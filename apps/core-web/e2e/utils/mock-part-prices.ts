import type { Page } from '@playwright/test'
import { AutoCorePage } from '../pom/AutoCorePage'

/** Price lookup of a picked part (AUT-4354): no group applies, the line keeps the part's own price. */
export async function mockPartPrices(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/parts-prices/resolve'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [] }) }),
  )
}
