import type { Page } from "@playwright/test";

/** Empty history for any order, so a detail page under test makes no failing call to the history route. */
export async function mockEmptyPurchaseOrderHistory(page: Page) {
  await page.route(/\/api\/purchase-orders\/[^/?]+\/history(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: [] }),
    }),
  );
}
