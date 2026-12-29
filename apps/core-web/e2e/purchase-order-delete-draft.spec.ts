import { test, expect } from "./fixtures/test";
import { DE_FINANCE } from "./helpers/de-finance";
import { AutoCorePage } from "./pom/AutoCorePage";
import { expectNoPageScroll } from "./utils/phone-layout";
import { trackErrors } from "./utils/track-errors";
import { createMockPurchaseOrder } from "./utils/mock-factories";
import { mockCursorList } from "./utils/cursor-list-mock";
import { mockPurchaseOrder, PO_MOCK_ID } from "./utils/purchase-order-mocks";
import { heightOf } from "./utils/height-of";
import { RecordPagePOM } from "./pom/RecordPagePOM";

const detail = DE_FINANCE.purchaseOrders.detail;
const list = DE_FINANCE.purchaseOrders.list;
const ORDER_URL = `/api/purchase-orders/${PO_MOCK_ID}`;

test.describe("AUT-1573 delete draft in the detail (375px)", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    for (const path of ["/api/me/sites", "/api/saved-views"]) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }));
    }
    await mockCursorList(page, {
      path: "/api/purchase-orders",
      rows: [createMockPurchaseOrder({ id: "po-other", order_number: "PO-2026-0005", status: "SENT" })],
    });
  });

  test("WHEN a draft is deleted from the menu and confirmed THEN the list opens (delete-draft-confirm-de-375)", async ({
    page,
  }, testInfo) => {
    const errors = trackErrors(page);
    await mockPurchaseOrder(page, { status: "DRAFT", orderNumber: "PO-2026-0006" });
    // Like the backend: once deleted, the order and its receipts are gone (a refetch would be a 404 error).
    let deleted = false;
    for (const url of [ORDER_URL, `${ORDER_URL}/receipts`]) {
      await page.route(AutoCorePage.apiRouteMatcher(url), (route) => {
        if (route.request().method() === "DELETE") {
          deleted = true;
          return route.fulfill({ status: 200, json: { id: PO_MOCK_ID } });
        }
        return deleted ? route.fulfill({ status: 404, json: { message: "not found" } }) : route.fallback();
      });
    }
    await new AutoCorePage(page, list.create).navigate(`/purchase-orders/${PO_MOCK_ID}`);

    const recordPage = new RecordPagePOM(page);
    await expect.poll(heightOf(await recordPage.opener("purchaseOrder.delete"))).toBeGreaterThanOrEqual(44);
    const item = await recordPage.step("purchaseOrder.delete");
    await expect(item).toHaveText(detail.deleteDraft);
    await expect.poll(heightOf(item)).toBeGreaterThanOrEqual(44);
    await item.click();

    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toBeVisible();
    await expectNoPageScroll(page);
    await testInfo.attach("delete-draft-confirm-de-375", { body: await page.screenshot(), contentType: "image/png" });
    await dialog.getByRole("button", { name: DE_FINANCE.actions.delete }).click();

    await expect(page).toHaveURL(/\/purchase-orders$/);
    await expect(page.getByRole("heading", { name: list.title, exact: true })).toBeVisible();
    await expect(page.getByText("PO-2026-0005").first()).toBeVisible();
    expect(deleted).toBe(true);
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
    await new RecordPagePOM(page).run("purchaseOrder.delete");
    await page.getByRole("alertdialog").getByRole("button", { name: DE_FINANCE.actions.delete }).click();

    const toast = page.locator("[data-sonner-toast][data-type=\"error\"]");
    await expect(toast).toBeVisible();
    await expect(toast).toHaveCSS("opacity", "1");
    await expect(page).toHaveURL(new RegExp(`/purchase-orders/${PO_MOCK_ID}$`));
    await testInfo.attach("delete-draft-error-de-375", { body: await page.screenshot(), contentType: "image/png" });
  });

  test("WHEN the order is sent THEN the menu offers no delete (delete-draft-sent-de-375)", async ({ page }, testInfo) => {
    await mockPurchaseOrder(page, { status: "SENT" });
    await new AutoCorePage(page, list.create).navigate(`/purchase-orders/${PO_MOCK_ID}`);
    await expect(page.getByRole("heading", { name: "PO-2026-0004", exact: true })).toBeVisible();
    // The later steps and "PDF ansehen" (AUT-2586) stay, the draft delete is gone.
    const recordPage = new RecordPagePOM(page);
    await recordPage.expectNotOffered("purchaseOrder.delete");
    await expect(await recordPage.step("purchaseOrder.viewPdf")).toHaveText(/PDF/);
    await expect(await recordPage.step("purchaseOrder.resend")).toHaveText(DE_FINANCE.actions.resend);
    await testInfo.attach("delete-draft-sent-de-375", { body: await page.screenshot(), contentType: "image/png" });
  });
});
