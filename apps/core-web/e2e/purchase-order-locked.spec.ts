import { test, expect, type Page } from "@playwright/test";
import { DE_FINANCE } from "./helpers/de-finance";
import { DE_STATUS } from "./helpers/de-enums";
import { AutoCorePage } from "./pom/AutoCorePage";
import { expectNoPageScroll } from "./utils/phone-layout";
import { trackErrors } from "./utils/track-errors";
import { mockPurchaseOrder, PO_MOCK_ID } from "./utils/purchase-order-mocks";

const detail = DE_FINANCE.purchaseOrders.detail;
const PO_ID = PO_MOCK_ID;

async function mockOrder(page: Page, status: "SENT" | "PARTIAL" | "COMPLETED") {
  return mockPurchaseOrder(page, { status, quantityReceived: status === "COMPLETED" ? 12 : status === "PARTIAL" ? 5 : 0, unitCost: 15.0 });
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
      await expect(page.getByText(DE_STATUS.COMPLETED, { exact: true }).first()).toBeVisible();
      await expect(page.getByPlaceholder(detail.searchPartsPlaceholder)).toHaveCount(0);
      await expect(page.getByRole("button", { name: "12", exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: detail.editOrder })).toHaveCount(0);
      expect(writes).toEqual([]);
      await page.getByTestId("po-line-card").first().scrollIntoViewIfNeeded();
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

    for (const status of ["SENT", "PARTIAL"] as const) {
      const key = status.toLowerCase();
      const unlock = async (page: Page) => {
        await new AutoCorePage(page, DE_FINANCE.purchaseOrders.list.create).navigate(`/purchase-orders/${PO_ID}`);
        await page.getByRole("button", { name: detail.editOrder }).click();
        await page
          .getByRole("alertdialog")
          .getByRole("button", { name: detail.editOrderConfirm.confirm })
          .click();
        await page.getByRole("button", { name: "12", exact: true }).click();
      };

      test(`WHEN the unlocked ${key} order gets a new quantity THEN it is saved, confirmed and kept after reload (${viewport.name})`, async ({
        page,
      }, testInfo) => {
        const errors = trackErrors(page);
        const writes = await mockOrder(page, status);
        await unlock(page);
        const input = page.getByRole("textbox", { name: /^Menge / });
        await input.fill("14");
        await input.press("Enter");

        const toast = page.getByText("Menge auf 14 aktualisiert");
        await expect(toast).toBeVisible();
        await page.waitForTimeout(500);
        expect(writes).toEqual([{ quantity: 14 }]);
        await testInfo.attach(`po-${key}-quantity-saved-de-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: "image/png",
        });

        await page.reload();
        await expect(page.getByRole("button", { name: detail.editOrder })).toBeVisible();
        await expect(page.getByText("14", { exact: true }).first()).toBeVisible();
        await testInfo.attach(`po-${key}-quantity-reloaded-de-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: "image/png",
        });
        expect(errors).toEqual([]);
      });
    }

    test(`WHEN the unlocked partial order gets a quantity below the received one THEN a hint shows and nothing is saved (${viewport.name})`, async ({
      page,
    }, testInfo) => {
      const writes = await mockOrder(page, "PARTIAL");
      await new AutoCorePage(page, DE_FINANCE.purchaseOrders.list.create).navigate(`/purchase-orders/${PO_ID}`);
      await page.getByRole("button", { name: detail.editOrder }).click();
      await page
        .getByRole("alertdialog")
        .getByRole("button", { name: detail.editOrderConfirm.confirm })
        .click();
      await page.getByRole("button", { name: "12", exact: true }).click();
      const input = page.getByRole("textbox", { name: /^Menge / });
      await input.fill("2");
      await page.waitForTimeout(1000);
      await input.press("Enter");

      await expect(page.getByText("Menge kann nicht unter 5 (bereits empfangen) reduziert werden")).toBeVisible();
      await page.waitForTimeout(500);
      expect(writes).toEqual([]);
      await testInfo.attach(`po-partial-below-received-hint-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });
  });
}
