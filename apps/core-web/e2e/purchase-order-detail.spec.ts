import { test, expect } from "./fixtures/test";
import { DE_STATUS } from "./helpers/de-enums";
import { trackFlowErrors } from "./helpers/flow-errors";
import { DE_FINANCE } from "./helpers/de-finance";
import deCommon from "../../../locales/de/common.json" with { type: "json" };
import deWorkshop from "../../../locales/de/workshop.json" with { type: "json" };
import { AutoCorePage } from "./pom/AutoCorePage";
import { mockScopeContextHandshake } from "./utils/scope-context-handshake";
import { mockCursorList } from "./utils/cursor-list-mock";
import { expectNoPageScroll, expectWorkStartsHigh, PHONE_WIDTHS } from "./utils/phone-layout";
import {
  createMockPurchaseOrder,
  createMockVendor,
  createMockInventoryItem,
  createMockStorageLocation,
  createMockListResponse,
} from "./utils/mock-factories";
import { mockDeliveryTargets } from "./utils/mock-delivery-targets";
import { heightOf } from "./utils/height-of";
import { RecordPagePOM } from "./pom/RecordPagePOM";
import { expectBarButtonHeight } from './utils/bar-button';

test.beforeEach(async ({ page }) => mockDeliveryTargets(page));

test('AUT-1037: mobile purchase-order cards show the number, vendor and status', async ({ page }, testInfo) => {
  const vendor = createMockVendor({ name: 'Nordteile' });
  const order = createMockPurchaseOrder({ order_number: 'PO-2026-7049', status: 'PARTIAL', vendor });
  await mockCursorList(page, { path: '/api/purchase-orders', rows: [order] });

  for (const width of PHONE_WIDTHS) {
    await page.setViewportSize({ width, height: 812 });
    await page.goto('/purchase-orders');
    const card = page.locator('li[data-table-row="true"]').filter({ hasText: order.order_number });
    const number = card.getByText(order.order_number, { exact: true });
    await expect(number).toBeInViewport({ ratio: 1 });
    await expect(card.getByText(vendor.name, { exact: true })).toBeInViewport({ ratio: 1 });
    await expect(card.getByText(DE_STATUS.PARTIAL, { exact: true })).toBeInViewport({ ratio: 1 });
    await expectNoPageScroll(page);
    await testInfo.attach(`purchase-order-status-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
  }
});

/**
 * Blueprint: Purchase Order Detail
 *
 * E2E tests for the Purchase Order detail view.
 * Ensures the page aligns with the UI/UX architecture:
 * - Proper header structure.
 * - Accurate line item mocking with quantity_available.
 * - Proper status transition modeling.
 */
test.describe("Blueprint: Purchase Order Detail", () => {
  const PO_ID = "po-blueprint-123";
  const VENDOR_ID = "vendor-mock-123";

  test("Purchase Order Detail - status workflow: Mark as Sent", async ({
    page,
  }) => {
    const corePage = new AutoCorePage(page, DE_FINANCE.purchaseOrders.list.create);
    const mockVendor = createMockVendor({
      id: VENDOR_ID,
      name: "Nordstern Ersatzteile GmbH",
    });
    let currentPO = createMockPurchaseOrder({
      id: PO_ID,
      order_number: "PO-2026-0001",
      status: "DRAFT",
      vendor_id: VENDOR_ID,
      vendor: mockVendor,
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

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}`),
      async (route) => {
        if (route.request().method() === "PATCH") {
          const body = JSON.parse(route.request().postData() || "{}");
          currentPO = { ...currentPO, ...body };
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(currentPO),
          });
        } else {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(currentPO),
          });
        }
      },
    );
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/mark-as-sent`),
      async (route) => {
        currentPO = {
          ...currentPO,
          status: "SENT",
        };
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(currentPO),
        });
      },
    );
    await page.route(
      AutoCorePage.apiRouteMatcher("/api/vendors"),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(createMockListResponse([mockVendor])),
        });
      },
    );
    await page.route(
      AutoCorePage.apiRouteMatcher("/api/inventory"),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(createMockListResponse([])),
        });
      },
    );
    await page.route(
      AutoCorePage.apiRouteMatcher(
        `/api/vendors/${VENDOR_ID}/unbilled-receipts`,
      ),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify([]),
        });
      },
    );

    await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/receipts`), (route) => route.fulfill({ json: [] }));

    await corePage.navigate(`/purchase-orders/${PO_ID}`);

    await new RecordPagePOM(page).run("purchaseOrder.markAsSent");
    await expect(page.getByText(DE_STATUS.SENT, { exact: true })).toBeVisible();
  });

  test("AUT-1559: WHEN a draft order has no items THEN send and receive are disabled with a hint, in DE and at 375px", async ({ page }, testInfo) => {
    const mockVendor = createMockVendor({ id: VENDOR_ID, name: "Nordstern Ersatzteile GmbH" });
    const mockPO = createMockPurchaseOrder({
      id: PO_ID,
      order_number: "PO-2026-0005",
      status: "DRAFT",
      vendor_id: VENDOR_ID,
      vendor: mockVendor,
      items: [],
    });
    const json = (body: unknown) => async (route: import("./fixtures/test").Route) => {
      if (route.request().method() !== "GET") return route.fallback();
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    };
    await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/receipts`), json([]));
    await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}`), json(mockPO));
    await page.route(AutoCorePage.apiRouteMatcher("/api/vendors"), json(createMockListResponse([mockVendor])));
    await page.route(AutoCorePage.apiRouteMatcher("/api/inventory"), json(createMockListResponse([])));
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), json([]));

    await mockScopeContextHandshake(page);
    await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), json([]));
    await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), json({ data: [] }));
    const problems: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") problems.push(`console: ${message.text()}`);
    });
    page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
    page.on("requestfailed", (request) => {
      if (request.url().includes("/api/")) problems.push(`requestfailed: ${request.url()}`);
    });
    page.on("response", (response) => {
      if (response.url().includes("/api/") && response.status() >= 400) {
        problems.push(`${response.status()}: ${response.url()}`);
      }
    });

    await test.step("empty draft disables send and receive with a hint", async () => {
      await page.setViewportSize({ width: 375, height: 844 });
      await page.goto(`/purchase-orders/${PO_ID}`);
      await expect(page.getByRole("heading", { name: "PO-2026-0005", exact: true })).toBeVisible();

      const recordPage = new RecordPagePOM(page);
      await expect(recordPage.mainAction).toHaveText(DE_FINANCE.actions.send);
      for (const id of ["purchaseOrder.send", "purchaseOrder.markAsSent", "purchaseOrder.receive"]) {
        await recordPage.expectBlocked(id, DE_FINANCE.purchaseOrders.detail.noItemsReason);
      }
      await expect(page.getByTestId("po-no-items-hint")).toBeVisible();
      expect(problems, "no console, page or API errors while the empty order loads").toEqual([]);
      await expectNoPageScroll(page);
      await testInfo.attach("purchase-order-no-items-actions-disabled-de-375", {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });

    // AUT-659 scenario 5: the purchase order header (PageHeader migration) keeps the phone layout.
    await test.step("header actions fit 375px with 44px targets", async () => {
      const recordPage = new RecordPagePOM(page);
      for (const id of ["purchaseOrder.send", "purchaseOrder.markAsSent", "purchaseOrder.receive"]) {
        // The button on the page first, then the step itself, which can be an entry in its menu.
        for (const find of [() => recordPage.opener(id), () => recordPage.step(id)]) {
          const target = await find();
          await expect.poll(heightOf(target), id).toBeGreaterThanOrEqual(44);
          await expect(target, id).toBeInViewport({ ratio: 1 });
        }
      }
      await expectNoPageScroll(page);
    });
  });

  // AUT-964 scenario 4: PO receive updates confirmed quantities and shows a success toast.
  test("WHEN a remaining quantity is received on a SENT/PARTIAL purchase order THEN the confirmed quantities appear and a success toast is shown", async ({
    page,
  }, testInfo) => {
    const flowErrors = trackFlowErrors(page);
    const corePage = new AutoCorePage(page, DE_FINANCE.purchaseOrders.list.create);
    const mockVendor = createMockVendor({
      id: VENDOR_ID,
      name: "Nordstern Ersatzteile GmbH",
    });
    let received = false;
    let currentPO = createMockPurchaseOrder({
      id: PO_ID,
      order_number: "PO-2026-0003",
      status: "PARTIAL",
      vendor_id: VENDOR_ID,
      vendor: mockVendor,
      items: [
        {
          id: "item-1",
          catalog_item_id: "cat-1",
          quantity: 10,
          quantity_received: 4,
          unit_cost: 15.0,
          catalog_item: {
            sku: "TEST-SKU-1",
            name: "Test Part",
          },
        },
      ],
    });

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(currentPO),
        });
      },
    );
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/receipts`),
      (route) => route.fulfill({ status: 200, contentType: "application/json", body: "[]" }),
    );
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/receive`),
      async (route) => {
        received = true;
        currentPO = {
          ...currentPO,
          status: "COMPLETED",
          items: [{ ...currentPO.items[0], quantity_received: 10 }],
        };
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(currentPO),
        });
      },
    );
    await page.route(
      AutoCorePage.apiRouteMatcher("/api/vendors"),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(createMockListResponse([mockVendor])),
        });
      },
    );
    await page.route(
      AutoCorePage.apiRouteMatcher("/api/inventory"),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(createMockListResponse([])),
        });
      },
    );
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(received ? [{ purchaseOrderNumber: "PO-2026-0003", quantityPending: 6 }] : []),
        });
      },
    );

    await page.route(AutoCorePage.apiRouteMatcher("/api/inventory/locations"), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([
          createMockStorageLocation({ id: "wh-main", code: "WH-01", name: "Hauptlager", type: "warehouse" }),
        ]),
      });
    });

    await corePage.navigate(`/purchase-orders/${PO_ID}`);
    await expect(page.getByRole("heading", { name: "PO-2026-0003", exact: true })).toBeVisible();

    await new RecordPagePOM(page).run("purchaseOrder.receive");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("textbox", { name: /^Empfangsmenge/ }).fill("6");
    await dialog.getByRole("button", { name: DE_FINANCE.actions.confirmReceipt }).click();

    await expect(page.getByText(DE_FINANCE.purchaseOrders.detail.toast.received, { exact: true })).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(DE_STATUS.COMPLETED, { exact: true })).toBeVisible();
    const row = page.locator("tbody tr").first();
    await expect(row.locator("td").nth(3)).toHaveText("10");
    await expect(row.locator("td").nth(4)).toHaveText("0");
    // AUT-1564: the header count refreshes without reloading; the toast offers the bill.
    const createBill = await new RecordPagePOM(page).step("purchaseOrder.createBill");
    await expect(createBill).toBeEnabled();
    await expect(createBill).toHaveText(/Eingangsrechnung anlegen \(1 Position\)/);
    await expect(page.getByRole("button", { name: DE_FINANCE.purchaseOrders.detail.toast.createBill })).toBeVisible();
    expect(flowErrors.consoleErrors).toEqual([]);
    expect(flowErrors.failedResponses).toEqual([]);
    await testInfo.attach("po-receive-bill-enabled-de-1280", { body: await page.screenshot(), contentType: "image/png" });
  });

  // AUT-1563: every goods receipt is its own document (delivery note, date, note, user).
  for (const viewport of [
    { name: "1280", width: 1280, height: 900 },
    { name: "375", width: 375, height: 812 },
  ]) {
    test(`AUT-1563: WHEN two partial deliveries are booked THEN the receipts list shows both with delivery note, date, quantities and note (de-${viewport.name})`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const mockVendor = createMockVendor({ id: VENDOR_ID, name: "Nordstern Ersatzteile GmbH" });
      const item = {
        id: "item-1",
        catalog_item_id: "cat-1",
        quantity: 10,
        quantity_received: 0,
        unit_cost: 15.0,
        catalog_item: { sku: "TEST-SKU-1", name: "Test Part" },
      };
      let order = createMockPurchaseOrder({
        id: PO_ID,
        order_number: "PO-2026-0002",
        status: "SENT",
        vendor_id: VENDOR_ID,
        vendor: mockVendor,
        items: [item],
      });
      const receipts: unknown[] = [];
      const receiveBodies: Array<Record<string, unknown>> = [];
      const flowErrors: string[] = [];
      page.on("console", (message) => {
        if (message.type() === "error") flowErrors.push(`console: ${message.text()}`);
      });
      page.on("pageerror", (error) => flowErrors.push(`pageerror: ${error.message}`));
      page.on("response", (response) => {
        if (response.status() >= 400) flowErrors.push(`${response.status()} ${response.url()}`);
      });
      const json = (body: () => unknown) => (route: import("./fixtures/test").Route) =>
        route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body()) });
      await mockScopeContextHandshake(page);
      await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), json(() => []));
      await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), json(() => []));
      await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}`), json(() => order));
      await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/receipts`), json(() => receipts));
      await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/receive`), async (route) => {
        const body = route.request().postDataJSON() as {
          items: Array<{ itemId: string; quantity: number }>;
          deliveryNoteNumber?: string;
          receivedOn?: string;
          note?: string;
        };
        receiveBodies.push(body);
        const quantity = body.items[0].quantity;
        const received = order.items[0].quantity_received + quantity;
        order = {
          ...order,
          status: received >= 10 ? "COMPLETED" : "PARTIAL",
          items: [{ ...order.items[0], quantity_received: received }],
        };
        receipts.push({
          id: `receipt-${receipts.length + 1}`,
          delivery_note_number: body.deliveryNoteNumber ?? null,
          received_on: body.receivedOn,
          note: body.note ?? null,
          received_by: { id: "user-1", name: "Anna Teile" },
          createdAt: new Date().toISOString(),
          lines: [{ purchase_order_item_id: "item-1", quantity }],
        });
        await json(() => order)(route);
      });
      await page.route(AutoCorePage.apiRouteMatcher("/api/vendors"), json(() => createMockListResponse([mockVendor])));
      await page.route(AutoCorePage.apiRouteMatcher("/api/inventory"), json(() => createMockListResponse([])));
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), json(() => []));
      await page.route(
        AutoCorePage.apiRouteMatcher("/api/inventory/locations"),
        json(() => [createMockStorageLocation({ id: "wh-parts", code: "WH-VIE-01", name: "Teilelager", type: "warehouse" })]),
      );

      await page.goto(`/purchase-orders/${PO_ID}`);
      const receiptsTitle = DE_FINANCE.purchaseOrders.detail.receipts.title;
      await expect(await new RecordPagePOM(page).step("purchaseOrder.receive")).toBeEnabled();
      // Nothing received yet: the side panel has no card for it.
      await expect(page.getByTestId("purchase-order-receipts-card")).toHaveCount(0);

      const bookReceipt = async (fields: { deliveryNote: string; date: string; note: string; quantity: string }) => {
        await new RecordPagePOM(page).run("purchaseOrder.receive");
        const dialog = page.getByRole("dialog");
        await dialog.getByRole("textbox", { name: /^Empfangsmenge/ }).fill(fields.quantity);
        await dialog.getByLabel(DE_FINANCE.purchaseOrders.detail.receiveDialog.deliveryNoteNumber).fill(fields.deliveryNote);
        await dialog.getByLabel(DE_FINANCE.purchaseOrders.detail.receiveDialog.receivedOn).fill(fields.date);
        await dialog.getByLabel(DE_FINANCE.purchaseOrders.detail.receiveDialog.note).fill(fields.note);
        await testInfo.attach(`receipt-dialog-fields-${fields.deliveryNote}-de-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: "image/png",
        });
        const confirm = dialog.getByRole("button", { name: DE_FINANCE.actions.confirmReceipt });
        await expect.poll(heightOf(confirm)).toBeGreaterThanOrEqual(viewport.width === 375 ? 44 : 36);
        await confirm.click();
        await expect(dialog).toBeHidden();
      };

      await bookReceipt({ deliveryNote: "LS-4711", date: "2026-12-01", note: "Karton beschädigt", quantity: "6" });
      await bookReceipt({ deliveryNote: "LS-4712", date: "2026-12-03", note: "Rest", quantity: "4" });

      expect(receiveBodies[0]).toMatchObject({ deliveryNoteNumber: "LS-4711", receivedOn: "2026-12-01", note: "Karton beschädigt" });
      expect(receiveBodies[1]).toMatchObject({ deliveryNoteNumber: "LS-4712", receivedOn: "2026-12-03" });
      const list = page.getByTestId("purchase-order-receipts");
      const rows = list.getByRole("listitem");
      await expect(rows).toHaveCount(2);
      await expect(rows.nth(0)).toContainText("LS-4711");
      await expect(rows.nth(0)).toContainText("6 × TEST-SKU-1");
      await expect(rows.nth(0)).toContainText("Karton beschädigt");
      await expect(rows.nth(0)).toContainText("Anna Teile");
      await expect(rows.nth(1)).toContainText("LS-4712");
      await expect(rows.nth(1)).toContainText("4 × TEST-SKU-1");
      // The success toast carries an action and stays; its stack is not part of the list layout checked here.
      await page.evaluate(() => document.querySelectorAll("[data-sonner-toaster]").forEach((node) => node.remove()));
      await expectNoPageScroll(page);
      await list.scrollIntoViewIfNeeded();
      await expect(page.getByText(receiptsTitle, { exact: true })).toBeVisible();
      await testInfo.attach(`receipts-list-two-deliveries-de-${viewport.name}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
      expect(flowErrors).toEqual([]);
    });
  }

  test("AUT-1563: WHEN the receipts cannot be loaded THEN the card shows an error message and the order stays usable", async ({ page }, testInfo) => {
    const mockVendor = createMockVendor({ id: VENDOR_ID, name: "Nordstern Ersatzteile GmbH" });
    const order = createMockPurchaseOrder({ id: PO_ID, order_number: "PO-2026-0006", status: "SENT", vendor_id: VENDOR_ID, vendor: mockVendor, items: [] });
    const json = (body: unknown) => (route: import("./fixtures/test").Route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    await mockScopeContextHandshake(page);
    await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), json([]));
    await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), json([]));
    await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}`), json(order));
    await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/receipts`), (route) =>
      route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ message: "boom" }) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher("/api/vendors"), json(createMockListResponse([mockVendor])));
    await page.route(AutoCorePage.apiRouteMatcher("/api/inventory"), json(createMockListResponse([])));
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), json([]));

    await page.goto(`/purchase-orders/${PO_ID}`);
    await expect(page.getByRole("alert").filter({ hasText: DE_FINANCE.purchaseOrders.detail.receipts.loadError })).toBeVisible();
    await new RecordPagePOM(page).expectOffered("purchaseOrder.receive");
    await testInfo.attach("receipts-list-error-de-1280", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  });

  // AUT-1284: a site with several warehouses never guesses the receipt target.
  for (const viewport of [
    { name: "1280", width: 1280, height: 900 },
    { name: "375", width: 375, height: 812 },
  ]) {
    test(`AUT-1284: WHEN the site has two warehouses THEN the receipt names the chosen warehouse (de-${viewport.name})`, async ({
      page,
    }, testInfo) => {
      await testReceiveWarehouse(page, testInfo, viewport, "preselected");
    });
    test(`AUT-2329: WHEN two general warehouses exist THEN the locked confirm button names the reason (de-${viewport.name})`, async ({
      page,
    }, testInfo) => {
      await testReceiveWarehouse(page, testInfo, viewport, "blocked");
    });
  }
  async function testReceiveWarehouse(
    page: import("./fixtures/test").Page,
    testInfo: import("./fixtures/test").TestInfo,
    viewport: { name: string; width: number; height: number },
    mode: "preselected" | "blocked",
  ) {
    {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const mockVendor = createMockVendor({ id: VENDOR_ID, name: "Nordstern Ersatzteile GmbH" });
      const order = createMockPurchaseOrder({
        id: PO_ID,
        order_number: "PO-2026-0004",
        status: "SENT",
        vendor_id: VENDOR_ID,
        vendor: mockVendor,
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
      let receiveBody: { warehouseRootId?: string } | null = null;
      // Console errors, page errors and HTTP >= 400 from open until the success toast.
      const flowErrors: string[] = [];
      page.on("console", (message) => {
        if (message.type() === "error") flowErrors.push(`console: ${message.text()}`);
      });
      page.on("pageerror", (error) => flowErrors.push(`pageerror: ${error.message}`));
      page.on("response", (response) => {
        if (response.status() >= 400) flowErrors.push(`${response.status()} ${response.url()}`);
      });
      const json = (body: unknown) => (route: import("./fixtures/test").Route) =>
        route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
      await mockScopeContextHandshake(page);
      await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), json([]));
      await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), json([]));
      await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}`), json(order));
      await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/receipts`), json([]));
      await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/receive`), async (route) => {
        receiveBody = route.request().postDataJSON();
        await json({ ...order, status: "COMPLETED" })(route);
      });
      await page.route(AutoCorePage.apiRouteMatcher("/api/vendors"), json(createMockListResponse([mockVendor])));
      await page.route(AutoCorePage.apiRouteMatcher("/api/inventory"), json(createMockListResponse([])));
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), json([]));
      await page.route(
        AutoCorePage.apiRouteMatcher("/api/inventory/locations"),
        json([
          createMockStorageLocation({ id: "wh-tire", code: "WH-TIRE-01", name: "Reifenhotel", type: "warehouse" }),
          createMockStorageLocation({ id: "wh-parts", code: "WH-VIE-01", name: "Teilelager", type: "warehouse" }),
          ...(mode === "blocked"
            ? [createMockStorageLocation({ id: "wh-central", code: "WH-VIE-02", name: "Zentrallager", type: "warehouse" })]
            : []),
        ]),
      );

      await page.goto(`/purchase-orders/${PO_ID}`);
      await new RecordPagePOM(page).run("purchaseOrder.receive");
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("textbox", { name: /^Empfangsmenge/ }).fill("10");
      const confirm = dialog.getByRole("button", { name: DE_FINANCE.actions.confirmReceipt });
      if (mode === "blocked") {
        await expect(confirm).toBeDisabled();
        await expect(dialog.getByText(DE_FINANCE.purchaseOrders.detail.receiveDialog.warehouseRequired)).toBeVisible();
        await testInfo.attach(`receipt-warehouse-blocked-reason-de-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: "image/png",
        });
        expect(flowErrors).toEqual([]);
        return;
      }
      await expect(dialog.getByRole("combobox")).toContainText("WH-VIE-01");
      await expect(confirm).toBeEnabled();
      await testInfo.attach(`receipt-warehouse-preselected-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });

      await dialog.getByRole("combobox").click();
      await expect(page.getByRole("option", { name: /WH-TIRE-01.*Spezial-Lager/ })).toBeVisible();
      await testInfo.attach(`receipt-warehouse-tire-special-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      await page.getByRole("option", { name: /WH-VIE-01/ }).click();
      await expect.poll(heightOf(confirm)).toBeGreaterThanOrEqual(viewport.width === 375 ? 44 : 36);
      await testInfo.attach(`receipt-warehouse-chosen-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      await confirm.click();
      await expect(page.getByText(DE_FINANCE.purchaseOrders.detail.toast.received, { exact: true })).toBeVisible();
      expect(receiveBody).toMatchObject({ warehouseRootId: "wh-parts" });
      expect(flowErrors).toEqual([]);
    }
  }

  // AUT-707: Cmd+K parity, ?action= dialog handoff, and registry confirm dialog at 1280px and 375px.
  test("AUT-707: purchase order Cmd+K actions, ?action= receive handoff, and delete confirm at 1280 and 375px", async ({
    page,
  }, testInfo) => {
    const mockVendor = createMockVendor({
      id: VENDOR_ID,
      name: "Nordstern Ersatzteile GmbH",
    });
    const mockPO = createMockPurchaseOrder({
      id: PO_ID,
      order_number: "PO-2026-0707",
      status: "DRAFT",
      vendor_id: VENDOR_ID,
      vendor: mockVendor,
      items: [
        {
          id: "item-1",
          catalog_item_id: "cat-1",
          quantity: 4,
          quantity_received: 0,
          unit_cost: 15.0,
          catalog_item: { sku: "TEST-SKU-1", name: "Test Part" },
        },
      ],
    });

    await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) =>
      route.fulfill({ json: [] }),
    );
    await page.route(AutoCorePage.apiRouteMatcher("/api/search/stream"), (route) =>
      route.fulfill({ status: 200, contentType: "application/x-ndjson", body: "" }),
    );
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}`),
      async (route) => route.fulfill({ json: mockPO }),
    );
    await page.route(
      AutoCorePage.apiRouteMatcher("/api/vendors"),
      async (route) => route.fulfill({ json: createMockListResponse([mockVendor]) }),
    );
    await page.route(
      AutoCorePage.apiRouteMatcher("/api/inventory"),
      async (route) => route.fulfill({ json: createMockListResponse([]) }),
    );
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`),
      async (route) => route.fulfill({ json: [] }),
    );

    await mockScopeContextHandshake(page);
    await mockDeliveryTargets(page);
    for (const path of ["/api/inventory/locations", "/api/workshop/resources", `/api/purchase-orders/${PO_ID}/receipts`]) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }));
    }

    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(`/purchase-orders/${PO_ID}`);
    await expect(page.getByRole("heading", { name: "PO-2026-0707", exact: true })).toBeVisible();

    await page.keyboard.press("ControlOrMeta+k");
    const palette = page.getByRole("dialog");
    await expect(palette).toBeVisible();
    await expect(palette.getByText(DE_FINANCE.actions.markAsSent)).toBeVisible();
    await expect(palette.getByText(DE_FINANCE.actions.receiveGoods)).toBeVisible();
    await expect(palette.getByText(DE_FINANCE.purchaseOrders.detail.quickAddLabel)).toBeVisible();
    await expect(
      palette.getByText(DE_FINANCE.purchaseOrders.detail.createBill_other.replace("{{count}}", "0")),
    ).toBeVisible();
    await testInfo.attach("po-detail-palette-de-1280", {
      body: await page.screenshot(),
      contentType: "image/png",
    });

    await palette.getByText(DE_FINANCE.actions.receiveGoods).click();
    const receiveDialog = page.getByRole("dialog");
    await expect(
      receiveDialog.getByRole("heading", {
        name: DE_FINANCE.purchaseOrders.detail.receiveDialog.title.replace("{{orderNumber}}", "PO-2026-0707"),
      }),
    ).toBeVisible();
    await testInfo.attach("po-detail-receive-dialog-de-1280", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    await receiveDialog.getByRole("button", { name: DE_FINANCE.actions.cancel }).click();
    await expect(receiveDialog).toBeHidden();

    await page.setViewportSize({ width: 375, height: 812 });
    await page.getByRole("button", { name: `${DE_FINANCE.purchaseOrders.detail.deleteItem} TEST-SKU-1 Test Part` }).click();
    const confirmDialog = page.getByRole("alertdialog");
    await expect(confirmDialog.getByText(DE_FINANCE.purchaseOrders.detail.deleteItemConfirm)).toBeVisible();
    await testInfo.attach("po-detail-delete-confirm-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });

  test("AUT-4766: WHEN the order does not load THEN expectNotOffered fails instead of passing on an empty page", async ({ page }, testInfo) => {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}`), (route) =>
      route.fulfill({ status: 500, json: {} }),
    );
    await mockScopeContextHandshake(page);
    await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) => route.fulfill({ json: [] }));
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`/purchase-orders/${PO_ID}`);
    await expect(page.getByRole("button", { name: deCommon.recordPage.retry })).toBeVisible({ timeout: 15_000 });

    await expect(new RecordPagePOM(page).expectNotOffered("purchaseOrder.receive")).rejects.toThrow("the record page is loaded");
    await testInfo.attach("po-detail-load-error-de-375", { body: await page.screenshot(), contentType: "image/png" });
  });

  // AUT-707: TECH cannot run purchasing actions, and the mechanic shell still opens Cmd+K on these URLs.
  test("AUT-707: TECH Cmd+K on a purchase order and a vendor hides the record actions", async ({
    page,
  }, testInfo) => {
    const mockVendor = createMockVendor({
      id: VENDOR_ID,
      name: "Nordstern Ersatzteile GmbH",
    });
    const mockPO = createMockPurchaseOrder({
      id: PO_ID,
      order_number: "PO-2026-0707",
      status: "DRAFT",
      vendor_id: VENDOR_ID,
      vendor: mockVendor,
      items: [
        {
          id: "item-1",
          catalog_item_id: "cat-1",
          quantity: 4,
          quantity_received: 0,
          unit_cost: 15.0,
          catalog_item: { sku: "TEST-SKU-1", name: "Test Part" },
        },
      ],
    });

    await page.addInitScript(() => {
      window.localStorage.setItem("e2e-active-role", "TECH");
    });
    await mockScopeContextHandshake(page);
    await page.route(AutoCorePage.apiRouteMatcher("/api/mechanic/queue"), (route) => route.fulfill({ json: { data: [] } }));
    await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) =>
      route.fulfill({ json: [] }),
    );
    await page.route(AutoCorePage.apiRouteMatcher("/api/search/stream"), (route) =>
      route.fulfill({ status: 200, contentType: "application/x-ndjson", body: "" }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}`), (route) =>
      route.fulfill({ json: mockPO }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), (route) =>
      route.fulfill({ json: [] }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), (route) =>
      route.fulfill({ json: mockVendor }),
    );

    await page.setViewportSize({ width: 1280, height: 720 });

    const purchaseOrderLoaded = page.waitForResponse((response) => {
      const pathname = new URL(response.url()).pathname
      return pathname.endsWith(`/api/purchase-orders/${PO_ID}`) && response.ok()
    });
    await page.goto(`/purchase-orders/${PO_ID}`);
    await expect(page.getByText(deWorkshop.mechanic.accessDenied.title)).toBeVisible();
    await expect(page.getByText(deCommon.shell.mechanicBadge, { exact: true })).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    const purchaseOrderPalette = page.getByRole("dialog");
    await expect(purchaseOrderPalette).toBeVisible();
    await purchaseOrderLoaded;
    await expect(purchaseOrderPalette.getByText(DE_FINANCE.actions.markAsSent)).toHaveCount(0);
    await expect(purchaseOrderPalette.getByText(DE_FINANCE.actions.receiveGoods)).toHaveCount(0);
    await expect(purchaseOrderPalette.getByText(DE_FINANCE.purchaseOrders.detail.quickAddLabel)).toHaveCount(0);
    await expect(purchaseOrderPalette.getByText(DE_FINANCE.vendors.detail.importPriceList)).toHaveCount(0);
    await testInfo.attach("po-detail-palette-tech-1280", {
      body: await page.screenshot(),
      contentType: "image/png",
    });

    await page.keyboard.press("Escape");
    const vendorLoaded = page.waitForResponse((response) => {
      const pathname = new URL(response.url()).pathname
      return pathname.endsWith(`/api/vendors/${VENDOR_ID}`) && response.ok()
    });
    await page.goto(`/vendors/${VENDOR_ID}`);
    await expect(page.getByText(deWorkshop.mechanic.accessDenied.title)).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    const vendorPalette = page.getByRole("dialog");
    await expect(vendorPalette).toBeVisible();
    await vendorLoaded;
    await expect(vendorPalette.getByText(DE_FINANCE.vendors.detail.importPriceList, { exact: true })).toHaveCount(0);
    await expect(vendorPalette.getByText(DE_FINANCE.vendors.detail.purchaseOrder, { exact: true })).toHaveCount(0);
    await expect(vendorPalette.getByText(DE_FINANCE.vendors.detail.purchaseBill, { exact: true })).toHaveCount(0);
    await expect(vendorPalette.getByText(DE_FINANCE.actions.markAsSent, { exact: true })).toHaveCount(0);
    await testInfo.attach("vendor-detail-palette-tech-1280", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });
});

/** App errors of a flow: page errors, console errors, failed or >= 400 purchase-order/inventory calls. */
function collectAppErrors(page: import("./fixtures/test").Page): string[] {
  const errors: string[] = [];
  const watched = (url: string) => url.includes("/api/purchase-orders") || url.includes("/api/inventory");
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    // The unmocked background endpoints answer 502 from the dev proxy; only app errors count.
    if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) errors.push(`console: ${m.text()}`);
  });
  page.on("response", (r) => {
    if (r.status() >= 400 && watched(r.url())) errors.push(`http ${r.status()}: ${r.url()}`);
  });
  page.on("requestfailed", (r) => {
    if (watched(r.url())) errors.push(`requestfailed: ${r.url()}`);
  });
  return errors;
}

async function setupQuickAdd(
  page: import("./fixtures/test").Page,
  part: Record<string, unknown>,
  otherBrandPart?: Record<string, unknown>,
  supportedBrands: { id: number; name: string }[] = [{ id: 1, name: "Bosch" }],
) {
  const poId = "po-aut-1552";
  const vendor = createMockVendor({
    id: "vendor-1552",
    name: "Nordteile",
    supportedBrands,
  });
  const order = createMockPurchaseOrder({ id: poId, status: "DRAFT", vendor_id: vendor.id, vendor, items: [] });
  const json = (body: () => unknown) => (route: import("./fixtures/test").Route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body()) });
  const errors = collectAppErrors(page);
  const posts: { items: { unitCost: number }[] }[] = [];

  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${poId}/items`), async (route) => {
    const body = JSON.parse(route.request().postData() || "{}");
    posts.push(body);
    order.items = [
      {
        id: "line-1",
        catalog_item_id: part.id as string,
        quantity: 1,
        quantity_received: 0,
        unit_cost: body.items[0].unitCost,
        catalog_item: { sku: part.sku as string, name: part.name as string },
      },
    ] as typeof order.items;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(order) });
  });
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${poId}/receipts`), json(() => []));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${poId}`), json(() => order));
  await page.route(AutoCorePage.apiRouteMatcher("/api/vendors"), json(() => createMockListResponse([vendor])));
  await page.route(AutoCorePage.apiRouteMatcher("/api/inventory"), (route) => {
    const params = new URL(route.request().url()).searchParams;
    // AUT-4351: a vendor without brands searches without `vendorId`, one with brands with its own id.
    const own = params.get("vendorId") === (supportedBrands.length > 0 ? vendor.id : null);
    const candidates = params.has("notVendorId") ? [otherBrandPart] : own ? [part] : [];
    const term = (params.get("search") ?? "").toLowerCase();
    const hits = candidates.filter((c) => c && String(c.sku).toLowerCase().includes(term));
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(createMockListResponse(hits)) });
  });
  for (const path of ["unbilled-receipts", "articles"]) {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${vendor.id}/${path}`), json(() => []));
  }

  await new AutoCorePage(page, DE_FINANCE.purchaseOrders.list.create).navigate(`/purchase-orders/${poId}`);
  const search = page.getByPlaceholder(DE_FINANCE.purchaseOrders.detail.searchPartsPlaceholder);
  await search.fill("OF-1007");
  return { vendor, search, errors, posts };
}

for (const viewport of [
  { name: "1280", width: 1280, height: 800 },
  { name: "375", width: 375, height: 800 },
]) {
  test(`AUT-2583: WHEN the vendor has no brands THEN the hint with link stands once above the parts, none counted as other brand (${viewport.name})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const other = oilFilter({ id: "cat-other", sku: "OF-1007-OTH", brand: "Other", brand_vendors: [] });
    const { vendor, errors } = await setupQuickAdd(page, oilFilter({ brand: null }), other, []);
    const hint = page.getByTestId("po-no-vendor-brands-hint");
    await expect(hint).toHaveCount(1);
    await hint.scrollIntoViewIfNeeded();
    await expect(hint).toBeVisible();
    await expect(hint).toContainText("Für Nordteile sind noch keine Marken hinterlegt.");
    await expect(page.getByTestId("po-other-brand-suggestion")).toHaveCount(0);
    await expect(page.getByRole("option", { name: /OF-1007-MAH/ })).toBeVisible();
    const link = hint.getByRole("link", { name: "Marken am Lieferanten zuordnen" });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", `/vendors/${vendor.id}?tab=brands`);
    await testInfo.attach(`purchase-order-no-vendor-brands-hint-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
    expect(errors).toEqual([]);
  });
}

test("AUT-2583: WHEN the search finds nothing for a vendor without brands THEN reason and link stand in the empty state", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { vendor, errors } = await setupQuickAdd(page, oilFilter({ sku: "ZZ-9999" }), undefined, []);
  const hint = page.getByTestId("po-no-vendor-brands-hint");
  await expect(hint).toBeVisible();
  await expect(hint.getByRole("link", { name: "Marken am Lieferanten zuordnen" })).toHaveAttribute("href", `/vendors/${vendor.id}?tab=brands`);
  await expect(page.getByText(DE_FINANCE.purchaseOrders.detail.noPartsForBrands)).toBeVisible();
  await testInfo.attach("purchase-order-no-vendor-brands-empty-de-1280", { body: await page.screenshot(), contentType: "image/png" });
  expect(errors).toEqual([]);
});

test("AUT-2583: WHEN the hint link is followed THEN the vendor opens on the Marken tab", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { vendor } = await setupQuickAdd(page, oilFilter({}), undefined, []);
  const detail = { ...vendor, supportedBrands: [], contacts: [] };
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${vendor.id}`), (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(detail) }),
  );
  const surroundings = { "/api/brands": createMockListResponse([]), [`/api/vendors/${vendor.id}/bank-history`]: [], [`/api/vendors/${vendor.id}/payables`]: { open_amount: "0.00", overdue_amount: "0.00", open_count: 0, overdue_count: 0 } };
  for (const [path, body] of Object.entries(surroundings)) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: body }));
  }
  await page.getByTestId("po-no-vendor-brands-hint").getByRole("link", { name: "Marken am Lieferanten zuordnen" }).click();
  await expect(page).toHaveURL(new RegExp(`/vendors/${vendor.id}\\?tab=brands`));
  await expect(page.getByRole("tab", { name: "Marken" })).toHaveAttribute("aria-selected", "true");
  await testInfo.attach("vendor-detail-brands-tab-from-hint-de-1280", { body: await page.screenshot(), contentType: "image/png" });
});

const oilFilter = (overrides: Record<string, unknown>) => ({
  ...createMockInventoryItem({ id: "cat-oil", sku: "OF-1007-MAH", name: "Ölfilter", price: 67 }),
  ...overrides,
});

test("AUT-1552: WHEN a part is quick-added THEN the vendor purchase price (EK) is suggested and the new line shows it, not the retail price", async ({ page }, testInfo) => {
  const { search, errors, posts } = await setupQuickAdd(
    page,
    oilFilter({ cost_price: 25, vendor_costs: [{ vendor_id: "vendor-1552", last_cost: 17 }] }),
  );
  await expect(page.getByText(/^EK .*17,00/)).toBeVisible();
  await expect(page.getByText(/67,00/)).toHaveCount(0);
  await testInfo.attach("purchase-order-quick-add-ek-de-1280", { body: await page.screenshot(), contentType: "image/png" });

  await search.press("Enter");
  await page.getByRole("button", { name: DE_FINANCE.purchaseOrders.detail.addButton }).click();
  const line = page.getByRole("row").filter({ hasText: "OF-1007-MAH" });
  await expect(line).toContainText(/17,00/);
  await expect(line).not.toContainText(/67,00|25,00/);
  expect(posts[0].items[0].unitCost).toBe(17);
  await testInfo.attach("purchase-order-quick-add-line-ek-de-1280", { body: await page.screenshot(), contentType: "image/png" });
  expect(errors).toEqual([]);
});

test.describe('AUT-1565: order value', () => {
  const vendor = createMockVendor({ name: 'Nordteile' });
  const items = [
    { id: 'i1', catalog_item_id: 'c1', quantity: 8, quantity_received: 3, unit_cost: 67, catalog_item: { sku: 'A-1', name: 'Bremsbelag' } },
    { id: 'i2', catalog_item_id: 'c2', quantity: 2, quantity_received: 0, unit_cost: 1234.5, catalog_item: { sku: 'B-2', name: 'Filter' } },
  ];
  const cheap = createMockPurchaseOrder({ id: 'po-cheap', order_number: 'PO-2026-0101', vendor, vendor_id: vendor.id, items: [items[0]] });
  const dear = createMockPurchaseOrder({ id: 'po-dear', order_number: 'PO-2026-0102', vendor, vendor_id: vendor.id, items });

  test('list shows the value column and sorts by it on the server', async ({ page }, testInfo) => {
    const errors = collectAppErrors(page);
    const requests: string[] = [];
    await mockScopeContextHandshake(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/capped-count'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ count: 2, isCapped: false }) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders'), async (route) => {
      requests.push(route.request().url());
      const desc = new URL(route.request().url()).searchParams.get('sortDirection') === 'desc';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: desc ? [dear, cheap] : [cheap, dear],
          meta: { total: 2, page: 1, pageSize: 10, pageCount: 1 },
        }),
      });
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/purchase-orders');
    // Sorting while the first answer is still on its way would cancel that request.
    await expect(page.getByRole('cell', { name: /536,00/ })).toBeVisible();
    await page.getByRole('button', { name: 'Wert', exact: true }).click();
    await expect.poll(() => requests.some((url) => url.includes('sortField=total_amount'))).toBe(true);
    await expect(page.getByRole('cell', { name: /536,00/ })).toBeVisible();
    await expect(page.getByRole('cell', { name: /3\.005,00/ })).toBeVisible();
    await testInfo.attach('purchase-order-list-value-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    expect(errors).toEqual([]);
  });

  test('list shows the value on the phone card', async ({ page }, testInfo) => {
    const errors = collectAppErrors(page);
    await mockCursorList(page, { path: '/api/purchase-orders', rows: [cheap, dear] });
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/purchase-orders');
    const card = page.locator('li[data-table-row="true"]').filter({ hasText: dear.order_number });
    await expect(card.getByText(/3\.005,00/)).toBeVisible();
    await expectNoPageScroll(page);
    await testInfo.attach('purchase-order-list-value-de-375', { body: await page.screenshot(), contentType: 'image/png' });
    expect(errors).toEqual([]);
  });
  });

test.describe('Purchase order on one page', () => {
  for (const { name, width, height, dark } of [
    { name: '1440', width: 1440, height: 900, dark: false },
    { name: '390', width: 390, height: 844, dark: false },
    { name: '375', width: 375, height: 812, dark: false },
    { name: 'dark-1440', width: 1440, height: 900, dark: true },
  ]) {
    test(`WHEN a partly delivered order is opened THEN one main button, facts, lines, side panel and totals are there (de-${name})`, async ({ page }, testInfo) => {
      await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
      const id = 'po-one-page';
      const vendor = createMockVendor({ id: 'vendor-one-page', name: 'Beispiel Teilehandel', email: 'bestellung@teilehandel.example' });
      const order = {
        ...createMockPurchaseOrder({
          id,
          order_number: 'PO-2026-0815',
          status: 'PARTIAL',
          vendor_id: vendor.id,
          vendor,
          items: [
            { id: 'line-1', catalog_item_id: 'cat-1', quantity: 10, quantity_received: 4, unit_cost: 12.5, catalog_item: { sku: 'OF-1007', name: 'Ölfilter' } },
            { id: 'line-2', catalog_item_id: 'cat-2', quantity: 2, quantity_received: 2, unit_cost: 48, catalog_item: { sku: 'BB-2040', name: 'Bremsbelag vorne' } },
          ],
        }),
        createdAt: '2026-12-14T08:00:00.000Z',
        sent_at: '2026-12-14T10:00:00.000Z',
      };
      const receipt = {
        id: 'receipt-1',
        delivery_note_number: 'LS-4711',
        received_on: '2026-12-16',
        note: null,
        received_by: { id: 'user-1', name: 'Anna Teile' },
        createdAt: '2026-12-16T09:00:00.000Z',
        lines: [{ purchase_order_item_id: 'line-1', quantity: 4 }, { purchase_order_item_id: 'line-2', quantity: 2 }],
        reversed: null,
        reversal_block: null,
      };
      const sent = {
        id: 'h1:0', type: 'ORDER_SENT', occurredAt: '2026-12-14T10:00:00.000Z', actor: { userId: 'user-1', name: 'Anna Teile', isSystem: false },
        itemId: null, itemLabel: null, from: null, to: null,
      };
      await mockScopeContextHandshake(page);
      const answers: Record<string, unknown> = {
        '/api/me/sites': [],
        '/api/saved-views': [],
        '/api/vendors': createMockListResponse([vendor]),
        '/api/inventory': createMockListResponse([]),
        [`/api/vendors/${vendor.id}/unbilled-receipts`]: [],
        [`/api/purchase-orders/${id}`]: order,
        [`/api/purchase-orders/${id}/receipts`]: [receipt],
        [`/api/purchase-orders/${id}/history`]: { data: [sent], nextCursor: null },
      };
      for (const [path, body] of Object.entries(answers)) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: body }));
      }

      await page.setViewportSize({ width, height });
      await new AutoCorePage(page, DE_FINANCE.purchaseOrders.list.create).navigate(`/purchase-orders/${id}`);

      await expect(page.getByRole('heading', { name: 'PO-2026-0815', exact: true })).toBeVisible();
      await expect(page.locator('html')).toHaveClass(dark ? /dark/ : /^(?!.*dark)/);
      const { mainAction } = new RecordPagePOM(page);
      await expect(mainAction).toHaveText(DE_FINANCE.actions.receiveGoods);
      await expectBarButtonHeight(mainAction, { twoLinesOnPhone: true });
      await expect(page.getByTestId('po-vendor-link')).toHaveAttribute('href', `/vendors/${vendor.id}`);
      await expect(page.getByTestId('po-total-net')).toContainText('221,00');
      await expect(page.getByTestId('po-open-value')).toContainText('75,00');
      const side = page.getByTestId('document-side-panel');
      await expect(side.getByTestId('purchase-order-receipts')).toContainText('LS-4711');
      await expect(side.getByTestId('purchase-order-history-entry')).toHaveCount(1);
      await expectNoPageScroll(page);
      if (width === 390) {
        await expectWorkStartsHigh(page, page.getByText('Ölfilter'));
        await expect(new RecordPagePOM(page).facts.getByRole('term')).toHaveText([DE_FINANCE.purchaseOrders.detail.vendorCard, DE_FINANCE.purchaseOrders.delivery.date]);
      }
      await testInfo.attach(`purchase-order-page-de-${name}`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  }
});
