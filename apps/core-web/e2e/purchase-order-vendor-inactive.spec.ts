import { test, expect } from "@playwright/test";
import { DE_FINANCE } from "./helpers/de-finance";
import { expectNoPageScroll } from "./utils/phone-layout";
import { mockPurchaseOrder, openPurchaseOrder } from "./utils/purchase-order-mocks";

/** AUT-2574: a draft order of an inactive vendor cannot be sent; the reason is visible under the buttons (synthetic data). */
const detail = DE_FINANCE.purchaseOrders.detail;

for (const width of [375, 1280]) {
  test(`AUT-2574: WHEN the vendor of a draft order is inactive THEN send is disabled with the reason (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 });
    await mockPurchaseOrder(page, { status: "DRAFT", vendorActive: false });
    await openPurchaseOrder(page, DE_FINANCE.purchaseOrders.list.create, "PO-2026-0004");

    const reason = page.locator("#po-vendor-inactive-reason");
    await expect(reason).toHaveText(detail.vendorInactiveReason);
    for (const name of [DE_FINANCE.actions.send, DE_FINANCE.actions.markAsSent]) {
      const button = page.getByRole("button", { name });
      await expect(button).toBeDisabled();
      await expect(button).toHaveAttribute("aria-describedby", "po-vendor-inactive-reason");
    }
    if (width < 768) await expectNoPageScroll(page);
    await reason.scrollIntoViewIfNeeded();
    await testInfo.attach(`po-vendor-inactive-send-disabled-de-${width}`, {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });
}
