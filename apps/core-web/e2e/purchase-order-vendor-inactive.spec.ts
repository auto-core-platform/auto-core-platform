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

    const recordPage = new RecordPagePOM(page);
    await expect(recordPage.mainAction).toHaveText(DE_FINANCE.actions.send);
    for (const id of ["purchaseOrder.send", "purchaseOrder.markAsSent"]) {
      await recordPage.expectBlocked(id, detail.vendorInactiveReason);
    }
    // On the page the reason stands once, under the main button.
    const reason = page.getByText(detail.vendorInactiveReason);
    await expect(reason).toHaveCount(1);
    await expect(reason).toBeInViewport();
    if (width < 768) await expectNoPageScroll(page);
    await testInfo.attach(`po-vendor-inactive-send-disabled-de-${width}`, {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });
}
