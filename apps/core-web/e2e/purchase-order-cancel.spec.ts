import { test, expect, type Page } from "./fixtures/test";
import { DE_FINANCE } from "./helpers/de-finance";
import { AutoCorePage } from "./pom/AutoCorePage";
import { mockCursorList } from "./utils/cursor-list-mock";
import {
  createMockListResponse,
  createMockPurchaseOrder,
  createMockVendor,
} from "./utils/mock-factories";
import { ensureDefaultScopeContextHandshake } from "./utils/scope-context-handshake";
import { expectNoPageScroll } from "./utils/phone-layout";
import { heightOf } from "./utils/height-of";
import { trackErrors } from "./utils/track-errors";
import { RecordPagePOM } from "./pom/RecordPagePOM";

/** AUT-2575: a sent order is cancelled with a reason ("Rest stornieren" once goods arrived), never deleted. */
const detail = DE_FINANCE.purchaseOrders.detail;
const PO_ID = "po-cancel-1";
const VENDOR_ID = "vendor-cancel-1";
const REASON = "Lieferant liefert nicht mehr";

type Status = "SENT" | "PARTIAL" | "CANCELLED";

async function mockOrder(
  page: Page,
  opts: { status: Status; received?: number; history?: unknown[] },
) {
  const vendor = createMockVendor({
    id: VENDOR_ID,
    name: "Nordstern Ersatzteile GmbH",
  });
  const order = createMockPurchaseOrder({
    id: PO_ID,
    order_number: "PO-2026-0042",
    status: opts.status,
    vendor_id: VENDOR_ID,
    vendor,
    items: [
      {
        id: "item-1",
        catalog_item_id: "cat-1",
        quantity: 12,
        quantity_received: opts.received ?? 0,
        unit_cost: 15,
        catalog_item: { sku: "OF-1007-MAH", name: "Oelfilter" },
      },
    ],
  }) as Record<string, unknown>;
  order.sent_at = "2026-12-14T10:00:00.000Z";
  if (opts.status === "CANCELLED") {
    order.cancelled_at = "2026-12-15T09:00:00.000Z";
    order.cancel_reason = REASON;
  }
  const cancelBodies: unknown[] = [];
  // First, so its default empty-history route is overridden by the history route below.
  await ensureDefaultScopeContextHandshake(page);
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}`),
    (route) => route.fulfill({ json: order }),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/cancel`),
    (route) => {
      cancelBodies.push(JSON.parse(route.request().postData() || "{}"));
      Object.assign(order, {
        status: "CANCELLED",
        cancelled_at: "2026-12-15T09:00:00.000Z",
        cancel_reason: REASON,
      });
      return route.fulfill({ json: order });
    },
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/receipts`),
    (route) => route.fulfill({ json: [] }),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/history`),
    (route) =>
      route.fulfill({ json: { data: opts.history ?? [], nextCursor: null } }),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/vendors"), (route) =>
    route.fulfill({ json: createMockListResponse([vendor]) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/inventory"), (route) =>
    route.fulfill({ json: createMockListResponse([]) }),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`),
    (route) => route.fulfill({ json: [] }),
  );
  for (const path of ["/api/me/sites", "/api/saved-views"]) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ json: [] }),
    );
  }
  return cancelBodies;
}

const openOrder = async (page: Page) => {
  await new AutoCorePage(page, DE_FINANCE.purchaseOrders.list.create).navigate(
    `/purchase-orders/${PO_ID}`,
  );
  await expect(
    page.getByRole("heading", { name: "PO-2026-0042", exact: true }),
  ).toBeVisible();
};

for (const width of [375, 1280]) {
  test.describe(`AUT-2575 cancel purchase order (${width}px)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 812 });
    });

    test(`WHEN a sent order is cancelled with a reason THEN it is CANCELLED, read-only and shows the reason (${width})`, async ({
      page,
    }, testInfo) => {
      const errors = trackErrors(page);
      const bodies = await mockOrder(page, { status: "SENT" });
      await openOrder(page);

      const recordPage = new RecordPagePOM(page);
      const trigger = await recordPage.step("purchaseOrder.cancel");
      await expect(trigger).toHaveText(DE_FINANCE.actions.cancelOrder);
      if (width < 768) {
        await expect.poll(heightOf(trigger)).toBeGreaterThanOrEqual(44);
      }
      await trigger.click();

      const dialog = page.getByTestId("po-cancel-dialog");
      const submit = dialog.getByRole("button", {
        name: detail.cancel.submit,
        exact: true,
      });
      await expect(submit).toBeDisabled();
      await expect(dialog.getByTestId("disabled-reason")).toHaveText(
        detail.cancel.reasonRequired,
      );
      await testInfo.attach(`po-cancel-reason-required-de-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });

      await dialog.getByRole("textbox").fill(REASON);
      await expect(dialog.getByTestId("disabled-reason")).toHaveCount(0);
      await submit.click();

      await expect(page.getByTestId("po-cancelled-note")).toContainText(REASON);
      await expect(page.getByTestId("po-read-only-note")).toHaveText(
        detail.readOnlyCancelled,
      );
      // Neither cancelling again nor receiving: only looking at the paper is left.
      await recordPage.expectOnlyOffered(["purchaseOrder.viewPdf"]);
      expect(bodies).toEqual([{ reason: REASON }]);
      await expect(page.getByText(detail.cancel.done)).toBeVisible();
      await expect(page.getByText(detail.cancel.done)).toBeHidden({ timeout: 15000 });
      if (width < 768) await expectNoPageScroll(page);
      await testInfo.attach(`po-cancelled-read-only-de-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      expect(errors).toEqual([]);
    });

    test(`WHEN a partly delivered order gets "Rest stornieren" THEN the dialog names the delivered quantity (${width})`, async ({
      page,
    }, testInfo) => {
      await mockOrder(page, { status: "PARTIAL", received: 5 });
      await openOrder(page);

      const cancel = await new RecordPagePOM(page).step("purchaseOrder.cancel");
      await expect(cancel).toHaveText(DE_FINANCE.actions.cancelRest);
      await cancel.click();
      const dialog = page.getByTestId("po-cancel-dialog");
      await expect(dialog.getByRole("heading")).toContainText(
        "Rest von PO-2026-0042 stornieren",
      );
      await dialog
        .getByRole("button", { name: detail.cancel.hintLabel })
        .click();
      await expect(
        page.getByText(/Bereits gelieferte Menge \(5 Stk\.\)/),
      ).toBeVisible();
      await testInfo.attach(`po-cancel-rest-hint-de-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });

    test(`WHEN the cancel action is opened via the palette link THEN the reason dialog opens (${width})`, async ({
      page,
    }, testInfo) => {
      await mockOrder(page, { status: "SENT" });
      await new AutoCorePage(
        page,
        DE_FINANCE.purchaseOrders.list.create,
      ).navigate(`/purchase-orders/${PO_ID}?action=purchaseOrder.cancel`);
      await expect(page.getByTestId("po-cancel-dialog")).toBeVisible();
      await testInfo.attach(`po-cancel-palette-dialog-de-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });

    test(`WHEN the order was cancelled THEN the history shows reason and "Nach Versand geändert" (${width})`, async ({
      page,
    }, testInfo) => {
      const history = DE_FINANCE.purchaseOrders.detail.history;
      await mockOrder(page, {
        status: "CANCELLED",
        history: [
          {
            id: "h3:0",
            type: "ORDER_CANCELLED",
            occurredAt: "2026-12-15T09:00:00.000Z",
            actor: {
              userId: "anna",
              name: "Anna Huber",
              isSystem: false,
            },
            itemId: null,
            itemLabel: null,
            from: null,
            to: null,
            reason: REASON,
            afterSent: false,
          },
          {
            id: "h2:0",
            type: "QUANTITY_CHANGED",
            occurredAt: "2026-12-14T12:00:00.000Z",
            actor: {
              userId: "ben",
              name: "Ben Maier",
              isSystem: false,
            },
            itemId: "item-1",
            itemLabel: "OF-1007-MAH · Oelfilter",
            from: "10",
            to: "12",
            reason: null,
            afterSent: true,
          },
        ],
      });
      await openOrder(page);

      const entries = page.getByTestId("purchase-order-history-entry");
      await expect(entries).toHaveCount(2);
      await expect(entries.nth(0)).toContainText(history.event.ORDER_CANCELLED);
      await expect(entries.nth(0)).toContainText(`Grund: ${REASON}`);
      await expect(entries.nth(0)).toContainText("Anna Huber");
      await expect(entries.nth(1)).toContainText("10 → 12");
      await expect(
        entries.nth(1).getByTestId("po-history-after-sent"),
      ).toHaveText(history.afterSent);
      const card = page.getByTestId("purchase-order-history-card");
      await card.scrollIntoViewIfNeeded();
      if (width < 768) await expectNoPageScroll(page);
      await testInfo.attach(`po-history-cancelled-after-sent-de-${width}`, {
        body: await card.screenshot(),
        contentType: "image/png",
      });
    });

    test(`WHEN the list is filtered by "Storniert" THEN cancelled orders stay listed and open excludes them (${width})`, async ({
      page,
    }, testInfo) => {
      const rows = [
        createMockPurchaseOrder({
          id: "po-s1",
          order_number: "PO-S1",
          status: "SENT",
        }),
        createMockPurchaseOrder({
          id: "po-x1",
          order_number: "PO-X1",
          status: "CANCELLED",
        }),
      ];
      for (const path of ["/api/me/sites", "/api/saved-views"]) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
          route.fulfill({ json: [] }),
        );
      }
      await mockCursorList(page, {
        path: "/api/purchase-orders",
        rows,
        filterRows: (all, params) => {
          const status = params.get("status");
          if (status === "in_transit")
            return all.filter(
              (row) => row.status === "SENT" || row.status === "PARTIAL",
            );
          return status ? all.filter((row) => row.status === status) : all;
        },
      });
      await new AutoCorePage(
        page,
        DE_FINANCE.purchaseOrders.list.create,
      ).navigate("/purchase-orders");
      const rowsLocator =
        width < 768
          ? page.locator('li[data-table-row="true"]')
          : page.locator('tr[data-table-row="true"]');
      await expect(rowsLocator).toHaveCount(1);
      await expect(
        page.getByTestId("status-quick-filter-CANCELLED"),
      ).toContainText("(1)");

      await page.getByTestId("status-quick-filter-CANCELLED").click();
      await expect(page).toHaveURL(/filter_status=CANCELLED/);
      await expect(rowsLocator).toHaveCount(1);
      await expect(rowsLocator.first()).toContainText("PO-X1");
      if (width < 768) await expectNoPageScroll(page);
      await testInfo.attach(`po-list-filter-cancelled-de-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });
  });
}
