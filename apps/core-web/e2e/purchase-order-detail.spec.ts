import { test, expect } from "@playwright/test";
import { DE_STATUS } from "./helpers/de-enums";
import { trackFlowErrors } from "./helpers/flow-errors";
import { DE_FINANCE } from "./helpers/de-finance";
import deCommon from "../../../locales/de/common.json" with { type: "json" };
import deWorkshop from "../../../locales/de/workshop.json" with { type: "json" };
import { AutoCorePage } from "./pom/AutoCorePage";
import { mockScopeContextHandshake } from "./utils/scope-context-handshake";
import { mockCursorList } from "./utils/cursor-list-mock";
import { expectNoPageScroll, PHONE_WIDTHS } from "./utils/phone-layout";
import {
  createMockPurchaseOrder,
  createMockVendor,
  createMockInventoryItem,
  createMockStorageLocation,
  createMockListResponse,
} from "./utils/mock-factories";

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
  const MOCK_AVAILABLE_QUANTITY = 25;

  test("Purchase Order Detail - rendering and items", async ({ page }) => {
    const corePage = new AutoCorePage(page, DE_FINANCE.purchaseOrders.list.create);

    const mockVendor = createMockVendor({
      id: VENDOR_ID,
      name: "Nordstern Ersatzteile GmbH",
    });
    const mockPO = createMockPurchaseOrder({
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
        if (route.request().method() === "PATCH") {
          const body = JSON.parse(route.request().postData() || "{}");
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ ...mockPO, ...body }),
          });
        } else {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(mockPO),
          });
        }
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
          body: JSON.stringify(
            createMockListResponse([
              createMockInventoryItem({
                quantity_available: MOCK_AVAILABLE_QUANTITY,
              }),
            ]),
          ),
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

    await corePage.navigate(`/purchase-orders/${PO_ID}`);

    await expect(
      page.getByRole("heading", { name: "PO-2026-0001", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(
        DE_FINANCE.shared.vendorLabel.replace('{{name}}', 'Nordstern Ersatzteile GmbH'),
      ),
    ).toBeVisible();
    await expect(page.getByText(DE_STATUS.DRAFT, { exact: true })).toBeVisible();

    // exact: the row's delete action is named "Delete item TEST-SKU-1 Test Part" (AUT-471), so substring matches on either value also resolve to the actions cell.
    await expect(page.getByRole("cell", { name: "TEST-SKU-1", exact: true })).toBeVisible();
    await expect(page.getByRole("cell", { name: "Test Part", exact: true })).toBeVisible();
  });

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

    await corePage.navigate(`/purchase-orders/${PO_ID}`);

    const sendButton = page.getByRole("button", {
      name: DE_FINANCE.actions.markAsSent,
    });
    await expect(sendButton).toBeVisible();
    await sendButton.click();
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
    const json = (body: unknown) => async (route: import("@playwright/test").Route) => {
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

    await page.setViewportSize({ width: 375, height: 844 });
    await page.goto(`/purchase-orders/${PO_ID}`);
    await expect(page.getByRole("heading", { name: "PO-2026-0005", exact: true })).toBeVisible();

    await expect(page.getByRole("button", { name: DE_FINANCE.actions.markAsSent })).toBeDisabled();
    await expect(page.getByRole("button", { name: DE_FINANCE.actions.receiveGoods })).toBeDisabled();
    await expect(page.getByTestId("po-no-items-hint")).toBeVisible();
    expect(problems, "no console, page or API errors while the empty order loads").toEqual([]);
    await expectNoPageScroll(page);
    await testInfo.attach("purchase-order-no-items-actions-disabled-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });

  test.fixme("Purchase Order Detail - auto-save on field change", async ({
    page,
  }) => {
    const corePage = new AutoCorePage(page, DE_FINANCE.purchaseOrders.list.create);
    const mockVendor = createMockVendor({
      id: VENDOR_ID,
      name: "Nordstern Ersatzteile GmbH",
    });
    const mockPO = createMockPurchaseOrder({
      id: PO_ID,
      order_number: "PO-2026-0001",
      status: "DRAFT",
      vendor_id: VENDOR_ID,
      vendor: mockVendor,
      items: [],
    });

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}`),
      async (route) => {
        if (route.request().method() === "PATCH") {
          const body = JSON.parse(route.request().postData() || "{}");
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ ...mockPO, ...body }),
          });
        } else {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(mockPO),
          });
        }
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

    await corePage.navigate(`/purchase-orders/${PO_ID}`);

    const notesInput = page.getByLabel(/Notes/i);
    await expect(notesInput).toBeVisible();
    const autoSavePromise = corePage.waitForAutoSave("/api/purchase-orders");
    await notesInput.fill("Updated notes");
    await autoSavePromise;
    await expect(notesInput).toHaveValue("Updated notes");
  });

  // AUT-659 scenario 5: the purchase order header (PageHeader migration) keeps the phone layout.
  test("WHEN the purchase order detail opens at 375px THEN there is no horizontal scroll and targets are at least 44px", async ({ page }) => {
    const mockVendor = createMockVendor({ id: VENDOR_ID, name: "Nordstern Ersatzteile GmbH" });
    const mockPO = createMockPurchaseOrder({
      id: PO_ID,
      order_number: "PO-2026-0002",
      status: "DRAFT",
      vendor_id: VENDOR_ID,
      vendor: mockVendor,
      items: [],
    });
    const json = (body: unknown) => async (route: import("@playwright/test").Route) => {
      if (route.request().method() !== "GET") return route.fallback();
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    };
    await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}`), json(mockPO));
    await page.route(AutoCorePage.apiRouteMatcher("/api/vendors"), json(createMockListResponse([mockVendor])));
    await page.route(AutoCorePage.apiRouteMatcher("/api/inventory"), json(createMockListResponse([createMockInventoryItem()])));
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), json([]));

    await page.setViewportSize({ width: 375, height: 844 });
    await page.goto(`/purchase-orders/${PO_ID}`);
    await expect(page.getByRole("heading", { name: "PO-2026-0002", exact: true })).toBeVisible();

    for (const name of [DE_FINANCE.actions.markAsSent, DE_FINANCE.actions.receiveGoods]) {
      const box = (await page.getByRole("button", { name }).first().boundingBox())!;
      expect(box.x + box.width, name).toBeLessThanOrEqual(375);
      expect(box.height, name).toBeGreaterThanOrEqual(44);
    }
    await expectNoPageScroll(page);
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
          body: JSON.stringify(received ? [{ purchaseOrderNumber: "PO-2026-0003" }] : []),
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

    await page.getByRole("button", { name: DE_FINANCE.actions.receiveGoods }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("spinbutton").fill("6");
    await dialog.getByRole("button", { name: DE_FINANCE.actions.confirmReceipt }).click();

    await expect(page.getByText(DE_FINANCE.purchaseOrders.detail.toast.received)).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(DE_STATUS.COMPLETED, { exact: true })).toBeVisible();
    const row = page.locator("tbody tr").first();
    await expect(row.locator("td").nth(3)).toHaveText("10");
    await expect(row.locator("td").nth(4)).toHaveText("0");
    // AUT-1564: the header count refreshes without reloading; the toast offers the bill.
    await expect(page.getByRole("button", { name: /Eingangsrechnung anlegen \(1 Position\)/ })).toBeEnabled();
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
      const json = (body: () => unknown) => (route: import("@playwright/test").Route) =>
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
      await expect(page.getByText(DE_FINANCE.purchaseOrders.detail.receipts.empty)).toBeVisible();

      const bookReceipt = async (fields: { deliveryNote: string; date: string; note: string; quantity: string }) => {
        await page.getByRole("button", { name: DE_FINANCE.actions.receiveGoods }).click();
        const dialog = page.getByRole("dialog");
        await dialog.getByRole("spinbutton").fill(fields.quantity);
        await dialog.getByLabel(DE_FINANCE.purchaseOrders.detail.receiveDialog.deliveryNoteNumber).fill(fields.deliveryNote);
        await dialog.getByLabel(DE_FINANCE.purchaseOrders.detail.receiveDialog.receivedOn).fill(fields.date);
        await dialog.getByLabel(DE_FINANCE.purchaseOrders.detail.receiveDialog.note).fill(fields.note);
        await testInfo.attach(`receipt-dialog-fields-${fields.deliveryNote}-de-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: "image/png",
        });
        const confirm = dialog.getByRole("button", { name: DE_FINANCE.actions.confirmReceipt });
        const box = await confirm.boundingBox();
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(viewport.width === 375 ? 44 : 36);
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

  test("AUT-1563: WHEN the order has no goods receipt THEN the receipts card shows the empty state", async ({ page }, testInfo) => {
    const mockVendor = createMockVendor({ id: VENDOR_ID, name: "Nordstern Ersatzteile GmbH" });
    const order = createMockPurchaseOrder({ id: PO_ID, order_number: "PO-2026-0005", status: "SENT", vendor_id: VENDOR_ID, vendor: mockVendor, items: [] });
    const json = (body: unknown) => (route: import("@playwright/test").Route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    await mockScopeContextHandshake(page);
    await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), json([]));
    await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), json([]));
    await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}`), json(order));
    await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/receipts`), json([]));
    await page.route(AutoCorePage.apiRouteMatcher("/api/vendors"), json(createMockListResponse([mockVendor])));
    await page.route(AutoCorePage.apiRouteMatcher("/api/inventory"), json(createMockListResponse([])));
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), json([]));

    await page.goto(`/purchase-orders/${PO_ID}`);
    await expect(page.getByText(DE_FINANCE.purchaseOrders.detail.receipts.empty)).toBeVisible();
    await testInfo.attach("receipts-list-empty-de-1280", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  });

  test("AUT-1563: WHEN the receipts cannot be loaded THEN the card shows an error message and the order stays usable", async ({ page }, testInfo) => {
    const mockVendor = createMockVendor({ id: VENDOR_ID, name: "Nordstern Ersatzteile GmbH" });
    const order = createMockPurchaseOrder({ id: PO_ID, order_number: "PO-2026-0006", status: "SENT", vendor_id: VENDOR_ID, vendor: mockVendor, items: [] });
    const json = (body: unknown) => (route: import("@playwright/test").Route) =>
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
    await expect(page.getByRole("button", { name: DE_FINANCE.actions.receiveGoods })).toBeVisible();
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
      const json = (body: unknown) => (route: import("@playwright/test").Route) =>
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
        ]),
      );

      await page.goto(`/purchase-orders/${PO_ID}`);
      await page.getByRole("button", { name: DE_FINANCE.actions.receiveGoods }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("spinbutton").fill("10");
      const confirm = dialog.getByRole("button", { name: DE_FINANCE.actions.confirmReceipt });
      await expect(confirm).toBeDisabled();
      await expect(dialog.getByText(DE_FINANCE.purchaseOrders.detail.receiveDialog.warehousePlaceholder)).toBeVisible();
      await testInfo.attach(`receipt-warehouse-required-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });

      await dialog.getByRole("combobox").click();
      await page.getByRole("option", { name: /WH-VIE-01/ }).click();
      await expect(confirm).toBeEnabled();
      const box = await confirm.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(viewport.width === 375 ? 44 : 36);
      await testInfo.attach(`receipt-warehouse-chosen-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      await confirm.click();
      await expect(page.getByText(DE_FINANCE.purchaseOrders.detail.toast.received)).toBeVisible();
      expect(receiveBody).toMatchObject({ warehouseRootId: "wh-parts" });
      expect(flowErrors).toEqual([]);
    });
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
function collectAppErrors(page: import("@playwright/test").Page): string[] {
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
  page: import("@playwright/test").Page,
  part: Record<string, unknown>,
  otherBrandPart?: Record<string, unknown>,
) {
  const poId = "po-aut-1552";
  const vendor = createMockVendor({
    id: "vendor-1552",
    name: "Nordteile",
    supportedBrands: [{ id: 1, name: "Bosch" }],
  });
  const order = createMockPurchaseOrder({ id: poId, status: "DRAFT", vendor_id: vendor.id, vendor, items: [] });
  const json = (body: () => unknown) => (route: import("@playwright/test").Route) =>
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
    const candidates = params.has("notVendorId") ? [otherBrandPart] : params.get("vendorId") === vendor.id ? [part] : [];
    const term = (params.get("search") ?? "").toLowerCase();
    const hits = candidates.filter((c) => c && String(c.sku).toLowerCase().includes(term));
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(createMockListResponse(hits)) });
  });
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${vendor.id}/unbilled-receipts`), json(() => []));

  await new AutoCorePage(page, DE_FINANCE.purchaseOrders.list.create).navigate(`/purchase-orders/${poId}`);
  const search = page.getByPlaceholder(DE_FINANCE.purchaseOrders.detail.searchPartsPlaceholder);
  await search.fill("OF-1007");
  return { vendor, search, errors, posts };
}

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

test("AUT-1552: WHEN a part has no purchase price THEN the suggestion says EK fehlt, a toast explains and nothing is added", async ({ page }, testInfo) => {
  const { search, errors, posts } = await setupQuickAdd(page, oilFilter({ cost_price: null, vendor_costs: [] }));
  await expect(page.getByText(DE_FINANCE.purchaseOrders.detail.unitCostMissing)).toBeVisible();
  await testInfo.attach("purchase-order-quick-add-ek-missing-de-1280", { body: await page.screenshot(), contentType: "image/png" });
  await search.press("Enter");
  await page.getByRole("button", { name: DE_FINANCE.purchaseOrders.detail.addButton }).click();
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: DE_FINANCE.purchaseOrders.detail.toast.unitCostMissing });
  await expect(toast).toHaveAttribute("data-mounted", "true");
  await expect(toast).toBeVisible();
  await expect.poll(() => toast.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
  expect(posts).toEqual([]);
  await testInfo.attach("purchase-order-quick-add-ek-missing-toast-de-1280", { body: await page.screenshot(), contentType: "image/png" });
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

  test('detail shows line totals, net total and open value', async ({ page }, testInfo) => {
    const errors = collectAppErrors(page);
    await mockScopeContextHandshake(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/po-dear/receipts'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/po-dear'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(dear) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${vendor.id}/unbilled-receipts`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) }),
    );
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/purchase-orders/po-dear');
    await expect(page.getByTestId('po-total-net')).toContainText('3.005,00');
    await expect(page.getByTestId('po-open-value')).toContainText('2.804,00');
    await expect(page.getByTestId('po-line-total').first()).toContainText('536,00');
    await expect(page.getByTestId('po-line-total').first()).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId('po-line-total').nth(1)).toBeInViewport({ ratio: 1 });
    await testInfo.attach('purchase-order-detail-totals-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
    expect(errors).toEqual([]);
});
  });

const brakePad = () => ({
  ...createMockInventoryItem({ id: "cat-bp", sku: "BP-1020-BOS", name: "Bremsbeläge", price: 80 }),
  brand: "Brembo",
  brand_vendors: [{ id: "vendor-brembo", name: "Brembo Teile" }],
  cost_price: 40,
});

async function expectOtherBrandHint(page: import("@playwright/test").Page, width: number, attach: (body: Buffer) => Promise<void>) {
  await page.setViewportSize({ width, height: 800 });
  const { search, errors, posts } = await setupQuickAdd(page, oilFilter({}), brakePad());
  await search.fill("BP-1020-BOS");
  const hint = page.getByTestId("po-other-brand-suggestion");
  await expect(hint).toContainText("BP-1020-BOS");
  await expect(hint).toContainText("Bestellbar bei Brembo Teile");
  await expect(page.getByText("Nicht bei Nordteile")).toBeVisible();
  await hint.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await expect(hint).toBeInViewport();
  await expect(page.getByText(DE_FINANCE.purchaseOrders.detail.noPartsForBrands)).toHaveCount(0);
  await attach(await page.screenshot());
  await search.press("Enter");
  await expect(page.getByRole("button", { name: DE_FINANCE.purchaseOrders.detail.addButton })).toBeDisabled();
  expect(posts).toEqual([]);
  expect(errors).toEqual([]);
}

test("AUT-1569: WHEN a part of another brand is searched THEN it is greyed with the supplying vendor and cannot be added (de-1280)", async ({ page }, testInfo) => {
  await expectOtherBrandHint(page, 1280, (body) => testInfo.attach("purchase-order-other-brand-hint-de-1280", { body, contentType: "image/png" }));
});

test("AUT-1569: WHEN a part of another brand is searched at 375px THEN it is greyed with the supplying vendor and cannot be added (de-375)", async ({ page }, testInfo) => {
  await expectOtherBrandHint(page, 375, (body) => testInfo.attach("purchase-order-other-brand-hint-de-375", { body, contentType: "image/png" }));
});

test("AUT-1569: WHEN nothing matches at all THEN the empty state is shown, not a brand hint", async ({ page }, testInfo) => {
  const { search, errors } = await setupQuickAdd(page, oilFilter({}));
  await search.fill("ZZZ-9999");
  await expect(page.getByText(DE_FINANCE.purchaseOrders.detail.noPartsForBrands)).toBeVisible();
  await expect(page.getByTestId("po-other-brand-suggestion")).toHaveCount(0);
  await testInfo.attach("purchase-order-no-parts-de-1280", { body: await page.screenshot(), contentType: "image/png" });
  expect(errors).toEqual([]);
});
