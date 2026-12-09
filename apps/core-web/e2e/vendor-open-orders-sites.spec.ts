import { test, expect, type Page } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import { trackErrors } from "./utils/track-errors";
import { createMockVendor } from "./utils/mock-factories";

const VENDOR_ID = "vendor-open-orders-1";
const vienna = { id: "site-wien", name: "Wien" };
const graz = { id: "site-graz", name: "Graz" };

const order = (n: number, status: string, site: { id: string; name: string }) => ({
  id: `po-${n}`,
  order_number: `PO-2026-000${n}`,
  status,
  createdAt: "2026-01-05T10:00:00.000Z",
  site,
  items: [{ quantity: 2, unit_cost: 10 }],
});

async function mockVendor(page: Page, orders: ReturnType<typeof order>[]) {
  const vendor = { ...createMockVendor({ id: VENDOR_ID, name: "Bosch Parts Direct" }), purchase_orders: orders, purchase_invoices: [] };
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), (route) => route.fulfill({ json: vendor }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/articles`), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/bank-history`), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) => route.fulfill({ json: [] }));
}

for (const width of [375, 1280]) {
  test.describe(`AUT-1842 vendor open orders (${width}px)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 720 });
    });

    test(`WHEN open orders exist in two sites THEN both show with site and a filter narrows them (${width})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await mockVendor(page, [order(5, "SENT", graz), order(6, "DRAFT", vienna)]);
      await new AutoCorePage(page, "Bosch Parts Direct").navigate(`/vendors/${VENDOR_ID}`);

      await expect(page.getByText("PO-2026-0005")).toBeVisible();
      await expect(page.getByText("PO-2026-0006")).toBeVisible();
      await expect(page.getByRole("columnheader", { name: "Standort" })).toBeVisible();
      await testInfo.attach(`vendor-open-orders-all-sites-de-${width}`, { body: await page.screenshot(), contentType: "image/png" });

      await page.getByRole("combobox", { name: "Nach Standort filtern" }).click();
      await page.getByRole("option", { name: "Graz" }).click();
      await expect(page.getByText("PO-2026-0005")).toBeVisible();
      await expect(page.getByText("PO-2026-0006")).toBeHidden();
      await testInfo.attach(`vendor-open-orders-site-filtered-de-${width}`, { body: await page.screenshot(), contentType: "image/png" });
      expect(errors).toEqual([]);
    });

    test(`WHEN there are no open orders THEN the empty state shows (${width})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await mockVendor(page, []);
      await new AutoCorePage(page, "Bosch Parts Direct").navigate(`/vendors/${VENDOR_ID}`);

      await expect(page.getByText("Keine aktiven Bestellungen")).toBeVisible();
      await testInfo.attach(`vendor-open-orders-empty-de-${width}`, { body: await page.screenshot(), contentType: "image/png" });
      expect(errors).toEqual([]);
    });
  });
}
