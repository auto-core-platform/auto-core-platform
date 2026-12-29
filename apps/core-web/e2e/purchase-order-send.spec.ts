import { test, expect, type Page, type Route } from "@playwright/test";
import { trackFlowErrors } from "./helpers/flow-errors";
import { DE_FINANCE } from "./helpers/de-finance";
import deErrors from "../../../locales/de/errors.json" with { type: "json" };
import { AutoCorePage } from "./pom/AutoCorePage";
import { expectNoPageScroll } from "./utils/phone-layout";
import {
  createMockInventoryItem,
  createMockListResponse,
  createMockPurchaseOrder,
  createMockVendor,
} from "./utils/mock-factories";
import { RecordPagePOM } from "./pom/RecordPagePOM";

const PO_ID = "po-send-1";
const VENDOR_ID = "vendor-send-1";
const SEND = DE_FINANCE.purchaseOrders.detail.send;

type Captured = { noteBody: unknown; sendBody: Record<string, string> | null; markAsSentCalls: number; sendCalls: number };

async function mockDraftOrder(page: Page, sendResponse: { status: number; body: unknown }): Promise<Captured> {
  const captured: Captured = { noteBody: null, sendBody: null, markAsSentCalls: 0, sendCalls: 0 };
  const vendor = createMockVendor({ id: VENDOR_ID, name: "Beispiel Teilehandel", email: "sales@teilehandel.example" });
  let order = createMockPurchaseOrder({
    id: PO_ID,
    order_number: "PO-2026-0006",
    status: "DRAFT",
    vendor_id: VENDOR_ID,
    vendor,
    site: { name: "Graz", address_street: null, address_zip: null, address_city: null },
    items: [
      {
        id: "item-1",
        catalog_item_id: "cat-1",
        quantity: 10,
        quantity_received: 0,
        unit_cost: 15.0,
        catalog_item: { sku: "TEST-SKU-1", name: "Test Part" },
      },
    ],
  });
  const json = (body: () => unknown) => async (route: Route) => {
    if (route.request().method() !== "GET") return route.fallback();
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body()) });
  };
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}`), async (route) => {
    if (route.request().method() !== "PATCH") return json(() => order)(route);
    captured.noteBody = route.request().postDataJSON();
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(order) });
  });
  await page.route(AutoCorePage.apiRouteMatcher("/api/vendors"), json(() => createMockListResponse([vendor])));
  await page.route(AutoCorePage.apiRouteMatcher("/api/inventory"), json(() => createMockListResponse([createMockInventoryItem()])));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), json(() => []));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/send`), async (route) => {
    captured.sendCalls += 1;
    captured.sendBody = route.request().postDataJSON() as Record<string, string>;
    if (sendResponse.status === 200) order = { ...order, status: "SENT" };
    await route.fulfill({ status: sendResponse.status, contentType: "application/json", body: JSON.stringify(sendResponse.body) });
  });
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/mark-as-sent`), async (route) => {
    captured.markAsSentCalls += 1;
    order = { ...order, status: "SENT" };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(order) });
  });
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/pdf`), (route) =>
    route.fulfill({ status: 200, contentType: "application/pdf", body: "%PDF-1.4" }),
  );
  return captured;
}

async function openSendDialog(page: Page) {
  await page.goto(`/purchase-orders/${PO_ID}`);
  await new RecordPagePOM(page).run("purchaseOrder.send");
  await expect(page.getByRole("dialog")).toBeVisible();
}

test.describe("AUT-1568: send purchase order to the vendor", () => {
  for (const width of [375, 1280]) {
    test(`WHEN a draft order is sent THEN the PDF goes to the prefilled vendor address and the status becomes sent (${width}px)`, async ({ page }, testInfo) => {
      const flowErrors = trackFlowErrors(page);
      const captured = await mockDraftOrder(page, { status: 200, body: { id: PO_ID, status: "SENT" } });
      await page.setViewportSize({ width, height: 844 });
      await openSendDialog(page);

      const recipient = page.getByLabel(SEND.recipient);
      await expect(recipient).toHaveValue("sales@teilehandel.example");
      await expect(page.getByRole("button", { name: SEND.preview })).toBeVisible();
      await expect(page.getByRole("button", { name: SEND.markOnly })).toBeVisible();
      // AUT-3299: remark field and the warning about the site's missing address.
      await page.getByLabel(SEND.note).fill("bitte vor 10 Uhr");
      const addAddress = page.getByRole("link", { name: SEND.addAddress });
      await expect(addAddress).toHaveAttribute("href", "/settings/sites");
      if (width === 375) {
        await expect.poll(async () => Math.round((await addAddress.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44);
        for (const name of [SEND.preview, SEND.markOnly, SEND.submit]) {
          const box = (await page.getByRole("button", { name, exact: true }).boundingBox())!;
          expect(box.height, name).toBeGreaterThanOrEqual(44);
        }
        await expectNoPageScroll(page);
      }
      await testInfo.attach(`purchase-order-send-dialog-de-${width}`, { body: await page.screenshot(), contentType: "image/png" });

      await page.getByRole("button", { name: SEND.submit, exact: true }).click();
      await expect(page.getByText(SEND.sent.replace("{{email}}", "sales@teilehandel.example"))).toBeVisible();
      expect(captured.noteBody).toEqual({ supplierNote: "bitte vor 10 Uhr" });
      expect(captured.sendBody).toMatchObject({ recipientEmail: "sales@teilehandel.example", language: "de" });
      expect(captured.markAsSentCalls).toBe(0);
      await testInfo.attach(`purchase-order-sent-de-${width}`, { body: await page.screenshot(), contentType: "image/png" });
      expect(flowErrors.consoleErrors).toEqual([]);
      expect(flowErrors.failedResponses).toEqual([]);
    });
  }

  test("WHEN the e-mail cannot be delivered THEN an error shows and the order stays a draft", async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page, { allowStatuses: [422] });
    await mockDraftOrder(page, {
      status: 422,
      body: { statusCode: 422, code: "PURCHASE_ORDER_EMAIL_NOT_DELIVERED", message: "not delivered" },
    });
    await openSendDialog(page);
    await page.getByRole("button", { name: SEND.submit, exact: true }).click();
    await expect(page.getByText(deErrors.codes.PURCHASE_ORDER_EMAIL_NOT_DELIVERED)).toBeVisible();
    await expect(page.getByRole("dialog")).toBeVisible();
    await testInfo.attach("purchase-order-send-error-de-1280", { body: await page.screenshot(), contentType: "image/png" });
    expect(flowErrors.consoleErrors).toEqual([]);
    expect(flowErrors.failedResponses).toEqual([]);
  });

  test("WHEN 'send' is double clicked THEN one request leaves and the dialog can send again", async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page, { allowStatuses: [422] });
    const captured = await mockDraftOrder(page, {
      status: 422,
      body: { statusCode: 422, code: "PURCHASE_ORDER_EMAIL_NOT_DELIVERED", message: "not delivered" },
    });
    await openSendDialog(page);
    const submit = page.getByRole("button", { name: SEND.submit, exact: true });
    // The delay lets the failed answer arrive before the second click, as in the reported case.
    await submit.dblclick({ delay: 300 });
    await expect(page.getByText(deErrors.codes.PURCHASE_ORDER_EMAIL_NOT_DELIVERED)).toBeVisible();
    await expect(submit).toBeEnabled();
    expect(captured.sendCalls).toBe(1);
    await testInfo.attach("purchase-order-send-double-click-de-1280", { body: await page.screenshot(), contentType: "image/png" });
    expect(flowErrors.consoleErrors).toEqual([]);
    expect(flowErrors.failedResponses).toEqual([]);
  });

  test("WHEN 'only mark as sent' is chosen THEN no e-mail is sent and the order is marked sent", async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page);
    const captured = await mockDraftOrder(page, { status: 200, body: {} });
    await openSendDialog(page);
    await page.getByRole("button", { name: SEND.markOnly }).click();
    await expect(page.getByText(DE_FINANCE.purchaseOrders.detail.toast.markedSent)).toBeVisible();
    expect(captured.markAsSentCalls).toBe(1);
    expect(captured.sendBody).toBeNull();
    await testInfo.attach("purchase-order-mark-only-de-1280", { body: await page.screenshot(), contentType: "image/png" });
    expect(flowErrors.consoleErrors).toEqual([]);
    expect(flowErrors.failedResponses).toEqual([]);
  });
});
