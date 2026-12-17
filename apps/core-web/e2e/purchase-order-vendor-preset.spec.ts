import { test, expect, type Page } from "@playwright/test";
import { DE_FINANCE } from "./helpers/de-finance";
import { AutoCorePage } from "./pom/AutoCorePage";
import { expectNoPageScroll } from "./utils/phone-layout";
import { trackErrors } from "./utils/track-errors";
import { createMockBrand, createMockListResponse, createMockVendor } from "./utils/mock-factories";

const create = DE_FINANCE.purchaseOrders.create;
const VENDOR_ID = "vendor-preset-1";

async function mockLists(page: Page, vendorDelayMs: number) {
  const brand = createMockBrand();
  const vendor = createMockVendor({ id: VENDOR_ID, name: "Bosch Parts Direct", supportedBrands: [brand] });
  await page.route(AutoCorePage.apiRouteMatcher("/api/brands"), (route) => route.fulfill({ json: { ...createMockListResponse([brand]), meta: { total: 1, page: 1, limit: 25, totalPages: 1 } } }));
  // AUT-2585: the preset vendor is fetched by id; any other id is unknown.
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), async (route) => {
    await new Promise((resolve) => setTimeout(resolve, vendorDelayMs));
    await route.fulfill({ json: vendor });
  });
  await page.route(AutoCorePage.apiRouteMatcher("/api/vendors/foreign-vendor"), (route) => route.fulfill({ status: 404, json: { message: "Not Found" } }));
  await page.route(AutoCorePage.apiRouteMatcher("/api/vendors"), async (route) => {
    await new Promise((resolve) => setTimeout(resolve, vendorDelayMs));
    await route.fulfill({ json: createMockListResponse([vendor]) });
  });
  await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), (route) => route.fulfill({ json: [] }));
}

const viewports = [
  { name: "375", width: 375, height: 812 },
  { name: "1280", width: 1280, height: 720 },
] as const;

for (const viewport of viewports) {
  test.describe(`AUT-1557 vendor preset (${viewport.name}px)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
    });

    test(`WHEN vendorId is set and vendors load late THEN the vendor is preselected and can be created (${viewport.name})`, async ({
      page,
    }, testInfo) => {
      const errors = trackErrors(page);
      await mockLists(page, 800);
      await new AutoCorePage(page, create.createButton).navigate(`/purchase-orders/new?vendorId=${VENDOR_ID}`);

      await expect(page.getByRole("option", { name: /Bosch Parts Direct/ })).toBeVisible();
      const createButton = page.getByRole("button", { name: create.createButton });
      await expect(createButton).toBeEnabled();
      if (viewport.width < 768) {
        await expectNoPageScroll(page);
        expect((await createButton.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
      await testInfo.attach(`po-new-vendor-preset-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      expect(errors).toEqual([]);
    });

    test(`WHEN vendorId is unknown THEN nothing is preselected (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await mockLists(page, 0);
      await new AutoCorePage(page, create.createButton).navigate("/purchase-orders/new?vendorId=foreign-vendor");

      await expect(page.getByRole("option", { name: /Bosch Parts Direct/ })).toBeVisible();
      await expect(page.getByRole("button", { name: create.createButton })).toBeDisabled();
      await testInfo.attach(`po-new-vendor-unknown-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      // The unknown id answers 404 on purpose; anything else is an error.
      expect(errors.filter((entry) => !entry.includes("foreign-vendor") && !entry.includes("status of 404"))).toEqual([]);
    });
  });
}
