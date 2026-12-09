import { test, expect, type Page } from "@playwright/test";
import { DE_FINANCE } from "./helpers/de-finance";
import { AutoCorePage } from "./pom/AutoCorePage";
import { expectNoPageScroll } from "./utils/phone-layout";
import { trackErrors } from "./utils/track-errors";
import {
  createMockPurchaseOrder,
  createMockVendor,
  createMockListResponse,
} from "./utils/mock-factories";

const detail = DE_FINANCE.purchaseOrders.detail;
const PO_ID = "po-locked-1";
const VENDOR_ID = "vendor-locked-1";

async function mockOrder(page: Page, status: "SENT" | "COMPLETED") {
  const vendor = createMockVendor({ id: VENDOR_ID, name: "Nordstern Ersatzteile GmbH" });
  const quantityReceived = status === "COMPLETED" ? 12 : 0;
  const order = createMockPurchaseOrder({
    id: PO_ID,
    order_number: "PO-2026-0004",
    status,
    vendor_id: VENDOR_ID,
    vendor,
    items: [
      {
        id: "item-1",
        catalog_item_id: "cat-1",
        quantity: 12,
        quantity_received: quantityReceived,
        unit_cost: 15.0,
        catalog_item: { sku: "OF-1043", name: "Oelfilter" },
      },
    ],
  });
  const writes: string[] = [];
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}`), async (route) => {
    if (route.request().method() !== "GET") writes.push(route.request().method());
    await route.fulfill({ json: order });
  });
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/receipts`), (route) =>
    route.fulfill({ json: [] }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/items/**`), async (route) => {
    writes.push(route.request().method());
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
  return writes;
}

const viewports = [
  { name: "375", width: 375, height: 812 },
  { name: "1280", width: 1280, height: 720 },
] as const;

for (const viewport of viewports) {
  test.describe(`AUT-1555 purchase order lock (${viewport.name}px)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
    });

    test(`WHEN a completed order is opened THEN it is read-only without quick add or editable quantity (${viewport.name})`, async ({
      page,
    }, testInfo) => {
      const errors = trackErrors(page);
      const writes = await mockOrder(page, "COMPLETED");
      await new AutoCorePage(page, DE_FINANCE.purchaseOrders.list.create).navigate(`/purchase-orders/${PO_ID}`);

      await expect(page.getByRole("heading", { name: "PO-2026-0004", exact: true })).toBeVisible();
      await expect(page.getByTestId("po-read-only-note")).toHaveText(detail.readOnlyCompleted);
      await expect(page.getByPlaceholder(detail.searchPartsPlaceholder)).toHaveCount(0);
      await expect(page.getByRole("button", { name: "12", exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: detail.editOrder })).toHaveCount(0);
      expect(writes).toEqual([]);
      await page.getByTestId("po-read-only-note").scrollIntoViewIfNeeded();
      if (viewport.width < 768) await expectNoPageScroll(page);
      await testInfo.attach(`po-completed-read-only-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      expect(errors).toEqual([]);
    });

    test(`WHEN a sent order is opened THEN changes need "Bestellung ändern" and the vendor warning (${viewport.name})`, async ({
      page,
    }, testInfo) => {
      const errors = trackErrors(page);
      await mockOrder(page, "SENT");
      await new AutoCorePage(page, DE_FINANCE.purchaseOrders.list.create).navigate(`/purchase-orders/${PO_ID}`);

      await expect(page.getByPlaceholder(detail.searchPartsPlaceholder)).toHaveCount(0);
      await expect(page.getByRole("button", { name: "12", exact: true })).toHaveCount(0);
      const editButton = page.getByRole("button", { name: detail.editOrder });
      await expect(editButton).toBeVisible();
      if (viewport.width < 768) {
        const box = await editButton.boundingBox();
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
      await editButton.scrollIntoViewIfNeeded();
      await testInfo.attach(`po-sent-locked-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });

      await editButton.click();
      const dialog = page.getByRole("alertdialog");
      await expect(dialog.getByText(detail.editOrderConfirm.warning)).toBeVisible();
      await testInfo.attach(`po-sent-edit-confirm-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });

      await dialog.getByRole("button", { name: detail.editOrderConfirm.confirm }).click();
      await expect(page.getByPlaceholder(detail.searchPartsPlaceholder)).toBeVisible();
      await expect(page.getByRole("button", { name: "12", exact: true })).toBeVisible();
      await testInfo.attach(`po-sent-unlocked-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      expect(errors).toEqual([]);
    });
  });
}
