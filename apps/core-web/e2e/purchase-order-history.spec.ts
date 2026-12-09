import { test, expect, type Page } from "@playwright/test";
import deCommon from "../../../locales/de/common.json" with { type: "json" };
import deFinance from "../../../locales/de/finance.json" with { type: "json" };
import { AutoCorePage } from "./pom/AutoCorePage";
import { ensureDefaultScopeContextHandshake } from "./utils/scope-context-handshake";
import { expectNoPageScroll } from "./utils/phone-layout";
import {
  createMockPurchaseOrder,
  createMockVendor,
  createMockInventoryItem,
  createMockListResponse,
} from "./utils/mock-factories";

const PO_ID = "po-history-1";
const VENDOR_ID = "vendor-history-1";
const json = (body: unknown) => ({
  status: 200,
  contentType: "application/json",
  body: JSON.stringify(body),
});

const history = deFinance.purchaseOrders.detail.history;

const NEWEST_FIRST = [
  {
    id: "a5:0",
    type: "GOODS_RECEIVED",
    occurredAt: "2026-12-08T07:15:00.000Z",
    actor: { userId: "cora", email: "cora@example.test", isSystem: false },
    itemId: "item-1",
    itemLabel: "OF-100 · Ölfilter",
    from: null,
    to: "20",
  },
  {
    id: "a4:0",
    type: "ORDER_SENT",
    occurredAt: "2026-12-06T10:00:00.000Z",
    actor: { userId: "anna", email: "anna@example.test", isSystem: false },
    itemId: null,
    itemLabel: null,
    from: null,
    to: null,
  },
  {
    id: "a3:1",
    type: "PRICE_CHANGED",
    occurredAt: "2026-12-06T09:30:00.000Z",
    actor: { userId: "ben", email: "ben@example.test", isSystem: false },
    itemId: "item-1",
    itemLabel: "OF-100 · Ölfilter",
    from: "4.5",
    to: "4.8",
  },
];

const OLDER = [
  {
    id: "a3:0",
    type: "QUANTITY_CHANGED",
    occurredAt: "2026-12-06T09:30:00.000Z",
    actor: { userId: "ben", email: "ben@example.test", isSystem: false },
    itemId: "item-1",
    itemLabel: "OF-100 · Ölfilter",
    from: "8",
    to: "53",
  },
  {
    id: "a1:0",
    type: "ORDER_CREATED",
    occurredAt: "2026-12-06T08:00:00.000Z",
    actor: { userId: "anna", email: "anna@example.test", isSystem: false },
    itemId: null,
    itemLabel: null,
    from: null,
    to: null,
  },
];

async function mockOrderPage(
  page: Page,
  historyRoute: (route: import("@playwright/test").Route) => Promise<void>,
) {
  // First, so its default empty-history route is overridden by the route below.
  await ensureDefaultScopeContextHandshake(page);
  await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) =>
    route.fulfill(json([])),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), (route) =>
    route.fulfill(json([])),
  );
  const vendor = createMockVendor({
    id: VENDOR_ID,
    name: "Nordstern Ersatzteile GmbH",
  });
  const po = createMockPurchaseOrder({
    id: PO_ID,
    order_number: "PO-2026-0042",
    status: "SENT",
    vendor_id: VENDOR_ID,
    vendor,
    items: [],
  });
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}`),
    (route) => route.fulfill(json(po)),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/receipts`), (route) =>
    route.fulfill({ json: [] }),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/history`),
    historyRoute,
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/vendors"), (route) =>
    route.fulfill(json(createMockListResponse([vendor]))),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/inventory"), (route) =>
    route.fulfill(json(createMockListResponse([createMockInventoryItem({})]))),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`),
    (route) => route.fulfill(json([])),
  );
}

test.describe("AUT-1577: purchase order history", () => {
  for (const width of [375, 1280]) {
    test(`history lists who created, changed, sent and received, with old and new values, newest first (${width}px)`, async ({
      page,
    }, testInfo) => {
      const consoleErrors: string[] = [];
      page.on("console", (message) => {
        if (message.type() === "error") consoleErrors.push(message.text());
      });
      page.on("pageerror", (error) => consoleErrors.push(error.message));
      await mockOrderPage(page, (route) => {
        const older = new URL(route.request().url()).searchParams.has("cursor");
        return route.fulfill(
          json(
            older
              ? { data: OLDER, nextCursor: null }
              : { data: NEWEST_FIRST, nextCursor: "cursor-2" },
          ),
        );
      });
      await page.setViewportSize({ width, height: 900 });
      await new AutoCorePage(page, "").navigate(`/purchase-orders/${PO_ID}`);

      const card = page.getByTestId("purchase-order-history-card");
      const entries = page.getByTestId("purchase-order-history-entry");
      await expect(entries).toHaveCount(3);
      await expect(entries.nth(0)).toContainText(history.event.GOODS_RECEIVED);
      await expect(entries.nth(0)).toContainText("cora@example.test");
      await expect(entries.nth(1)).toContainText(history.event.ORDER_SENT);
      await expect(entries.nth(1)).toContainText("anna@example.test");
      await expect(entries.nth(2)).toContainText(history.event.PRICE_CHANGED);
      await expect(entries.nth(2)).toContainText(/€\s4,50 → €\s4,80/);

      await card
        .getByRole("button", { name: deCommon.dataTable.infinite.loadMore })
        .click();
      await expect(entries).toHaveCount(5);
      await expect(entries.nth(3)).toContainText(
        history.event.QUANTITY_CHANGED,
      );
      await expect(entries.nth(3)).toContainText("OF-100 · Ölfilter");
      await expect(entries.nth(3)).toContainText("8 → 53");
      await expect(entries.nth(3)).toContainText("ben@example.test");
      await expect(entries.nth(4)).toContainText(history.event.ORDER_CREATED);
      await expect(
        card.getByRole("button", {
          name: deCommon.dataTable.infinite.loadMore,
        }),
      ).toHaveCount(0);

      await entries.nth(4).scrollIntoViewIfNeeded();
      if (width < 768) await expectNoPageScroll(page);
      expect(consoleErrors).toEqual([]);
      await testInfo.attach(`purchase-order-history-entries-de-${width}`, {
        body: await card.screenshot(),
        contentType: "image/png",
      });
    });
  }

  test("history shows the empty state when nothing is recorded", async ({
    page,
  }, testInfo) => {
    await mockOrderPage(page, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: [], nextCursor: null }),
      }),
    );
    await new AutoCorePage(page, "").navigate(`/purchase-orders/${PO_ID}`);

    const card = page.getByTestId("purchase-order-history-card");
    await expect(card.getByText(history.empty, { exact: true })).toBeVisible();
    await testInfo.attach("purchase-order-history-empty-de-1280", {
      body: await card.screenshot(),
      contentType: "image/png",
    });
  });

  test("history shows an inline error with retry when loading fails", async ({
    page,
  }, testInfo) => {
    await mockOrderPage(page, (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ message: "boom" }),
      }),
    );
    await new AutoCorePage(page, "").navigate(`/purchase-orders/${PO_ID}`);

    await expect(
      page.getByText(history.loadError, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: deCommon.dataTable.loading.retry }),
    ).toBeVisible();
    await testInfo.attach("purchase-order-history-error-de-1280", {
      body: await page.getByTestId("purchase-order-history-card").screenshot(),
      contentType: "image/png",
    });
  });
});
