import { test, expect, type Page, type TestInfo } from "./fixtures/test";
import deErrors from "../../../locales/de/errors.json" with { type: "json" };
import deFinance from "../../../locales/de/finance.json" with { type: "json" };
import { AutoCorePage } from "./pom/AutoCorePage";
import { ensureDefaultScopeContextHandshake } from "./utils/scope-context-handshake";
import { RecordPagePOM } from "./pom/RecordPagePOM";
import { expectNoPageScroll } from "./utils/phone-layout";
import {
  createMockPurchaseOrder,
  createMockVendor,
  createMockInventoryItem,
  createMockListResponse,
} from "./utils/mock-factories";

const PO_ID = "po-receipts-1";
const VENDOR_ID = "vendor-receipts-1";
const receipts = deFinance.purchaseOrders.detail.receipts;
const history = deFinance.purchaseOrders.detail.history;

type MockReceipt = {
  id: string;
  delivery_note_number: string | null;
  received_on: string;
  note: string | null;
  received_by: { id: string; name: string };
  createdAt: string;
  lines: { purchase_order_item_id: string; quantity: number }[];
  reversed: { at: string; reason: string; by: { id: string; name: string } } | null;
  reversal_block: string | null;
};

const receipt = (over: Partial<MockReceipt> = {}): MockReceipt => ({
  id: "r1",
  delivery_note_number: "LS-4711",
  received_on: "2026-12-01",
  note: null,
  received_by: { id: "u1", name: "Anna Teile" },
  createdAt: "2026-12-01T09:00:00.000Z",
  lines: [{ purchase_order_item_id: "item-1", quantity: 4 }],
  reversed: null,
  reversal_block: null,
  ...over,
});

type Server = {
  receipts: MockReceipt[];
  history: unknown[];
  writes: { method: string; path: string; body: unknown }[];
  /** When set, the next write is refused with this error code. */
  refusal: string | null;
};

const event = (id: string, type: string, over: Record<string, unknown>) => ({
  id,
  type,
  occurredAt: "2026-12-02T10:00:00.000Z",
  actor: { userId: "u1", name: "Anna Teile", isSystem: false },
  itemId: null,
  itemLabel: null,
  from: null,
  to: null,
  ...over,
});

/** A small stateful API: a reversal or correction changes what the next reads return. */
async function mockOrderPage(page: Page, initial: MockReceipt[]) {
  const server: Server = { receipts: initial, history: [], writes: [], refusal: null };
  await ensureDefaultScopeContextHandshake(page);
  const api = (path: string) => AutoCorePage.apiRouteMatcher(path);
  await page.route(api("/api/me/sites"), (route) => route.fulfill({ json: [] }));
  await page.route(api("/api/saved-views"), (route) => route.fulfill({ json: [] }));
  const vendor = createMockVendor({ id: VENDOR_ID, name: "Nordstern Ersatzteile GmbH" });
  const po = createMockPurchaseOrder({
    id: PO_ID,
    order_number: "PO-2026-0043",
    status: "PARTIAL",
    vendor_id: VENDOR_ID,
    vendor,
    items: [
      {
        id: "item-1",
        catalog_item_id: "cat-1",
        catalog_item: { id: "cat-1", sku: "BRK-001", name: "Bremsbelag" },
        quantity: 10,
        quantity_received: 4,
        unit_cost: "12.50",
      },
    ],
  });
  await page.route(api(`/api/purchase-orders/${PO_ID}`), (route) => route.fulfill({ json: po }));
  await page.route(api(`/api/purchase-orders/${PO_ID}/receipts`), (route) =>
    route.fulfill({ json: server.receipts }),
  );
  await page.route(api(`/api/purchase-orders/${PO_ID}/history`), (route) =>
    route.fulfill({ json: { data: server.history, nextCursor: null } }),
  );
  await page.route(api(`/api/purchase-orders/${PO_ID}/receipts/r1/reverse`), (route) => {
    const body = route.request().postDataJSON() as { reason: string };
    server.writes.push({ method: route.request().method(), path: "reverse", body });
    if (server.refusal) {
      // Like the server: the next read carries the reason for the refusal.
      server.receipts = server.receipts.map((row) =>
        row.id === "r1" ? { ...row, reversal_block: server.refusal } : row,
      );
      return route.fulfill({ status: 409, json: { statusCode: 409, code: server.refusal } });
    }
    server.receipts = server.receipts.map((row) =>
      row.id === "r1"
        ? {
            ...row,
            reversed: { at: "2026-12-02T10:00:00.000Z", reason: body.reason, by: row.received_by },
            reversal_block: "PURCHASE_RECEIPT_ALREADY_REVERSED",
          }
        : row,
    );
    server.history = [
      event("h1", "GOODS_RECEIPT_REVERSED", {
        itemId: "item-1",
        itemLabel: "BRK-001 · Bremsbelag",
        to: "-4",
        reason: body.reason,
      }),
    ];
    return route.fulfill({ status: 204, body: "" });
  });
  await page.route(api(`/api/purchase-orders/${PO_ID}/receipts/r1`), (route) => {
    const body = route.request().postDataJSON() as { deliveryNoteNumber: string };
    server.writes.push({ method: route.request().method(), path: "correct", body });
    server.history = [
      event("h2", "RECEIPT_DELIVERY_NOTE_CORRECTED", {
        from: server.receipts[0].delivery_note_number,
        to: body.deliveryNoteNumber,
      }),
    ];
    server.receipts = server.receipts.map((row) =>
      row.id === "r1" ? { ...row, delivery_note_number: body.deliveryNoteNumber } : row,
    );
    return route.fulfill({ status: 204, body: "" });
  });
  await page.route(api("/api/vendors"), (route) =>
    route.fulfill({ json: createMockListResponse([vendor]) }),
  );
  await page.route(api("/api/inventory"), (route) =>
    route.fulfill({ json: createMockListResponse([createMockInventoryItem({})]) }),
  );
  await page.route(api(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), (route) =>
    route.fulfill({ json: [] }),
  );
  return server;
}

function collectConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

/** The success toast slides in from the edge: measure the page after it is gone. */
async function expectSettledLayout(page: Page, width: number) {
  if (width >= 768) return;
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0, { timeout: 10_000 });
  await expectNoPageScroll(page);
}

async function openOrder(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await new AutoCorePage(page, "").navigate(`/purchase-orders/${PO_ID}`);
}

const rows = (page: Page) => page.getByTestId("purchase-order-receipts").locator("li");

const receiptsCard = (page: Page) => page.getByTestId("purchase-order-receipts-card");

/** Toasts and the phone's bottom bar must not cover the evidence. */
async function cardShot(page: Page): Promise<Buffer> {
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0, { timeout: 10_000 });
  await receiptsCard(page).evaluate((node) => node.scrollIntoView({ block: "center" }));
  return receiptsCard(page).screenshot();
}

async function attach(testInfo: TestInfo, name: string, body: Buffer) {
  await testInfo.attach(name, { body, contentType: "image/png" });
}

test.describe("AUT-3287: take back and correct a goods receipt", () => {
  for (const width of [375, 1280]) {
    test(`a receipt is taken back with a reason and the history names person, reason and quantity (${width}px)`, async ({
      page,
    }, testInfo) => {
      const consoleErrors = collectConsoleErrors(page);
      const server = await mockOrderPage(page, [receipt()]);
      await openOrder(page, width);

      await rows(page).first().getByRole("button", { name: receipts.reverse }).click();
      const dialog = page.getByTestId("po-reverse-receipt-dialog");
      const submit = dialog.getByRole("button", { name: receipts.reverse });
      await expect(submit).toBeDisabled();
      await expect(dialog.getByText(receipts.reasonRequired, { exact: true })).toBeVisible();
      await attach(testInfo, `goods-receipt-reverse-reason-required-de-${width}`, await dialog.screenshot());

      await dialog.getByRole("textbox").fill("Falsche Menge gezählt");
      await submit.click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByText(receipts.reversedDone)).toBeVisible();
      expect(server.writes).toEqual([
        { method: "POST", path: "reverse", body: { reason: "Falsche Menge gezählt" } },
      ]);

      const row = rows(page).first();
      await expect(row).toContainText(receipts.reversedBadge);
      await expect(row).toContainText("Anna Teile: Falsche Menge gezählt");
      await expect(row.getByRole("button")).toHaveCount(0);
      const entry = page.getByTestId("purchase-order-history-entry").first();
      await expect(entry).toContainText(history.event.GOODS_RECEIPT_REVERSED);
      await expect(entry).toContainText(history.reversed.replace("{{quantity}}", "4"));
      await expect(entry).toContainText(history.reason.replace("{{reason}}", "Falsche Menge gezählt"));
      await expect(entry).toContainText("Anna Teile");
      await expectSettledLayout(page, width);
      expect(consoleErrors).toEqual([]);
      await attach(testInfo, `goods-receipt-reversed-row-de-${width}`, await cardShot(page));
      await attach(
        testInfo,
        `goods-receipt-reversed-history-de-${width}`,
        await page.getByTestId("purchase-order-history-card").screenshot(),
      );
    });

    test(`a consumed, billed or older receipt is locked and says why (${width}px)`, async ({
      page,
    }, testInfo) => {
      const consoleErrors = collectConsoleErrors(page);
      await mockOrderPage(page, [
        receipt({ reversal_block: "PURCHASE_RECEIPT_REVERSAL_CONSUMED" }),
        receipt({ id: "r2", delivery_note_number: "LS-4712", reversal_block: "PURCHASE_RECEIPT_REVERSAL_INVOICED" }),
        receipt({ id: "r3", delivery_note_number: "LS-4600", reversal_block: "PURCHASE_RECEIPT_REVERSAL_UNLINKED" }),
      ]);
      await openOrder(page, width);

      const expected = [
        receipts.block.PURCHASE_RECEIPT_REVERSAL_CONSUMED,
        receipts.block.PURCHASE_RECEIPT_REVERSAL_INVOICED,
        receipts.block.PURCHASE_RECEIPT_REVERSAL_UNLINKED,
      ];
      await expect(rows(page)).toHaveCount(expected.length);
      for (const [index, reason] of expected.entries()) {
        const row = rows(page).nth(index);
        const button = row.getByRole("button", { name: receipts.reverse });
        await expect(button).toBeDisabled();
        await expect(button).toHaveAccessibleDescription(reason);
        // The document itself stays correctable.
        await expect(row.getByRole("button", { name: receipts.correct })).toBeEnabled();
      }
      if (width < 768) await expectNoPageScroll(page);
      expect(consoleErrors).toEqual([]);
      await attach(testInfo, `goods-receipt-reversal-locked-de-${width}`, await cardShot(page));
    });

    test(`the delivery note number is corrected and logged (${width}px)`, async ({ page }, testInfo) => {
      const consoleErrors = collectConsoleErrors(page);
      const server = await mockOrderPage(page, [receipt()]);
      await openOrder(page, width);

      await rows(page).first().getByRole("button", { name: receipts.correct }).click();
      const dialog = page.getByTestId("po-correct-receipt-dialog");
      await expect(dialog.getByText(receipts.noChange, { exact: true })).toBeVisible();
      await dialog.getByLabel(deFinance.purchaseOrders.detail.receiveDialog.deliveryNoteNumber).fill("LS-4117");
      await expect(dialog.getByRole("button", { name: receipts.save })).toBeEnabled();
      await attach(testInfo, `goods-receipt-correct-dialog-de-${width}`, await dialog.screenshot());

      await dialog.getByRole("button", { name: receipts.save }).click();
      await expect(dialog).toHaveCount(0);
      expect(server.writes).toEqual([
        { method: "PATCH", path: "correct", body: { deliveryNoteNumber: "LS-4117" } },
      ]);
      await expect(rows(page).first()).toContainText("LS-4117");
      const entry = page.getByTestId("purchase-order-history-entry").first();
      await expect(entry).toContainText(history.event.RECEIPT_DELIVERY_NOTE_CORRECTED);
      await expect(entry).toContainText("LS-4711 → LS-4117");
      await expectSettledLayout(page, width);
      expect(consoleErrors).toEqual([]);
      await attach(
        testInfo,
        `goods-receipt-corrected-history-de-${width}`,
        await page.getByTestId("purchase-order-history-card").screenshot(),
      );
    });
  }

  test("a refused reversal keeps the dialog open and shows the server text", async ({ page }, testInfo) => {
    const server = await mockOrderPage(page, [receipt()]);
    server.refusal = "PURCHASE_RECEIPT_REVERSAL_CONSUMED";
    await openOrder(page, 1280);

    await rows(page).first().getByRole("button", { name: receipts.reverse }).click();
    const dialog = page.getByTestId("po-reverse-receipt-dialog");
    await dialog.getByRole("textbox").fill("Doppelt gebucht");
    await dialog.getByRole("button", { name: receipts.reverse }).click();

    const message = Object.values(deErrors)
      .map((group) => (group as Record<string, string>).PURCHASE_RECEIPT_REVERSAL_CONSUMED)
      .find(Boolean)!;
    await expect(page.getByText(message)).toBeVisible();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("textbox")).toHaveValue("Doppelt gebucht");
    await expect(dialog.getByText(receipts.block.PURCHASE_RECEIPT_REVERSAL_CONSUMED, { exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: receipts.reverse })).toBeDisabled();
    await attach(testInfo, "goods-receipt-reversal-refused-de-1280", await page.screenshot({ animations: "disabled" }));
  });

  test("an order without receipts shows no receipts card and no receipt actions", async ({ page }, testInfo) => {
    await mockOrderPage(page, []);
    const receiptsAnswered = page.waitForResponse((response) => response.url().endsWith(`/api/purchase-orders/${PO_ID}/receipts`));
    await openOrder(page, 1280);
    await receiptsAnswered;

    await expect(await new RecordPagePOM(page).step("purchaseOrder.receive")).toHaveText(deFinance.actions.receiveGoods);
    await expect(receiptsCard(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: receipts.reverse })).toHaveCount(0);
    await attach(testInfo, "goods-receipt-none-de-1280", await page.screenshot());
  });

  test("a member who may not receive goods sees the receipt without actions", async ({ page }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem("e2e-active-role", "DEMO"));
    await mockOrderPage(page, [receipt()]);
    await openOrder(page, 1280);

    const row = rows(page).first();
    await expect(row).toContainText("LS-4711");
    await expect(row.getByRole("button")).toHaveCount(0);
    await attach(testInfo, "goods-receipt-read-only-de-1280", await cardShot(page));
  });
});
