import { test, expect, type Page } from "@playwright/test";
import { DE_FINANCE } from "./helpers/de-finance";
import { AutoCorePage } from "./pom/AutoCorePage";
import { expectNoPageScroll } from "./utils/phone-layout";
import { trackErrors } from "./utils/track-errors";
import { mockPurchaseOrder, PO_MOCK_ID } from "./utils/purchase-order-mocks";

const detail = DE_FINANCE.purchaseOrders.detail;
const PO_ID = PO_MOCK_ID;

async function mockOrder(page: Page, status: "SENT" | "COMPLETED") {
  return mockPurchaseOrder(page, { status, quantityReceived: status === "COMPLETED" ? 12 : 0, unitCost: 15.0 });
}

for (const viewport of [{ name: "375", width: 375, height: 812 }] as const) {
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

    test(`WHEN the unlocked sent order gets a new quantity THEN it is saved, confirmed and kept after reload (${viewport.name})`, async ({
      page,
    }, testInfo) => {
      const errors = trackErrors(page);
      const writes = await mockOrder(page, "SENT");
      await new AutoCorePage(page, DE_FINANCE.purchaseOrders.list.create).navigate(`/purchase-orders/${PO_ID}`);

      await page.getByRole("button", { name: detail.editOrder }).click();
      await page
        .getByRole("alertdialog")
        .getByRole("button", { name: detail.editOrderConfirm.confirm })
        .click();
      await page.getByRole("button", { name: "12", exact: true }).click();
      const input = page.getByRole("spinbutton");
      await input.fill("14");
      await input.press("Enter");

      await expect(page.getByText("Menge auf 14 aktualisiert")).toBeVisible();
      expect(writes).toContainEqual({ quantity: 14 });
      await testInfo.attach(`po-sent-quantity-saved-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });

      await page.reload();
      await expect(page.getByText("14", { exact: true }).first()).toBeVisible();
      expect(errors).toEqual([]);
    });
  });
}
