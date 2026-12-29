import { readFile } from "node:fs/promises";
import { test, expect, type Page, type Route } from "./fixtures/test";
import deFinance from "../../../locales/de/finance.json" with { type: "json" };
import { AutoCorePage } from "./pom/AutoCorePage";
import { mockCursorList } from "./utils/cursor-list-mock";
import { expectNoPageScroll } from "./utils/phone-layout";
import { settledBoxes } from "./utils/settled-boxes";
import { ensureDefaultScopeContextHandshake } from "./utils/scope-context-handshake";
import {
  createMockInventoryItem,
  createMockListResponse,
  createMockPurchaseBill,
  createMockPurchaseOrder,
  createMockVendor,
} from "./utils/mock-factories";
import { RecordPagePOM } from "./pom/RecordPagePOM";

/** AUT-2586: purchase order detail terms, links, PDF, quantity message; phone layout of order, bill and vendor lists. */
const PO_ID = "po-aut-2586";
const VENDOR_ID = "vendor-aut-2586";
const detail = deFinance.purchaseOrders.detail;
const json = (body: unknown) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });

const LINE = {
  id: "line-2586",
  catalog_item_id: "cat-2586",
  quantity: 10,
  quantity_received: 10,
  unit_cost: 15,
  catalog_item: { sku: "BP-2586", name: "Bremsbelag" },
};

const HISTORY = [
  {
    id: "h2:0",
    type: "GOODS_RECEIVED",
    occurredAt: "2026-12-08T07:15:00.000Z",
    actor: { userId: "cora", name: "Cora Chefin", isSystem: false },
    itemId: LINE.id,
    itemLabel: "BP-2586 · Bremsbelag",
    from: null,
    to: "10",
  },
  {
    id: "h1:0",
    type: "ORDER_SENT",
    occurredAt: "2026-12-06T10:00:00.000Z",
    actor: { userId: "anna", name: "Anna Huber-Lange-Ersatzteile-Einkaufsmitarbeiterin", isSystem: false },
    itemId: null,
    itemLabel: null,
    from: null,
    to: null,
  },
];

const RECEIPT = {
  id: "receipt-2586",
  received_on: "2026-12-08",
  delivery_note_number: "LS-2586",
  note: null,
  received_by: { id: "u1", name: "Cora" },
  lines: [{ purchase_order_item_id: LINE.id, quantity: 10 }],
};

async function openOrder(page: Page, order: { status: "DRAFT" | "COMPLETED"; invoices?: unknown[] }) {
  await ensureDefaultScopeContextHandshake(page);
  const vendor = createMockVendor({ id: VENDOR_ID, name: "Nordteile" });
  const po = {
    ...createMockPurchaseOrder({
      id: PO_ID,
      order_number: "PO-2026-2586",
      status: order.status,
      vendor_id: VENDOR_ID,
      vendor,
      items: [order.status === "DRAFT" ? { ...LINE, quantity_received: 0 } : LINE] as never,
    }),
    invoices: order.invoices ?? [],
  };
  for (const path of ["/api/me/sites", "/api/saved-views"]) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])));
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}`), (route) => route.fulfill(json(po)));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/receipts`), (route) =>
    route.fulfill(json(order.status === "COMPLETED" ? [RECEIPT] : [])),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/history`), (route) =>
    route.fulfill(json({ data: HISTORY, nextCursor: null })),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/vendors"), (route) => route.fulfill(json(createMockListResponse([vendor]))));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), (route) => route.fulfill(json([])));
  await page.route(AutoCorePage.apiRouteMatcher("/api/inventory"), (route) =>
    route.fulfill(json(createMockListResponse([createMockInventoryItem({})]))),
  );
  await new AutoCorePage(page, "").navigate(`/purchase-orders/${PO_ID}`);
}

const COMPLETED_BILLS = [
  { id: "bill-2586-a", number: "ER-2026-0042" },
  { id: "bill-2586-b", number: "V-2586" },
];

for (const width of [375, 1280]) {
  test.describe(`AUT-2586 completed order at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test("WHEN an order is completed THEN the head says Abgeschlossen, received lines have no delete icon, vendor and bills are links", async ({ page }, testInfo) => {
      await openOrder(page, { status: "COMPLETED", invoices: COMPLETED_BILLS });

      await expect(page.getByText("Abgeschlossen", { exact: true }).first()).toBeVisible();
      await expect(page.getByTestId("po-read-only-note")).toHaveCount(0);
      await expect(page.getByRole("button", { name: new RegExp(detail.deleteItem) })).toHaveCount(0);
      await expect(page.getByTestId("po-vendor-link")).toHaveAttribute("href", `/vendors/${VENDOR_ID}`);
      const links = page.getByTestId("po-invoice-links").getByRole("link");
      await expect(links).toHaveCount(2);
      await expect(links.nth(0)).toHaveText("ER-2026-0042");
      await expect(links.nth(0)).toHaveAttribute("href", "/purchase-bills/bill-2586-a");
      await expect(links.nth(1)).toHaveAttribute("href", "/purchase-bills/bill-2586-b");
      await testInfo.attach(`purchase-order-completed-links-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
    });

    test("WHEN the order is rendered THEN history and goods receipts each appear once and a goods receipt is not repeated in the history", async ({ page }, testInfo) => {
      await openOrder(page, { status: "COMPLETED" });

      await expect(page.getByTestId("purchase-order-history-card")).toHaveCount(1);
      await expect(page.getByTestId("purchase-order-receipts")).toHaveCount(1);
      await expect(page.getByRole("heading", { name: detail.history.title, exact: true })).toHaveCount(1);
      await expect(page.getByRole("heading", { name: detail.receipts.title, exact: true })).toHaveCount(1);
      const entries = page.getByTestId("purchase-order-history-entry");
      await expect(entries).toHaveCount(1);
      await expect(entries.first()).toContainText(detail.history.event.ORDER_SENT);
      await expect(page.getByTestId("purchase-order-history-card").getByText(detail.history.event.GOODS_RECEIVED)).toHaveCount(0);
      await testInfo.attach(`purchase-order-history-receipts-once-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
    });
  });
}

test.describe("AUT-2586 completed order on a phone", () => {
  for (const width of [375, 390]) {
    test(`WHEN ${width}px wide THEN there is no horizontal scrollbar and the lines come before the history`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await openOrder(page, { status: "COMPLETED", invoices: COMPLETED_BILLS });

      await expect(page.getByTestId("po-line-card")).toBeVisible();
      await expect(page.getByTestId("purchase-order-history-entry").first()).toBeVisible();
      const scroll = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth);
      await expectNoPageScroll(page);
      const boxes = await settledBoxes(page, {
        lines: page.getByTestId("po-line-cards"),
        receipts: page.getByTestId("purchase-order-receipts"),
        history: page.getByTestId("purchase-order-history-card"),
      });
      expect(boxes.lines.y).toBeLessThan(boxes.receipts.y);
      expect(boxes.receipts.y).toBeLessThan(boxes.history.y);
      await testInfo.attach(`purchase-order-phone-lines-before-history-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
    });
  }
});

test.describe("AUT-2586 PDF ansehen", () => {
  test("WHEN \"PDF ansehen\" is clicked THEN the order PDF opens in a new tab", async ({ page, context }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const pdfRequests: string[] = [];
    await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/pdf`), (route: Route) => {
      pdfRequests.push(route.request().url());
      return route.fulfill({ status: 200, contentType: "application/pdf", body: "%PDF-1.4\n%%EOF" });
    });
    await openOrder(page, { status: "COMPLETED" });

    const viewPdf = await new RecordPagePOM(page).step("purchaseOrder.viewPdf");
    await expect(viewPdf).toHaveText(detail.viewPdf);
    // The only document needs no menu.
    await expect(viewPdf).toHaveRole("button");
    await testInfo.attach("purchase-order-view-pdf-button-de-1280", { body: await page.screenshot(), contentType: "image/png" });
    // Headless Chromium has no PDF viewer: the blob navigation of the new tab becomes a download. It can start before the
    // click returns, so the listener is attached the moment the tab opens.
    const downloadEvent = context.waitForEvent("page").then((popup) => popup.waitForEvent("download"));
    await viewPdf.click();
    const download = await downloadEvent;
    await expect.poll(() => pdfRequests.length).toBe(1);
    expect(pdfRequests[0]).toContain("language=de");
    expect(download.url()).toMatch(/^blob:/);
    const file = await download.path();
    expect((await readFile(file)).toString()).toMatch(/^%PDF/);
  });

  test("WHEN the PDF cannot be created THEN a message is shown", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/pdf`), (route) =>
      route.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify({ message: "boom" }) }),
    );
    await openOrder(page, { status: "COMPLETED" });
    await new RecordPagePOM(page).run("purchaseOrder.viewPdf");
    await expect(page.locator("[data-sonner-toast]")).toBeVisible();
    // The tab opened for the PDF is closed again.
    expect(page.context().pages()).toHaveLength(1);
    await testInfo.attach("purchase-order-view-pdf-error-de-1280", { body: await page.screenshot(), contentType: "image/png" });
  });
});

test.describe("AUT-2586 quantity field", () => {
  for (const invalid of ["0", "-1"]) {
    test(`WHEN the quantity ${invalid} is typed THEN the field has a name and shows a message`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 900 });
      await openOrder(page, { status: "DRAFT" });

      await page.getByRole("button", { name: "10", exact: true }).click();
      const input = page.getByRole("textbox", { name: "Menge BP-2586" });
      await input.fill(invalid);
      await expect(page.getByRole("alert").filter({ hasText: detail.quantityInvalid })).toBeVisible();
      await expect(input).toHaveAttribute("aria-invalid", "true");
      await testInfo.attach(`purchase-order-quantity-invalid-${invalid === "0" ? "zero" : "negative"}-de-375`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });
  }
});

test.describe("AUT-2586 lists on a phone", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("WHEN the bill list is 375px wide THEN dates carry their label", async ({ page }, testInfo) => {
    const vendor = createMockVendor({ id: "v-2586", name: "Nordteile" });
    await mockCursorList(page, {
      path: "/api/purchase-invoices",
      rows: [{ ...createMockPurchaseBill({ id: "pi-2586", vendor_invoice_number: "V-2586", status: "POSTED", vendor }), total_amount: "100.00", open_amount: "100.00", paid_amount: "0.00" }],
    });
    for (const path of ["/api/me/sites", "/api/saved-views"]) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])));
    }
    await page.route(AutoCorePage.apiRouteMatcher("/api/purchase-invoices/summary"), (route) =>
      route.fulfill(json({ open: { count: 1, amount: "100.00" }, overdue: { count: 0, amount: "0.00" }, due_soon: { count: 0, amount: "0.00" } })),
    );
    await new AutoCorePage(page, "Eingangsrechnungen").navigate("/purchase-bills");

    const row = page.getByRole("listitem").filter({ hasText: "V-2586" }).first();
    await expect(row.getByText(deFinance.columns.issueDate, { exact: true })).toBeVisible();
    await expect(row.getByText(deFinance.columns.dueDate, { exact: true })).toBeVisible();
    await expectNoPageScroll(page);
    await testInfo.attach("purchase-bills-list-date-labels-de-375", { body: await page.screenshot(), contentType: "image/png" });
  });

  test("WHEN the vendor list is 375px wide THEN each card shows Offen and Überfällig", async ({ page }, testInfo) => {
    const vendor = createMockVendor({ id: "v-2586", name: "Nordteile" });
    await mockCursorList(page, { path: "/api/vendors", rows: [vendor] });
    for (const path of ["/api/me/sites", "/api/saved-views", "/api/brands"]) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])));
    }
    await page.route(AutoCorePage.apiRouteMatcher("/api/vendors/payables"), (route) =>
      route.fulfill(json([{ vendor_id: "v-2586", open_amount: "763.20", overdue_amount: "200.00", open_count: 2, overdue_count: 1 }])),
    );
    await new AutoCorePage(page, "").navigate("/vendors");

    const card = page.getByRole("listitem").filter({ hasText: "Nordteile" }).first();
    await expect(card.getByText(deFinance.columns.openAmount, { exact: true })).toBeVisible();
    await expect(card.getByText(deFinance.columns.overdueAmount, { exact: true })).toBeVisible();
    await expect(card).toContainText("763,20");
    await expect(card).toContainText("200,00");
    await expectNoPageScroll(page);
    await testInfo.attach("vendors-list-open-overdue-de-375", { body: await page.screenshot(), contentType: "image/png" });
  });
});
