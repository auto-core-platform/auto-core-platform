import { test, expect } from "@playwright/test";
import { DE_FINANCE } from "./helpers/de-finance";
import { AutoCorePage } from "./pom/AutoCorePage";
import { expectNoPageScroll } from "./utils/phone-layout";
import { trackErrors } from "./utils/track-errors";

const detail = DE_FINANCE.purchaseOrders.detail;

for (const viewport of [
  { name: "375", width: 375, height: 812 },
  { name: "1280", width: 1280, height: 800 },
] as const) {
  test(`AUT-2618 WHEN a stale order link is opened THEN "Bestellung nicht gefunden" with a way back (${viewport.name})`, async ({
    page,
  }, testInfo) => {
    const errors = trackErrors(page, {
      status: 404,
      urlSuffix: "/api/purchase-orders/stale-order",
    });
    await page.setViewportSize({
      width: viewport.width,
      height: viewport.height,
    });
    await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) =>
      route.fulfill({ json: [] }),
    );
    await page.route(
      AutoCorePage.apiRouteMatcher("/api/saved-views"),
      (route) => route.fulfill({ json: [] }),
    );
    await page.route(
      AutoCorePage.apiRouteMatcher("/api/purchase-orders/stale-order"),
      (route) =>
        route.fulfill({
          status: 404,
          json: {
            code: "PURCHASE_ORDER_NOT_FOUND",
            message: "Purchase order not found.",
          },
        }),
    );
    await new AutoCorePage(
      page,
      DE_FINANCE.purchaseOrders.list.create,
    ).navigate("/purchase-orders/stale-order");

    await expect(page.getByText(detail.notFound)).toBeVisible();
    await expect(page.getByText(detail.loadError)).toHaveCount(0);
    const back = page.getByRole("link", { name: detail.backToList });
    await expect(back).toBeVisible();
    if (viewport.width < 768) {
      expect((await back.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(
        44,
      );
      await expectNoPageScroll(page);
    }
    await testInfo.attach(`po-stale-link-not-found-de-${viewport.name}`, {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    expect(errors).toEqual([]);
  });
}
