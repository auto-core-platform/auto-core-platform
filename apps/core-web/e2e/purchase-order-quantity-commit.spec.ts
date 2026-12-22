import { test, expect, type Page } from "@playwright/test";
import { DE_FINANCE } from "./helpers/de-finance";
import { AutoCorePage } from "./pom/AutoCorePage";
import { trackErrors } from "./utils/track-errors";
import { mockPurchaseOrder, openPurchaseOrder, PO_MOCK_ID } from "./utils/purchase-order-mocks";

const SEND = DE_FINANCE.purchaseOrders.detail.send;

async function openQuantityField(page: Page) {
  await openPurchaseOrder(page, DE_FINANCE.purchaseOrders.list.create, "PO-2026-0004");
  await page.getByRole("button", { name: "12", exact: true }).click();
  const input = page.getByRole("textbox", { name: "Menge OF-1007-MAH" });
  await expect(input).toBeFocused();
  return input;
}

for (const width of [375, 1280]) {
  test.describe(`AUT-3286 purchase order quantity (${width}px)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 812 });
    });

    test(`WHEN a quantity is typed and Escape is pressed THEN nothing is sent and the old quantity returns (${width}px)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      const writes = await mockPurchaseOrder(page, { status: "DRAFT" });
      const input = await openQuantityField(page);
      await input.pressSequentially("55");
      // Longer than the former 750 ms autosave debounce.
      await page.waitForTimeout(1800);
      await input.press("Escape");

      const quantity = page.getByRole("button", { name: "12", exact: true });
      await expect(quantity).toBeVisible();
      await page.waitForTimeout(1000);
      expect(writes).toEqual([]);
      await quantity.scrollIntoViewIfNeeded();
      await testInfo.attach(`po-quantity-escape-discarded-de-${width}`, { body: await page.screenshot(), contentType: "image/png" });
      expect(errors).toEqual([]);
    });

    for (const key of ["Enter", "Tab"] as const) {
      test(`WHEN a quantity is confirmed with ${key} THEN it is saved exactly once without intermediate values (${width}px)`, async ({ page }, testInfo) => {
        const errors = trackErrors(page);
        const writes = await mockPurchaseOrder(page, { status: "DRAFT" });
        const input = await openQuantityField(page);
        await input.pressSequentially("1");
        await page.waitForTimeout(1000);
        await input.pressSequentially("4");
        await page.waitForTimeout(1000);
        expect(writes).toEqual([]);
        await input.press(key);

        const quantity = page.getByRole("button", { name: "14", exact: true });
        await expect(quantity).toBeVisible();
        await page.waitForTimeout(1000);
        expect(writes).toEqual([{ quantity: 14 }]);
        await quantity.scrollIntoViewIfNeeded();
        await testInfo.attach(`po-quantity-${key.toLowerCase()}-saved-de-${width}`, { body: await page.screenshot(), contentType: "image/png" });
        expect(errors).toEqual([]);
      });
    }

    test(`WHEN the order is sent by e-mail with the quantity field open THEN the quantity is saved before the send (${width}px)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      const writes = await mockPurchaseOrder(page, { status: "DRAFT" });
      let saveAnswered = false;
      let savedBeforeSend: boolean | undefined;
      // Holds the save back so that a send which does not wait would overtake it.
      await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_MOCK_ID}/items/item-1`), async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        saveAnswered = true;
        await route.fallback();
      });
      await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_MOCK_ID}/send`), async (route) => {
        savedBeforeSend = saveAnswered;
        await route.fulfill({ json: {} });
      });
      const input = await openQuantityField(page);
      await input.fill("14");

      await page.getByRole("button", { name: DE_FINANCE.actions.send }).click();
      await page.getByLabel(SEND.recipient).fill("sales@teilehandel.example");
      const submit = page.getByRole("button", { name: SEND.submit, exact: true });
      await submit.click();
      // Busy while the save is held back, so a second click cannot send twice.
      await expect(submit).toBeDisabled();
      await expect(submit).toHaveAttribute("aria-busy", "true");

      await expect(page.getByText(SEND.sent.replace("{{email}}", "sales@teilehandel.example"))).toBeVisible();
      expect(savedBeforeSend).toBe(true);
      expect(writes).toEqual([{ quantity: 14 }]);
      const quantity = page.getByRole("button", { name: "14", exact: true });
      await expect(quantity).toBeVisible();
      await quantity.scrollIntoViewIfNeeded();
      await testInfo.attach(`po-quantity-saved-before-send-de-${width}`, { body: await page.screenshot(), contentType: "image/png" });
      expect(errors).toEqual([]);
    });

    test(`WHEN the order is marked as sent with the quantity field open THEN the quantity is saved first (${width}px)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      const writes = await mockPurchaseOrder(page, { status: "DRAFT" });
      await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_MOCK_ID}/mark-as-sent`), async (route) => {
        writes.push("mark-as-sent");
        await route.fulfill({ json: {} });
      });
      const input = await openQuantityField(page);
      await input.fill("14");

      await page.getByRole("button", { name: DE_FINANCE.actions.markAsSent }).click();

      await expect(page.getByText(DE_FINANCE.purchaseOrders.detail.toast.markedSent)).toBeVisible();
      expect(writes).toEqual([{ quantity: 14 }, "mark-as-sent"]);
      const quantity = page.getByRole("button", { name: "14", exact: true });
      await expect(quantity).toBeVisible();
      await quantity.scrollIntoViewIfNeeded();
      await testInfo.attach(`po-quantity-saved-before-mark-sent-de-${width}`, { body: await page.screenshot(), contentType: "image/png" });
      expect(errors).toEqual([]);
    });

    test(`WHEN the save is rejected THEN the order is not marked as sent (${width}px)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page, { status: 400, urlSuffix: "/items/item-1" });
      const writes = await mockPurchaseOrder(page, { status: "DRAFT", patchStatus: 400 });
      await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_MOCK_ID}/mark-as-sent`), async (route) => {
        writes.push("mark-as-sent");
        await route.fulfill({ json: {} });
      });
      const input = await openQuantityField(page);
      await input.fill("100000");

      await page.getByRole("button", { name: DE_FINANCE.actions.markAsSent }).click();

      await expect(page.getByText(DE_FINANCE.purchaseOrders.detail.toast.quantityNotSaved)).toBeVisible();
      await page.waitForTimeout(500);
      expect(writes).toEqual([{ quantity: 100000 }]);
      const quantity = page.getByRole("button", { name: "12", exact: true });
      await quantity.scrollIntoViewIfNeeded();
      await testInfo.attach(`po-quantity-rejected-not-marked-sent-de-${width}`, { body: await page.screenshot(), contentType: "image/png" });
      expect(errors).toEqual([]);
    });

    test(`WHEN the save fails while the send dialog is open THEN no e-mail is sent (${width}px)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page, { status: 400, urlSuffix: "/items/item-1" });
      const writes = await mockPurchaseOrder(page, { status: "DRAFT", patchStatus: 400 });
      await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_MOCK_ID}/items/item-1`), async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        await route.fallback();
      });
      await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_MOCK_ID}/send`), async (route) => {
        writes.push("send");
        await route.fulfill({ json: {} });
      });
      const input = await openQuantityField(page);
      await input.fill("100000");

      await page.getByRole("button", { name: DE_FINANCE.actions.send }).click();
      await page.getByLabel(SEND.recipient).fill("sales@teilehandel.example");
      await page.getByRole("button", { name: SEND.submit, exact: true }).click();

      await expect(page.getByText(DE_FINANCE.purchaseOrders.detail.toast.quantityNotSaved)).toBeVisible();
      await expect(page.getByRole("dialog")).toBeVisible();
      expect(writes).toEqual([{ quantity: 100000 }]);
      await testInfo.attach(`po-quantity-rejected-not-sent-de-${width}`, { body: await page.screenshot(), contentType: "image/png" });
      expect(errors).toEqual([]);
    });
  });
}
