import { test, expect, type Page, type Route } from "@playwright/test";
import { DE_FINANCE } from "./helpers/de-finance";
import { deErrorCode } from "./helpers/de-errors";
import { AutoCorePage } from "./pom/AutoCorePage";
import { mockScopeContextHandshake } from "./utils/scope-context-handshake";
import { expectNoPageScroll } from "./utils/phone-layout";
import {
  createMockPurchaseOrder,
  createMockVendor,
  createMockStorageLocation,
  createMockListResponse,
} from "./utils/mock-factories";

const PO_ID = "po-over-delivery";
const VENDOR_ID = "vendor-over-delivery";
const detail = DE_FINANCE.purchaseOrders.detail;
const overDelivery = detail.receiveDialog.overDelivery;

const json = (body: unknown, status = 200) => (route: Route) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

function lineOf(over: Record<string, number> = {}) {
  return {
    id: "item-1",
    catalog_item_id: "cat-1",
    quantity: 10,
    quantity_received: 0,
    quantity_over_accepted: 0,
    quantity_rejected: 0,
    unit_cost: 15.0,
    catalog_item: { sku: "TEST-SKU-1", name: "Test Part" },
    ...over,
  };
}

/** PO with an open rest of 10; `onReceive` answers the receive call. */
async function openReceiveDialog(
  page: Page,
  onReceive: (route: Route, body: { items: Record<string, unknown>[] }) => Promise<void>,
) {
  const vendor = createMockVendor({ id: VENDOR_ID, name: "Nordstern Ersatzteile GmbH" });
  const order = createMockPurchaseOrder({
    id: PO_ID,
    order_number: "PO-2026-1561",
    status: "SENT",
    vendor_id: VENDOR_ID,
    vendor,
    items: [lineOf()],
  });
  let current: unknown = order;
  const flowErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") flowErrors.push(`console: ${message.text()}`);
  });
  page.on("pageerror", (error) => flowErrors.push(`pageerror: ${error.message}`));
  page.on("response", (response) => {
    if (response.status() >= 400) flowErrors.push(`${response.status()} ${response.url()}`);
  });
  await mockScopeContextHandshake(page);
  await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), json([]));
  await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), json([]));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}`), (route) => json(current)(route));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/receipts`), json([]));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/receive`), async (route) => {
    await onReceive(route, route.request().postDataJSON());
  });
  await page.route(AutoCorePage.apiRouteMatcher("/api/vendors"), json(createMockListResponse([vendor])));
  await page.route(AutoCorePage.apiRouteMatcher("/api/inventory"), json(createMockListResponse([])));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), json([]));
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/inventory/locations"),
    json([createMockStorageLocation({ id: "wh-parts", code: "WH-VIE-01", name: "Teilelager", type: "warehouse" })]),
  );
  await page.goto(`/purchase-orders/${PO_ID}`);
  await page.getByRole("button", { name: DE_FINANCE.actions.receiveGoods }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  return {
    dialog,
    order,
    flowErrors,
    setCurrent: (next: unknown) => {
      current = next;
    },
  };
}

for (const viewport of [
  { name: "1280", width: 1280, height: 900 },
  { name: "375", width: 375, height: 812 },
]) {
  test.describe(`AUT-1561 over-delivery (de-${viewport.name})`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("WHEN 12 of an open rest of 10 are received and accepted THEN the order quantity is raised and noted on the line", async ({
      page,
    }, testInfo) => {
      let sent: { items: Record<string, unknown>[] } | null = null;
      const ctx = await openReceiveDialog(page, async (route, body) => {
        sent = body;
        const accepted = {
          ...ctx.order,
          status: "COMPLETED",
          items: [lineOf({ quantity: 12, quantity_received: 12, quantity_over_accepted: 2 })],
        };
        ctx.setCurrent(accepted);
        await json(accepted)(route);
      });
      const confirm = ctx.dialog.getByRole("button", { name: DE_FINANCE.actions.confirmReceipt });

      await ctx.dialog.getByRole("spinbutton").fill("12");
      await expect(ctx.dialog.getByText("2 Stück mehr als bestellt")).toBeVisible();
      await expect(confirm).toBeDisabled();

      const accept = ctx.dialog.getByRole("radio", { name: overDelivery.accept });
      const reject = ctx.dialog.getByRole("radio", { name: overDelivery.reject });
      await expect(accept).toBeInViewport({ ratio: 1 });
      await expect(reject).toBeInViewport({ ratio: 1 });
      await expect(ctx.dialog.getByRole("spinbutton")).toBeInViewport({ ratio: 1 });
      if (viewport.width === 375) {
        expect((await accept.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
        expect((await reject.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
        await expectNoPageScroll(page);
        expect(
          await ctx.dialog.locator("table").evaluate((table) => table.parentElement!.scrollWidth - table.parentElement!.clientWidth),
        ).toBeLessThanOrEqual(0);
      }
      await testInfo.attach(`over-delivery-choice-pending-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });

      await accept.click();
      await expect(confirm).toBeEnabled();
      await confirm.click();

      await expect(page.getByText(detail.toast.received, { exact: true })).toBeVisible();
      expect(sent).toMatchObject({ items: [{ itemId: "item-1", quantity: 12, overDelivery: "ACCEPT" }] });
      await expect(page.getByTestId("over-delivery-note-item-1")).toContainText("2 Stück Mehrlieferung angenommen");
      await page.getByTestId("over-delivery-note-item-1").scrollIntoViewIfNeeded();
      await expect(page.getByTestId("over-delivery-note-item-1")).toBeInViewport({ ratio: 1 });
      await testInfo.attach(`over-delivery-accepted-line-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      expect(ctx.flowErrors).toEqual([]);
    });

    test("WHEN 12 of an open rest of 10 are received and returned THEN only the rest is booked and the return is noted", async ({
      page,
    }, testInfo) => {
      let sent: { items: Record<string, unknown>[] } | null = null;
      const ctx = await openReceiveDialog(page, async (route, body) => {
        sent = body;
        const returned = {
          ...ctx.order,
          status: "COMPLETED",
          items: [lineOf({ quantity_received: 10, quantity_rejected: 2 })],
        };
        ctx.setCurrent(returned);
        await json(returned)(route);
      });

      await ctx.dialog.getByRole("spinbutton").fill("12");
      await ctx.dialog.getByRole("radio", { name: overDelivery.reject }).click();
      await ctx.dialog.getByRole("button", { name: DE_FINANCE.actions.confirmReceipt }).click();

      await expect(page.getByText(detail.toast.received, { exact: true })).toBeVisible();
      expect(sent).toMatchObject({ items: [{ itemId: "item-1", quantity: 12, overDelivery: "REJECT" }] });
      await expect(page.getByTestId("over-delivery-note-item-1")).toContainText("2 Stück an Lieferant zurückgesendet");
      await page.getByTestId("over-delivery-note-item-1").scrollIntoViewIfNeeded();
      await expect(page.getByTestId("over-delivery-note-item-1")).toBeInViewport({ ratio: 1 });
      await testInfo.attach(`over-delivery-returned-line-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      expect(ctx.flowErrors).toEqual([]);
    });
  });
}

test("WHEN the API refuses the accepted over-delivery THEN the German error is shown and the dialog stays open", async ({
  page,
}, testInfo) => {
  const ctx = await openReceiveDialog(page, async (route) => {
    await json(
      {
        statusCode: 409,
        code: "PURCHASE_RECEIPT_ACCEPT_RESERVED",
        message: "Cannot raise the quantity of a purchase order item linked to a parts reservation.",
      },
      409,
    )(route);
  });

  await ctx.dialog.getByRole("spinbutton").fill("12");
  await ctx.dialog.getByRole("radio", { name: overDelivery.accept }).click();
  await ctx.dialog.getByRole("button", { name: DE_FINANCE.actions.confirmReceipt }).click();

  await expect(page.getByText(deErrorCode("PURCHASE_RECEIPT_ACCEPT_RESERVED"))).toBeVisible();
  await expect(ctx.dialog).toBeVisible();
  await testInfo.attach("over-delivery-accept-refused-de-1280", {
    body: await page.screenshot(),
    contentType: "image/png",
  });
});

test("WHEN the quantity fits the open rest THEN no over-delivery choice is shown", async ({ page }, testInfo) => {
  let sent: { items: Record<string, unknown>[] } | null = null;
  const ctx = await openReceiveDialog(page, async (route, body) => {
    sent = body;
    await json({ ...ctx.order, status: "COMPLETED" })(route);
  });

  await ctx.dialog.getByRole("spinbutton").fill("10");
  await expect(ctx.dialog.getByTestId("over-delivery-item-1")).toHaveCount(0);
  await testInfo.attach("over-delivery-within-rest-no-choice-de-1280", {
    body: await page.screenshot(),
    contentType: "image/png",
  });
  await ctx.dialog.getByRole("button", { name: DE_FINANCE.actions.confirmReceipt }).click();
  await expect(page.getByText(detail.toast.received, { exact: true })).toBeVisible();
  expect(sent?.items[0]).not.toHaveProperty("overDelivery");
});
