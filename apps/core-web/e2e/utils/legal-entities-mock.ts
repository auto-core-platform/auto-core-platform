import type { Page } from "@playwright/test";

/**
 * Empty legal-entities list (AUT-2882), installed with the scope handshake so purchase-bill pages make no failing
 * `/api/legal-entities` call. Registered on the context: a page route of a spec takes precedence.
 */
export async function mockDefaultLegalEntities(page: Page) {
  await page.context().route(/\/api\/legal-entities(\?.*)?$/, (route) => {
    if (route.request().method() !== "GET") {
      return route.fallback();
    }
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: "[]",
    });
  });
}
