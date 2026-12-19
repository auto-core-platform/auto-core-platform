import { test, expect, type Page } from "@playwright/test";
import { DE_FINANCE } from "./helpers/de-finance";
import { AutoCorePage } from "./pom/AutoCorePage";
import { mockCursorList } from "./utils/cursor-list-mock";
import { expectNoPageScroll } from "./utils/phone-layout";
import { trackErrors } from "./utils/track-errors";
import { createMockListResponse, createMockPurchaseOrder, createMockVendor } from "./utils/mock-factories";

const create = DE_FINANCE.purchaseOrders.create;
const fiat = { id: 2, name: "Fiat", isVehicleMake: true, isPartManufacturer: false, logoUrl: null };
const mahle = createMockVendor({ id: "v-mahle", name: "Mahle Filter", account_number: "K-2002", supportedBrands: [fiat] });
const birner = createMockVendor({ id: "v-birner", name: "Birner", account_number: "K-3003", supportedBrands: [] });

async function mockVendors(page: Page, vendors: ReturnType<typeof createMockVendor>[]) {
  await page.route(AutoCorePage.apiRouteMatcher("/api/vendors"), (route) =>
    route.fulfill({ json: createMockListResponse(vendors) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), (route) => route.fulfill({ json: [] }));
}

const viewports = [
  { name: "375", width: 375, height: 812 },
  { name: "1280", width: 1280, height: 720 },
] as const;

for (const viewport of viewports) {
  test.describe(`AUT-1558 purchase order vendor search (${viewport.name}px)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
    });

    test(`WHEN the vendor is typed THEN it is found by name, account number or brand and Enter twice creates (${viewport.name})`, async ({
      page,
    }, testInfo) => {
      const errors = trackErrors(page);
      await mockVendors(page, [mahle, birner]);
      const order = createMockPurchaseOrder({ id: "po-new", order_number: "PO-2026-0007", vendor_id: mahle.id, vendor: mahle });
      const posts: unknown[] = [];
      await mockCursorList(page, { path: "/api/purchase-orders", rows: [order] });
      await page.route(AutoCorePage.apiRouteMatcher("/api/purchase-orders/po-new/receipts"), (route) => route.fulfill({ json: [] }));
      await page.route(AutoCorePage.apiRouteMatcher("/api/purchase-orders/po-new"), (route) => route.fulfill({ json: order }));
      await page.route(AutoCorePage.apiRouteMatcher("/api/inventory"), (route) =>
        route.fulfill({ json: createMockListResponse([]) }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${mahle.id}/unbilled-receipts`), (route) =>
        route.fulfill({ json: [] }),
      );
      await page.route(AutoCorePage.apiRouteMatcher("/api/purchase-orders"), async (route) => {
        if (route.request().method() === "POST") {
          posts.push(route.request().postDataJSON());
          await route.fulfill({ status: 201, json: order });
        } else {
          await route.fallback();
        }
      });
      await new AutoCorePage(page, DE_FINANCE.purchaseOrders.list.create).navigate("/purchase-orders/new");

      const search = page.getByRole("combobox", { name: create.searchLabel });
      await expect(search).toBeFocused();
      await expect(page.getByRole("option")).toHaveCount(2);

      for (const term of ["Mahle", "K-2002", "Fiat"]) {
        await search.fill(term);
        await expect(page.getByRole("option")).toHaveCount(1);
        await expect(page.getByRole("option", { name: /Mahle Filter/ })).toBeVisible();
      }
      if (viewport.width < 768) {
        const box = await page.getByRole("option", { name: /Mahle Filter/ }).boundingBox();
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
        await expectNoPageScroll(page);
      }
      await testInfo.attach(`po-create-vendor-found-by-brand-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });

      await page.keyboard.press("Enter");
      const createButton = page.getByRole("button", { name: create.createButton });
      await expect(createButton).toBeFocused();
      expect(posts).toHaveLength(0);
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/\/purchase-orders\/po-new/);
      await expect(page.getByRole("heading", { name: order.order_number, exact: true })).toBeVisible();
      expect(posts).toHaveLength(1);
      expect(posts[0]).toMatchObject({ vendorId: "v-mahle" });
      expect(errors).toEqual([]);
    });

    test(`WHEN the list opens THEN its aria-label is translated, not Suggestions (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await mockVendors(page, [mahle, birner]);
      await new AutoCorePage(page, DE_FINANCE.purchaseOrders.list.create).navigate("/purchase-orders/new");

      await expect(page.getByRole("listbox", { name: create.listLabel })).toBeVisible();
      await expect(page.getByRole("listbox", { name: "Suggestions" })).toHaveCount(0);
      await testInfo.attach(`po-create-vendor-listbox-label-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      expect(errors).toEqual([]);
    });

    test(`WHEN the search text is inside a name THEN only containing vendors show, no fuzzy hits (${viewport.name})`, async ({
      page,
    }, testInfo) => {
      const errors = trackErrors(page);
      await mockVendors(page, [mahle, birner]);
      await new AutoCorePage(page, DE_FINANCE.purchaseOrders.list.create).navigate("/purchase-orders/new");

      const search = page.getByRole("combobox", { name: create.searchLabel });
      await search.fill("AHLE F");
      await expect(page.getByRole("option")).toHaveCount(1);
      await expect(page.getByRole("option", { name: /Mahle Filter/ })).toBeVisible();
      await testInfo.attach(`po-create-vendor-substring-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });

      await search.fill("mhl");
      await expect(page.getByText(create.noMatch)).toBeVisible();
      await expect(page.getByRole("option")).toHaveCount(0);
      await testInfo.attach(`po-create-vendor-no-fuzzy-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      expect(errors).toEqual([]);
    });

    test(`WHEN nothing matches THEN the empty state is shown (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await mockVendors(page, [mahle, birner]);
      await new AutoCorePage(page, DE_FINANCE.purchaseOrders.list.create).navigate("/purchase-orders/new");

      await page.getByRole("combobox", { name: create.searchLabel }).fill("zzzz");
      await expect(page.getByText(create.noMatch)).toBeVisible();
      await testInfo.attach(`po-create-vendor-no-match-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      expect(errors).toEqual([]);
    });

    test(`WHEN there are no vendors THEN a plain message replaces the dead end (${viewport.name})`, async ({
      page,
    }, testInfo) => {
      const errors = trackErrors(page);
      await mockVendors(page, []);
      await new AutoCorePage(page, DE_FINANCE.purchaseOrders.list.create).navigate("/purchase-orders/new");

      await expect(page.getByText(create.noVendors)).toBeVisible();
      await testInfo.attach(`po-create-no-vendors-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      expect(errors).toEqual([]);
    });
  });
}
