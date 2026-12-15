import { test, expect } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import { mockCursorList } from "./utils/cursor-list-mock";
import { inventoryHistoryPage } from "./helpers/inventory-history-page";
import { createMockInventoryItem } from "./utils/mock-factories";
import { ensureDefaultScopeContextHandshake } from "./utils/scope-context-handshake";
import { pageOverflow } from "./utils/phone-layout";
import { trackErrors } from "./utils/track-errors";

/** AUT-2417: a 200-character name and 64-character SKU wrap in the article info card, no sideways scroll. */
const LONG_SKU = "S".repeat(64);
const LONG_NAME = "Langer-Artikelname-".repeat(11).slice(0, 200);
const ITEM_ID = "1d0554e6-309b-4817-8cc2-c85889a17488";

for (const width of [375, 1280] as const) {
  test.describe(`Article detail with long name at ${width}px (AUT-2417)`, () => {
    test.use({ viewport: { width, height: 900 } });

    test("WHEN a 200-character name is shown THEN it wraps and the page does not scroll sideways", async ({
      page,
    }, testInfo) => {
      const errors = trackErrors(page);
      const item = createMockInventoryItem({
        id: ITEM_ID,
        sku: LONG_SKU,
        name: LONG_NAME,
      });
      await page.addInitScript(() =>
        window.localStorage.setItem("e2e-active-role", "ADMIN"),
      );
      await page.route(
        AutoCorePage.apiRouteMatcher("/api/auth/session"),
        (route) =>
          route.fulfill({
            json: {
              user: { id: "u1", email: "user@example.invalid" },
              tenant: { id: "t1", name: "Demo" },
              activeRole: "ADMIN",
            },
          }),
      );
      await ensureDefaultScopeContextHandshake(page);
      for (const path of ["/api/me/sites", "/api/saved-views"]) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
          route.fulfill({ json: [] }),
        );
      }
      await mockCursorList(page, { path: "/api/inventory", rows: [item] });
      await page.route(
        AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}`),
        (route) => route.fulfill({ json: item }),
      );
      await page.route(
        AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/history`),
        (route) => route.fulfill({ json: inventoryHistoryPage([]) }),
      );
      for (const suffix of ["stock-by-location", "stock-other-sites"]) {
        await page.route(
          AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/${suffix}`),
          (route) => route.fulfill({ json: [] }),
        );
      }
      await page.route(
        AutoCorePage.apiRouteMatcher("/api/inventory/locations"),
        (route) => route.fulfill({ json: [] }),
      );

      await page.goto(`/inventory/${ITEM_ID}/ledger?sku=${LONG_SKU}`);
      await expect(page.getByText(LONG_NAME).first()).toBeVisible();
      expect(await pageOverflow(page)).toBe(0);
      await testInfo.attach(`article-detail-long-name-de-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      expect(errors).toEqual([]);
    });
  });
}
