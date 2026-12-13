import { test, expect } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import { DE_FINANCE } from "./helpers/de-finance";
import { trackErrors } from "./utils/track-errors";
import {
  createMockPurchaseOrder,
  createMockVendor,
} from "./utils/mock-factories";
import {
  mockPurchaseOrder,
  openPurchaseOrder,
  PO_MOCK_ID,
} from "./utils/purchase-order-mocks";

const detail = DE_FINANCE.purchaseOrders.detail;
const ORDER_NUMBER = "PO-2026-0006";
const SKUS = ["OF-1007-MAH", "SP-1035-MAH", "WB-2001-MAH"];

test.describe("AUT-1572 line order", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
  });

  test("WHEN the middle line of three is changed THEN the lines keep their order and no errors occur", async ({
    page,
  }, testInfo) => {
    const errors = trackErrors(page);
    await mockPurchaseOrder(page, {
      status: "DRAFT",
      orderNumber: ORDER_NUMBER,
    });
    const order = createMockPurchaseOrder({
      id: PO_MOCK_ID,
      order_number: ORDER_NUMBER,
      status: "DRAFT",
      vendor_id: "vendor-mock-1",
      vendor: createMockVendor({
        id: "vendor-mock-1",
        name: "Nordstern Ersatzteile GmbH",
      }),
      items: SKUS.map((sku, index) => ({
        id: `item-${index + 1}`,
        catalog_item_id: `cat-${index + 1}`,
        quantity: 4,
        quantity_received: 0,
        unit_cost: 10,
        catalog_item: { sku, name: `Teil ${index + 1}` },
      })),
    });
    // Later routes win over the ones mockPurchaseOrder registered.
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_MOCK_ID}`),
      (route) => route.fulfill({ json: order }),
    );
    await page.route(
      AutoCorePage.apiRouteMatcher(
        `/api/purchase-orders/${PO_MOCK_ID}/items/item-2`,
      ),
      async (route) => {
        const body = JSON.parse(route.request().postData() || "{}") as {
          unitCost?: number;
        };
        if (body.unitCost !== undefined)
          Object.assign(order.items[1], { unit_cost: body.unitCost });
        await route.fulfill({ json: order });
      },
    );
    await openPurchaseOrder(
      page,
      DE_FINANCE.purchaseOrders.list.create,
      ORDER_NUMBER,
    );

    const skuCells = page.locator("tbody tr td:first-child");
    await expect(skuCells).toHaveText(SKUS);

    await page
      .getByRole("button", { name: new RegExp(`^${detail.editCost}:`) })
      .nth(1)
      .click();
    await page.getByRole("textbox", { name: detail.editCost }).fill("12,5");
    await page.getByRole("textbox", { name: detail.editCost }).press("Enter");
    await expect(
      page
        .locator('[data-sonner-toast][data-type="success"]')
        .filter({ hasText: detail.toast.costUpdated }),
    ).toBeVisible();
    await expect(
      page
        .getByRole("button", { name: new RegExp(`^${detail.editCost}:`) })
        .nth(1),
    ).toContainText("12,50");

    await expect(skuCells).toHaveText(SKUS);
    await page.waitForTimeout(400);
    await testInfo.attach("po-line-order-after-edit-de-1280", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    expect(errors).toEqual([]);
  });
});
