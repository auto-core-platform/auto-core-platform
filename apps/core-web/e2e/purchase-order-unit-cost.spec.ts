import { test, expect, type Page, type TestInfo } from "@playwright/test";
import { DE_FINANCE } from "./helpers/de-finance";
import { expectNoPageScroll } from "./utils/phone-layout";
import { trackErrors } from "./utils/track-errors";
import { mockPurchaseOrder, openPurchaseOrder } from "./utils/purchase-order-mocks";

const detail = DE_FINANCE.purchaseOrders.detail;
const ORDER_NUMBER = "PO-2026-0006";

async function open(page: Page) {
  await openPurchaseOrder(page, DE_FINANCE.purchaseOrders.list.create, ORDER_NUMBER);
}

const attach = async (page: Page, testInfo: TestInfo, name: string) =>
  testInfo.attach(name, { body: await page.screenshot(), contentType: "image/png" });

const costButton = (page: Page) => page.getByRole("button", { name: new RegExp(`^${detail.editCost}:`) });
const costInput = (page: Page) => page.getByRole("textbox", { name: detail.editCost });

for (const viewport of [
  { name: "375", width: 375, height: 812 },
  { name: "1280", width: 1280, height: 720 },
] as const) {
  test.describe(`AUT-1570 unit cost (${viewport.name}px)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
    });

    test(`WHEN the cost of a draft line is typed as "17,50" and Enter pressed THEN 17.5 is saved (${viewport.name})`, async ({
      page,
    }, testInfo) => {
      const errors = trackErrors(page);
      const patches = await mockPurchaseOrder(page, { status: "DRAFT", orderNumber: ORDER_NUMBER, unitCost: 67 });
      await open(page);
      await costButton(page).scrollIntoViewIfNeeded();
      const box = await costButton(page).boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      await costButton(page).click();
      await costInput(page).fill("17,50");
      if (viewport.width < 768) await expectNoPageScroll(page);
      await testInfo.attach(`po-unit-cost-editing-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      await costInput(page).press("Enter");
      const toast = page.locator('[data-sonner-toast][data-type="success"]').filter({ hasText: detail.toast.costUpdated });
      await expect(toast).toBeVisible();
      expect(patches).toEqual([{ unitCost: 17.5 }]);
      await expect(costInput(page)).toHaveCount(0);
      await expect(costButton(page)).toContainText("17,50");
      await expect(toast).toHaveAttribute("data-mounted", "true");
      await page.waitForTimeout(400);
      await attach(page, testInfo, `po-unit-cost-saved-de-${viewport.name}`);
      expect(errors).toEqual([]);
    });

    test(`WHEN Escape is pressed while editing THEN nothing is saved (${viewport.name})`, async ({ page }, testInfo) => {
      const patches = await mockPurchaseOrder(page, { status: "DRAFT", orderNumber: ORDER_NUMBER, unitCost: 67 });
      await open(page);
      await costButton(page).click();
      await costInput(page).fill("5");
      await costInput(page).press("Escape");
      await expect(costInput(page)).toHaveCount(0);
      await expect(costButton(page)).toBeVisible();
      expect(patches).toEqual([]);
      await testInfo.attach(`po-unit-cost-cancelled-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });

    test(`WHEN the cost is not a number THEN an error shows and nothing is saved (${viewport.name})`, async ({
      page,
    }, testInfo) => {
      const patches = await mockPurchaseOrder(page, { status: "DRAFT", orderNumber: ORDER_NUMBER, unitCost: 67 });
      await open(page);
      await costButton(page).click();
      await costInput(page).fill("abc");
      await costInput(page).press("Enter");
      const toast = page.locator('[data-sonner-toast][data-type="error"]').filter({ hasText: detail.toast.invalidCost });
      await expect(toast).toBeVisible();
      await expect(toast).toHaveAttribute("data-mounted", "true");
      await page.waitForTimeout(400);
      await expect(costInput(page)).toHaveValue("abc");
      expect(patches).toEqual([]);
      await testInfo.attach(`po-unit-cost-invalid-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });

    test(`WHEN the API rejects the cost THEN the error is shown (${viewport.name})`, async ({ page }, testInfo) => {
      await mockPurchaseOrder(page, { status: "DRAFT", orderNumber: ORDER_NUMBER, unitCost: 67, patchStatus: 409 });
      await open(page);
      await costButton(page).click();
      await costInput(page).fill("17,5");
      await costInput(page).press("Enter");
      const toast = page.locator('[data-sonner-toast][data-type="error"]');
      await expect(toast).toBeVisible();
      await expect(toast).toHaveAttribute("data-mounted", "true");
      await page.waitForTimeout(400);
      await testInfo.attach(`po-unit-cost-rejected-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });

    test(`WHEN goods were received and the order is unlocked THEN the cost is locked with a visible reason (${viewport.name})`, async ({
      page,
    }, testInfo) => {
      const patches = await mockPurchaseOrder(page, {
        status: "PARTIAL",
        orderNumber: ORDER_NUMBER,
        quantityReceived: 4,
        unitCost: 67,
      });
      await open(page);
      await page.getByTestId("po-edit-order").click();
      await page.getByRole("alertdialog").getByRole("button", { name: detail.editOrderConfirm.confirm }).click();
      const locked = page.getByTestId("po-cost-locked");
      await expect(locked).toContainText("67,00");
      await expect(costButton(page)).toHaveCount(0);
      await locked.getByTestId("po-cost-locked-hint").click();
      await expect(page.getByRole("dialog", { name: detail.editCost })).toContainText(detail.costLockedReceived);
      expect(patches).toEqual([]);
      await attach(page, testInfo, `po-unit-cost-locked-de-${viewport.name}`);
    });
  });
}
