import { test, expect } from "./fixtures/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import { ensureDefaultScopeContextHandshake } from "./utils/scope-context-handshake";

/** AUT-3609: the reports are open to accounting; the stock itself and the warranty list stay closed. */
const STOCK_PATHS = ["/vehicle-stock", "/vehicles/gewaehrleistung-due"];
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
    test(`WHEN ACCOUNTING opens the dashboard at ${width}px THEN the aged stock card leads to the report and nothing else of the stock is offered`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await page.route(
        AutoCorePage.apiRouteMatcher("/api/vehicle-stock/reports/stock-age"),
        (route) =>
          route.fulfill({
            json: {
              data: [],
              meta: { total: 0 },
              summary: { over_90_count: 2, over_90_cost_basis: "41000.00" },
            },
          }),
      );
      const stockRequests: string[] = [];
      page.on("request", (request) => {
        const { pathname } = new URL(request.url());
        if (pathname.startsWith("/api/vehicle-stock"))
          stockRequests.push(pathname);
      });

      await page.goto("/dashboard");

      await expect(
        page.locator('a[href="/vehicle-stock/reports?bucket=over_90"]'),
      ).toBeVisible();
      await expect(page.getByText(/41\.000/)).toBeVisible();
      for (const path of STOCK_PATHS) {
        await expect(page.locator(`a[href="${path}"]`)).toHaveCount(0);
      }
      expect(new Set(stockRequests)).toEqual(
        new Set(["/api/vehicle-stock/reports/stock-age"]),
      );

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
