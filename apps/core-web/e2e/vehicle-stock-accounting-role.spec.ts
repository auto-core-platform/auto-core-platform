import { test, expect } from "./fixtures/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import { ensureDefaultScopeContextHandshake } from "./utils/scope-context-handshake";

const STOCK_PATHS = [
  "/vehicle-stock",
  "/vehicle-stock/reports",
  "/vehicles/gewaehrleistung-due",
];
const WIDTHS = [1280, 375];

function slug(path: string) {
  return path.replace(/^\//, "").replace(/\//g, "-");
}

test.describe("Vehicle stock as ACCOUNTING (AUT-1776)", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() =>
      window.localStorage.setItem("e2e-active-role", "ACCOUNTING"),
    );
    await page.route(
      AutoCorePage.apiRouteMatcher("/api/auth/session"),
      (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            userId: "user-acct",
            email: "acct@example.com",
            tenantId: "tenant-1",
            activeRole: "ACCOUNTING",
            activeSiteId: "site-1",
            defaultLocale: "de",
            preferredLocale: null,
            customFieldsEnabled: false,
            memberships: [
              { tenantId: "tenant-1", tenantName: "Test", role: "ACCOUNTING" },
            ],
          }),
        }),
    );
    await ensureDefaultScopeContextHandshake(page);
    // No stored widgets, and the role defaults were already offered: the dashboard shows only its fixed cards.
    await page.route(
      AutoCorePage.apiRouteMatcher("/api/dashboard-widgets"),
      (route) =>
        route.fulfill({ json: { data: [], defaultsOffered: true } }),
    );
    for (const path of ["/api/me/sites", "/api/saved-views"]) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: "[]",
        }),
      );
    }
  });

  for (const width of WIDTHS) {
    test(`WHEN ACCOUNTING opens the dashboard at ${width}px THEN no aged stock card, no stock nav entries and no vehicle-stock request`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const stockRequests: string[] = [];
      page.on("request", (request) => {
        if (request.url().includes("/api/vehicle-stock"))
          stockRequests.push(request.url());
      });

      await page.goto("/dashboard");
      await page.waitForLoadState("networkidle");

      for (const path of STOCK_PATHS) {
        await expect(page.locator(`a[href="${path}"]`)).toHaveCount(0);
      }
      await expect(
        page.getByRole("button", { name: "Erneut versuchen" }),
      ).toHaveCount(0);
      expect(stockRequests, "vehicle-stock requests").toEqual([]);

      await testInfo.attach(
        `vehicle-stock-accounting-dashboard-nav-de-${width}`,
        {
          body: await page.screenshot(),
          contentType: "image/png",
        },
      );
    });
  }

  for (const path of STOCK_PATHS) {
    for (const width of WIDTHS) {
      test(`WHEN ACCOUNTING opens ${path} directly at ${width}px THEN the no-access state is shown and no vehicle-stock request is sent`, async ({
        page,
      }, testInfo) => {
        await page.setViewportSize({ width, height: 900 });
        const stockRequests: string[] = [];
        page.on("request", (request) => {
          if (request.url().includes("/api/vehicle-stock"))
            stockRequests.push(request.url());
        });

        await page.goto(path);
        await page.waitForLoadState("networkidle");

        await expect(page.getByRole("status")).toBeVisible();
        expect(stockRequests, "vehicle-stock requests").toEqual([]);

        await testInfo.attach(
          `vehicle-stock-accounting-no-access-${slug(path)}-de-${width}`,
          {
            body: await page.screenshot(),
            contentType: "image/png",
          },
        );
      });
    }
  }
});
