import type { Page } from "@playwright/test";

/**
 * Austrian tax policy for the bill form (AUT-2883), installed with the scope handshake so bill pages make no failing
 * tax-policy call. Registered on the context: a page route of a spec (e.g. the German policy) takes precedence.
 */
export async function mockDefaultPurchaseTaxPolicy(page: Page) {
  await page.context().route(/\/api\/purchase-invoices\/tax-policy(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ country: "AT", allowedRates: [20, 13, 10, 0], defaultRate: 20 }),
    }),
  );
}
