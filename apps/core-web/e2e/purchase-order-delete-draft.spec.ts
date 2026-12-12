import { test, expect } from "@playwright/test";
import { DE_FINANCE } from "./helpers/de-finance";
import { AutoCorePage } from "./pom/AutoCorePage";
import { expectNoPageScroll } from "./utils/phone-layout";
import { trackErrors } from "./utils/track-errors";
import { createMockListResponse } from "./utils/mock-factories";
import { mockPurchaseOrder, PO_MOCK_ID } from "./utils/purchase-order-mocks";

const detail = DE_FINANCE.purchaseOrders.detail;
const list = DE_FINANCE.purchaseOrders.list;
const ORDER_URL = `/api/purchase-orders/${PO_MOCK_ID}`;

test.describe("AUT-1573 delete draft in the detail (375px)", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.route(AutoCorePage.apiRouteMatcher("/api/purchase-orders"), (route) =>
      route.fulfill({ json: createMockListResponse([]) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher("/api/purchase-orders/capped-count"), (route) =>
      route.fulfill({ json: { count: 0, isCapped: false } }),
    );
  });

  test("WHEN a draft is deleted from the menu and confirmed THEN the list opens (delete-draft-confirm-de-375)", async ({
    page,
  }, testInfo) => {
    const errors = trackErrors(page);
    const writes = await mockPurchaseOrder(page, { status: "DRAFT", orderNumber: "PO-2026-0006" });
    await new AutoCorePage(page, list.create).navigate(`/purchase-orders/${PO_MOCK_ID}`);

    const trigger = page.getByTestId("po-more-menu");
    await expect(trigger).toBeVisible();
    expect((await trigger.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await trigger.click();
    const item = page.getByRole("menuitem", { name: detail.deleteDraft });
    expect((await item.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await item.click();

    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toBeVisible();
    await expectNoPageScroll(page);
    await testInfo.attach("delete-draft-confirm-de-375", { body: await page.screenshot(), contentType: "image/png" });
    await dialog.getByRole("button", { name: DE_FINANCE.actions.delete }).click();

    await expect(page).toHaveURL(/\/purchase-orders$/);
    expect(writes).toContain("DELETE");
    await testInfo.attach("delete-draft-list-de-375", { body: await page.screenshot(), contentType: "image/png" });
    expect(errors).toEqual([]);
  });

  test("WHEN the delete fails THEN the detail stays with an error toast (delete-draft-error-de-375)", async ({
    page,
  }, testInfo) => {
    await mockPurchaseOrder(page, { status: "DRAFT", orderNumber: "PO-2026-0006" });
    await page.route(AutoCorePage.apiRouteMatcher(ORDER_URL), (route) =>
      route.request().method() === "DELETE"
        ? route.fulfill({ status: 500, json: { message: "boom" } })
        : route.fallback(),
    );
    await new AutoCorePage(page, list.create).navigate(`/purchase-orders/${PO_MOCK_ID}`);
    await page.getByTestId("po-more-menu").click();
    await page.getByRole("menuitem", { name: detail.deleteDraft }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: DE_FINANCE.actions.delete }).click();

    await expect(page.locator("[data-sonner-toast][data-type=\"error\"]")).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/purchase-orders/${PO_MOCK_ID}$`));
    await testInfo.attach("delete-draft-error-de-375", { body: await page.screenshot(), contentType: "image/png" });
  });

  test("WHEN the order is sent THEN no delete menu is offered (delete-draft-sent-de-375)", async ({ page }, testInfo) => {
    await mockPurchaseOrder(page, { status: "SENT" });
    await new AutoCorePage(page, list.create).navigate(`/purchase-orders/${PO_MOCK_ID}`);
    await expect(page.getByRole("heading", { name: "PO-2026-0004", exact: true })).toBeVisible();
    await expect(page.getByTestId("po-more-menu")).toHaveCount(0);
    await testInfo.attach("delete-draft-sent-de-375", { body: await page.screenshot(), contentType: "image/png" });
  });
});
