import { test, expect, type Locator, type Page, type Route } from "@playwright/test";
import { DE_FINANCE } from "./helpers/de-finance";
import { trackFlowErrors } from "./helpers/flow-errors";
import { AutoCorePage } from "./pom/AutoCorePage";
import { expectNoPageScroll } from "./utils/phone-layout";
import { createMockListResponse, createMockPurchaseOrder, createMockVendor } from "./utils/mock-factories";

const PO_ID = "po-aut-1574";
const MIN_TOUCH = 44;

async function openOrder(page: Page, items: unknown[]) {
  const vendor = createMockVendor({ id: "vendor-1574", name: "Nordteile" });
  const order = createMockPurchaseOrder({ id: PO_ID, status: "DRAFT", vendor_id: vendor.id, vendor, items: items as never });
  const json = (body: unknown | (() => unknown)) => (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(typeof body === "function" ? body() : body),
    });
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/receipts`), json([]));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}`), json(() => order));
  await page.route(AutoCorePage.apiRouteMatcher("/api/vendors"), json(createMockListResponse([vendor])));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${vendor.id}/unbilled-receipts`), json([]));
  await page.route(AutoCorePage.apiRouteMatcher("/api/inventory"), json(createMockListResponse([])));
  await new AutoCorePage(page, DE_FINANCE.purchaseOrders.list.create).navigate(`/purchase-orders/${PO_ID}`);
  return order;
}

const line = {
  id: "line-1574",
  catalog_item_id: "cat-1",
  quantity: 10,
  quantity_received: 4,
  unit_cost: 15,
  catalog_item: { sku: "BP-1574", name: "Bremsbelag" },
};

async function expectTouchTargets(page: Page, quantity: Locator) {
  const targets = [
    quantity,
    page.getByPlaceholder(DE_FINANCE.purchaseOrders.detail.searchPartsPlaceholder),
    page.getByRole("button", { name: DE_FINANCE.purchaseOrders.detail.addButton }),
  ];
  for (const target of targets) {
    const box = await target.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(MIN_TOUCH);
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(MIN_TOUCH);
  }
}

const searchBox = (page: Page) => page.getByPlaceholder(DE_FINANCE.purchaseOrders.detail.searchPartsPlaceholder);

test.describe("AUT-1574: purchase order lines on touch devices", () => {
  test.describe("phone", () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test("WHEN a phone opens the order THEN lines are cards without horizontal scrolling and all figures are visible", async ({ page }, testInfo) => {
      const errors = trackFlowErrors(page);
      await openOrder(page, [line]);
      const card = page.getByTestId("po-line-card");
      await card.scrollIntoViewIfNeeded();
      await expect(card).toContainText("BP-1574");
      await expect(card).toContainText("Bremsbelag");
      await expect(card.getByText(DE_FINANCE.columns.remaining, { exact: true })).toBeInViewport({ ratio: 1 });
      await expect(card.getByText(DE_FINANCE.columns.cost, { exact: true })).toBeInViewport({ ratio: 1 });
      await expect(card.getByTestId("po-line-total")).toContainText(/150,00/);
      await expect(page.getByRole("table")).toHaveCount(0);
      await expectNoPageScroll(page);
      await testInfo.attach("purchase-order-lines-cards-de-390", { body: await page.screenshot(), contentType: "image/png" });
      expect([...errors.consoleErrors, ...errors.failedResponses]).toEqual([]);
    });

    test("WHEN a phone edits the quantity THEN the quantity, search and add controls are at least 44 px and the new quantity is saved", async ({ page }, testInfo) => {
      const order = await openOrder(page, [line]);
      const patches: { quantity?: number }[] = [];
      await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/items/${line.id}`), async (route) => {
        const body = JSON.parse(route.request().postData() || "{}");
        patches.push(body);
        order.items = [{ ...line, quantity: body.quantity }] as typeof order.items;
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(order) });
      });
      const card = page.getByTestId("po-line-card");
      await card.scrollIntoViewIfNeeded();
      await expectTouchTargets(page, card.getByRole("button", { name: "10", exact: true }));
      await card.getByRole("button", { name: "10", exact: true }).click();
      const input = card.getByRole("spinbutton");
      await input.fill("12");
      await input.press("Enter");
      await expect.poll(() => patches.at(-1)?.quantity).toBe(12);
      await expect(card.getByRole("button", { name: "12", exact: true })).toBeVisible();
      await testInfo.attach("purchase-order-lines-qty-edit-de-390", { body: await page.screenshot(), contentType: "image/png" });
    });

    test("WHEN the order has no lines THEN no card list is shown", async ({ page }, testInfo) => {
      await openOrder(page, []);
      await expect(page.getByTestId("po-line-cards")).toHaveCount(0);
      await expect(page.getByTestId("po-line-card")).toHaveCount(0);
      await searchBox(page).scrollIntoViewIfNeeded();
      await expectNoPageScroll(page);
      await testInfo.attach("purchase-order-lines-empty-de-390", { body: await page.screenshot(), contentType: "image/png" });
    });
  });

  test.describe("tablet", () => {
    test.use({ viewport: { width: 768, height: 1024 }, hasTouch: true });

    test("WHEN a tablet opens the order THEN quantity, search and add controls are at least 44 px", async ({ page }, testInfo) => {
      const errors = trackFlowErrors(page);
      await openOrder(page, [line]);
      const quantity = page.getByRole("button", { name: "10", exact: true });
      await quantity.scrollIntoViewIfNeeded();
      await expectTouchTargets(page, quantity);
      await expect(searchBox(page)).toBeInViewport();
      await testInfo.attach("purchase-order-lines-touch-targets-de-768", { body: await page.screenshot(), contentType: "image/png" });
      expect([...errors.consoleErrors, ...errors.failedResponses]).toEqual([]);
    });
  });
});
