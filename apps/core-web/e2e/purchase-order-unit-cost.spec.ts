import { test, expect, type Page } from "@playwright/test";
import { DE_FINANCE } from "./helpers/de-finance";
import { AutoCorePage } from "./pom/AutoCorePage";
import { expectNoPageScroll } from "./utils/phone-layout";
import { trackErrors } from "./utils/track-errors";
import { createMockPurchaseOrder, createMockVendor, createMockListResponse } from "./utils/mock-factories";

const detail = DE_FINANCE.purchaseOrders.detail;
const PO_ID = "po-unit-cost-1";
const VENDOR_ID = "vendor-unit-cost-1";

async function mockOrder(page: Page, opts: { received: number; patchStatus?: number }) {
  const vendor = createMockVendor({ id: VENDOR_ID, name: "Nordstern Ersatzteile GmbH" });
  const order = createMockPurchaseOrder({
    id: PO_ID,
    order_number: "PO-2026-0006",
    status: "DRAFT",
    vendor_id: VENDOR_ID,
    vendor,
    items: [
      {
        id: "item-1",
        catalog_item_id: "cat-1",
        quantity: 12,
        quantity_received: opts.received,
        unit_cost: 67,
        catalog_item: { sku: "OF-1007-MAH", name: "Oelfilter" },
      },
    ],
  });
  const patches: unknown[] = [];
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}`), (route) =>
    route.fulfill({ json: order }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/items/item-1`), async (route) => {
    patches.push(JSON.parse(route.request().postData() || "{}"));
    if (opts.patchStatus && opts.patchStatus >= 400) {
      await route.fulfill({ status: opts.patchStatus, json: { message: "Preis gesperrt" } });
      return;
    }
    await route.fulfill({ json: order });
  });
  await page.route(AutoCorePage.apiRouteMatcher("/api/vendors"), (route) =>
    route.fulfill({ json: createMockListResponse([vendor]) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher("/api/inventory"), (route) =>
    route.fulfill({ json: createMockListResponse([]) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), (route) =>
    route.fulfill({ json: [] }),
  );
  return patches;
}

async function open(page: Page) {
  await new AutoCorePage(page, DE_FINANCE.purchaseOrders.list.create).navigate(`/purchase-orders/${PO_ID}`);
  await expect(page.getByRole("heading", { name: "PO-2026-0006", exact: true })).toBeVisible();
}

const costButton = (page: Page) => page.getByRole("button", { name: new RegExp(`^${detail.editCost}`) });
const costInput = (page: Page) => page.getByRole("textbox", { name: detail.editCost });

for (const viewport of [
  { name: "375", width: 375, height: 812 },
  { name: "1280", width: 1280, height: 720 },
] as const) {
  test.describe(`AUT-1570 unit cost (${viewport.name}px)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
    });

    test(`WHEN the cost of a draft line is typed as "17,50" and Enter pressed THEN 17.5 is saved (${viewport.name})`, async ({
      page,
    }, testInfo) => {
      const errors = trackErrors(page);
      const patches = await mockOrder(page, { received: 0 });
      await open(page);
      await costButton(page).scrollIntoViewIfNeeded();
      const box = await costButton(page).boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      await costButton(page).click();
      await costInput(page).fill("17,50");
      if (viewport.width < 768) await expectNoPageScroll(page);
      await testInfo.attach(`po-unit-cost-editing-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      await costInput(page).press("Enter");
      await expect(page.getByText(detail.toast.costUpdated)).toBeVisible();
      expect(patches).toEqual([{ unitCost: 17.5 }]);
      await expect(costInput(page)).toHaveCount(0);
      await testInfo.attach(`po-unit-cost-saved-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      expect(errors).toEqual([]);
    });

    test(`WHEN Escape is pressed while editing THEN nothing is saved (${viewport.name})`, async ({ page }, testInfo) => {
      const patches = await mockOrder(page, { received: 0 });
      await open(page);
      await costButton(page).click();
      await costInput(page).fill("5");
      await costInput(page).press("Escape");
      await expect(costInput(page)).toHaveCount(0);
      await expect(costButton(page)).toBeVisible();
      expect(patches).toEqual([]);
      await testInfo.attach(`po-unit-cost-cancelled-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });

    test(`WHEN the cost is not a number THEN an error shows and nothing is saved (${viewport.name})`, async ({
      page,
    }, testInfo) => {
      const patches = await mockOrder(page, { received: 0 });
      await open(page);
      await costButton(page).click();
      await costInput(page).fill("abc");
      await costInput(page).press("Enter");
      await expect(page.getByText(detail.toast.invalidCost)).toBeVisible();
      expect(patches).toEqual([]);
      await testInfo.attach(`po-unit-cost-invalid-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });

    test(`WHEN the API rejects the cost THEN the error is shown (${viewport.name})`, async ({ page }, testInfo) => {
      await mockOrder(page, { received: 0, patchStatus: 409 });
      await open(page);
      await costButton(page).click();
      await costInput(page).fill("17,5");
      await costInput(page).press("Enter");
      await expect(page.locator('[data-sonner-toast][data-type="error"]')).toBeVisible();
      await testInfo.attach(`po-unit-cost-rejected-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });

    test(`WHEN goods were received THEN the cost is locked with a reason (${viewport.name})`, async ({
      page,
    }, testInfo) => {
      const patches = await mockOrder(page, { received: 4 });
      await open(page);
      const locked = page.getByTestId("po-cost-locked");
      await expect(locked).toHaveAttribute("title", detail.costLockedReceived);
      await expect(costButton(page)).toHaveCount(0);
      expect(patches).toEqual([]);
      await locked.scrollIntoViewIfNeeded();
      await testInfo.attach(`po-unit-cost-locked-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });
  });
}
