import { test, expect } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import { mockCursorList } from "./utils/cursor-list-mock";
import { inventoryHistoryPage } from "./helpers/inventory-history-page";
import { createMockInventoryItem } from "./utils/mock-factories";
import { ensureDefaultScopeContextHandshake } from "./utils/scope-context-handshake";
import { pageOverflow } from "./utils/phone-layout";
import { mockInventoryPageChrome } from "./utils/inventory-chrome-mock";
import { trackErrors } from "./utils/track-errors";

/** AUT-1474: Verkauf (SALES) sees exactly the detail actions it holds rights for: Umlagern only. */
const ITEM_ID = "1d0554e6-309b-4817-8cc2-c85889a17488";

for (const width of [375, 1280] as const) {
  test.describe(`Article detail actions for SALES at ${width}px (AUT-1474)`, () => {
    test.use({ viewport: { width, height: 900 } });

    test("WHEN SALES opens an article THEN only Umlagern is offered", async ({
      page,
    }, testInfo) => {
      const errors = trackErrors(page);
      const item = createMockInventoryItem({
        id: ITEM_ID,
        sku: "OF-1007-MAH",
        name: "Ölfilter",
      });
      await page.addInitScript(() =>
        window.localStorage.setItem("e2e-active-role", "SALES"),
      );
      await page.route(
        AutoCorePage.apiRouteMatcher("/api/auth/session"),
        (route) =>
          route.fulfill({
            json: {
              user: { id: "u1", email: "user@example.invalid" },
              tenant: { id: "t1", name: "Demo" },
              activeRole: "SALES",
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
      await expect(
        page.getByRole("button", { name: "Umlagern", exact: true }),
      ).toBeVisible();
      for (const name of ["Bearbeiten", "Einbuchen", "Korrigieren"]) {
        await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
      }
      expect(await pageOverflow(page)).toBe(0);
      await testInfo.attach(`sales-detail-only-umlagern-de-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      expect(errors).toEqual([]);
    });
  });
}

test.describe("Article detail: deactivate at 375px (AUT-3143)", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("WHEN Stilllegen is tapped THEN the dialog names stock, reservations and open orders", async ({
    page,
  }, testInfo) => {
    const errors = trackErrors(page);
    const item = createMockInventoryItem({
      id: ITEM_ID,
      sku: "OF-1007-MAH",
      name: "Ölfilter",
    });
    await ensureDefaultScopeContextHandshake(page);
    await mockInventoryPageChrome(page);
    await mockCursorList(page, { path: "/api/inventory", rows: [item] });
    const answers: Record<string, unknown> = {
      [`/api/inventory/${ITEM_ID}`]: item,
      [`/api/inventory/${ITEM_ID}/history`]: inventoryHistoryPage([]),
      [`/api/inventory/${ITEM_ID}/stock-by-location`]: [],
      [`/api/inventory/${ITEM_ID}/stock-other-sites`]: [],
      "/api/inventory/locations": [],
      [`/api/inventory/${ITEM_ID}/lifecycle`]: {
        inactive: false,
        stock: 4,
        reserved: 1,
        openOrders: 2,
        openOrderQuantity: 6,
      },
    };
    for (const [path, json] of Object.entries(answers)) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
        route.fulfill({ json }),
      );
    }

    await page.goto(`/inventory/${ITEM_ID}/ledger?sku=OF-1007-MAH`);
    const trigger = page.getByRole("button", { name: "Stilllegen", exact: true });
    await expect
      .poll(async () => Math.round((await trigger.boundingBox())?.height ?? 0))
      .toBeGreaterThanOrEqual(44);
    await trigger.click();

    const dialog = page.getByRole("alertdialog", { name: "OF-1007-MAH stilllegen?" });
    await expect(dialog.getByText("2 (6)")).toBeVisible();
    await expect(dialog).toContainText("Restbestand4Reserviert1Offene Bestellungen2 (6)");
    expect(await pageOverflow(page)).toBe(0);
    await testInfo.attach("aut-3143-deactivate-dialog-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    expect(errors).toEqual([]);
  });
});
