import type { Page } from "@playwright/test";

/** Empty history for any order, installed with the scope handshake so detail pages under test make no failing history call. */
export async function mockEmptyPurchaseOrderHistory(page: Page) {
  await page.route(/\/api\/purchase-orders\/[^/?]+\/history(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: [], nextCursor: null }),
    }),
  );
}
