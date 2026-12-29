import { test, expect } from "./fixtures/test";
import { DE_FINANCE } from "./helpers/de-finance";
import { expectNoPageScroll } from "./utils/phone-layout";
import { mockPurchaseOrder, openPurchaseOrder } from "./utils/purchase-order-mocks";
import { RecordPagePOM } from "./pom/RecordPagePOM";

/** AUT-2574: a draft order of an inactive vendor cannot be sent; the reason is visible under the buttons (synthetic data). */
const detail = DE_FINANCE.purchaseOrders.detail;

for (const width of [375, 1280]) {
  test(`AUT-2574: WHEN the vendor of a draft order is inactive THEN send is disabled with the reason (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 });
    await mockPurchaseOrder(page, { status: "DRAFT", vendorActive: false });
    await openPurchaseOrder(page, DE_FINANCE.purchaseOrders.list.create, "PO-2026-0004");

    const reason = page.locator("#po-vendor-inactive-reason");
    await expect(reason).toHaveText(detail.vendorInactiveReason);
    for (const id of ["purchaseOrder.send", "purchaseOrder.markAsSent"]) {
      await new RecordPagePOM(page).expectBlocked(id, detail.vendorInactiveReason);
    }
    // One reason line for both buttons, not one each.
    await expect(page.getByText(detail.vendorInactiveReason)).toHaveCount(1);
    if (width < 768) await expectNoPageScroll(page);
    await reason.scrollIntoViewIfNeeded();
    await expect(reason).toBeInViewport();
    await testInfo.attach(`po-vendor-inactive-send-disabled-de-${width}`, {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });
}
