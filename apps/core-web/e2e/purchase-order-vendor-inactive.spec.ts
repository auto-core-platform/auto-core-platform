import { test, expect } from "./fixtures/test";
import { DE_FINANCE } from "./helpers/de-finance";
import { expectNoPageScroll } from "./utils/phone-layout";
import { mockPurchaseOrder, openPurchaseOrder } from "./utils/purchase-order-mocks";
import { openOrderMenu, orderMainButton } from "./utils/purchase-order-steps";

/** AUT-2574: a draft order of an inactive vendor cannot be sent; the reason is visible under the buttons (synthetic data). */
const detail = DE_FINANCE.purchaseOrders.detail;

for (const width of [375, 1280]) {
  test(`AUT-2574: WHEN the vendor of a draft order is inactive THEN send is disabled with the reason (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 });
    await mockPurchaseOrder(page, { status: "DRAFT", vendorActive: false });
    await openPurchaseOrder(page, DE_FINANCE.purchaseOrders.list.create, "PO-2026-0004");

    const send = orderMainButton(page);
    await expect(send).toHaveText(DE_FINANCE.actions.send);
    await expect(send).toBeDisabled();
    await expect(send).toHaveAccessibleDescription(detail.vendorInactiveReason);
    const reason = page.getByTestId("document-totals").getByText(detail.vendorInactiveReason);
    await expect(reason).toBeVisible();
    const markAsSent = (await openOrderMenu(page, "status")).getByRole("menuitem", { name: DE_FINANCE.actions.markAsSent });
    await expect(markAsSent).toBeDisabled();
    await expect(markAsSent).toContainText(detail.vendorInactiveReason);
    if (width < 768) await expectNoPageScroll(page);
    await testInfo.attach(`po-vendor-inactive-send-disabled-de-${width}`, {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });
}
