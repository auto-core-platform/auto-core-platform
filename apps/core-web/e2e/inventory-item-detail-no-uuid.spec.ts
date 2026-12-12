import { test, expect } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import { mockCursorList } from "./utils/cursor-list-mock";
import { inventoryHistoryPage } from "./helpers/inventory-history-page";
import { createMockInventoryItem } from "./utils/mock-factories";
import { ensureDefaultScopeContextHandshake } from "./utils/scope-context-handshake";
import { pageOverflow } from "./utils/phone-layout";
import { trackErrors } from "./utils/track-errors";

/** AUT-1451: the article detail must not show the internal UUID; part number stays visible. */
const ITEM_ID = "1d0554e6-309b-4817-8cc2-c85889a17488";

for (const width of [375, 1280] as const) {
  test.describe(`Article detail without internal ID at ${width}px (AUT-1451)`, () => {
    test.use({ viewport: { width, height: 900 } });

    test("WHEN an article is opened THEN no UUID is shown but part number is", async ({
      page,
    }, testInfo) => {
      const errors = trackErrors(page);
      const item = createMockInventoryItem({
        id: ITEM_ID,
        sku: "OF-1007-MAH",
        name: "Ölfilter",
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

      await page.goto(`/inventory/${ITEM_ID}/ledger?sku=OF-1007-MAH`);
      await expect(page.getByText("OF-1007-MAH").first()).toBeVisible();
      await expect(page.locator("body")).not.toContainText(ITEM_ID);
      await expect(page.locator("body")).not.toContainText(/\bID:/);
      expect(await pageOverflow(page)).toBe(0);
      await testInfo.attach(`article-detail-no-uuid-de-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      expect(errors).toEqual([]);
    });
  });
}
