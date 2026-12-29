import { test, expect, type Page, type Route } from "./fixtures/test";
import { DE_FINANCE } from "./helpers/de-finance";
import { trackFlowErrors } from "./helpers/flow-errors";
import { AutoCorePage } from "./pom/AutoCorePage";
import { expectNoPageScroll } from "./utils/phone-layout";
import {
  createMockInventoryItem,
  createMockListResponse,
  createMockPurchaseOrder,
  createMockVendor,
} from "./utils/mock-factories";
import { mockDeliveryTargets } from "./utils/mock-delivery-targets";
import { chooseOrderStep } from "./utils/purchase-order-steps";

const PO_ID = "po-missing-cost-1";
const VENDOR_ID = "vendor-missing-cost-1";
const detail = DE_FINANCE.purchaseOrders.detail;

type Line = { id: string; catalog_item_id: string; quantity: number; quantity_received: number; unit_cost: number | null; catalog_item: { sku: string; name: string } };

async function mockOrderWithoutCostPart(page: Page) {
  const vendor = createMockVendor({ id: VENDOR_ID, name: "Mahle Parts", email: "sales@mahle.example" });
  const lines: Line[] = [];
  const posts: Array<{ items: Array<{ unitCost?: number }> }> = [];
  const patches: unknown[] = [];
  const order = () =>
    createMockPurchaseOrder({ id: PO_ID, order_number: "PO-2026-0007", status: "DRAFT", vendor_id: VENDOR_ID, vendor, items: lines });
  const ok = (body: () => unknown) => (route: Route) => route.fulfill({ json: body() });
  const part = createMockInventoryItem({ id: "cat-oil", sku: "OIL-1021-MAH", name: "Motoroel", cost_price: null });

  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}`), ok(order));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/receipts`), ok(() => []));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/items`), async (route) => {
    const body = route.request().postDataJSON() as { items: Array<{ catalogItemId: string; quantity: number; unitCost?: number }> };
    posts.push(body);
    lines.push({
      id: "item-new",
      catalog_item_id: "cat-oil",
      quantity: body.items[0].quantity,
      quantity_received: 0,
      unit_cost: body.items[0].unitCost ?? null,
      catalog_item: { sku: part.sku, name: part.name },
    });
    await route.fulfill({ json: order() });
  });
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/items/item-new`), async (route) => {
    const body = route.request().postDataJSON() as { unitCost?: number };
    patches.push(body);
    if (body.unitCost !== undefined) lines[0].unit_cost = body.unitCost;
    await route.fulfill({ json: order() });
  });
  await page.route(AutoCorePage.apiRouteMatcher("/api/vendors"), ok(() => createMockListResponse([vendor])));
  await page.route(AutoCorePage.apiRouteMatcher("/api/inventory"), (route) =>
    route.fulfill({ json: createMockListResponse(route.request().url().includes("notVendorId") ? [] : [part]) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), ok(() => []));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/articles`), ok(() => []));
  await mockDeliveryTargets(page);
  await page.route(AutoCorePage.apiRouteMatcher("/api/inventory/locations"), ok(() => []));
  await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), ok(() => []));
  await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), ok(() => []));
  return { posts, patches };
}

for (const viewport of [
  { name: "375", width: 375, height: 812 },
  { name: "1280", width: 1280, height: 720 },
] as const) {
  test(`AUT-2327: WHEN a part without any purchase price is quick-added THEN the line is created unpriced, marked "EK fehlt", the send dialog warns and the price can be added (${viewport.name})`, async ({
    page,
  }, testInfo) => {
    const flowErrors = trackFlowErrors(page);
    const calls = await mockOrderWithoutCostPart(page);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await new AutoCorePage(page, DE_FINANCE.purchaseOrders.list.create).navigate(`/purchase-orders/${PO_ID}`);
    await expect(page.getByRole("heading", { name: "PO-2026-0007", exact: true })).toBeVisible();

    const search = page.getByPlaceholder(detail.searchPartsPlaceholder);
    await search.fill("OIL-1021");
    await expect(page.getByText(detail.unitCostMissing).first()).toBeVisible();
    if (viewport.width < 768) await expectNoPageScroll(page);
    await search.press("Enter");
    await page.getByPlaceholder(detail.qtyPlaceholder).press("Enter");

    const toast = page.locator('[data-sonner-toast][data-type="success"]').filter({ hasText: detail.toast.itemAdded });
    await expect(toast).toBeVisible();
    await expect(toast).toHaveAttribute("data-mounted", "true");
    expect(calls.posts).toHaveLength(1);
    expect(calls.posts[0].items[0]).not.toHaveProperty("unitCost");
    const costButton = page.getByRole("button", { name: new RegExp(`^${detail.editCost}: ${detail.unitCostMissing}`) });
    await expect(costButton).toBeVisible();
    await costButton.scrollIntoViewIfNeeded();
    await expect(page.getByTestId("po-line-total").first()).toHaveText("—");
    await expect(page.getByTestId("po-line-total").first()).not.toContainText("0,00");
    await expect(page.getByTestId("po-total-net")).toContainText("unvollständig");
    await expect(page.getByTestId("po-open-value")).toContainText("unvollständig");
    await expect(page.getByTestId("po-lines-without-cost")).toHaveText("1 Position ohne EK");
    await expect(page.getByTestId("po-total-net")).not.toContainText("0,00");
    await page.getByTestId("po-total-net").scrollIntoViewIfNeeded();
    await testInfo.attach(`po-totals-incomplete-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
    const markSentHint = page.getByTestId("po-missing-cost-markSent");
    await expect(markSentHint).toContainText("1 Position ohne EK");
    await markSentHint.scrollIntoViewIfNeeded();
    await testInfo.attach(`po-mark-sent-cost-missing-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
    await testInfo.attach(`po-line-cost-missing-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });

    await page.getByRole("button", { name: DE_FINANCE.actions.send }).click();
    await expect(page.getByTestId("po-missing-cost-send")).toContainText("1 Position ohne EK");
    await testInfo.attach(`po-send-dialog-cost-missing-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await chooseOrderStep(page, "more", DE_FINANCE.actions.receiveGoods);
    await expect(page.getByTestId("po-missing-cost-receive")).toContainText("1 Position ohne EK");
    await testInfo.attach(`po-receive-dialog-cost-missing-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await costButton.click();
    await page.getByRole("textbox", { name: detail.editCost }).fill("17,50");
    await page.getByRole("textbox", { name: detail.editCost }).press("Enter");
    await expect(page.getByRole("button", { name: new RegExp(`^${detail.editCost}:.*17,50`) })).toBeVisible();
    await expect(page.getByTestId("po-line-total").first()).toContainText("17,50");
    await expect(page.getByTestId("po-total-net")).toContainText("17,50");
    await expect(page.getByTestId("po-missing-cost-markSent")).toHaveCount(0);
    expect(calls.patches).toEqual([{ unitCost: 17.5 }]);

    await page.getByRole("button", { name: DE_FINANCE.actions.send }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByTestId("po-missing-cost-send")).toHaveCount(0);
    await testInfo.attach(`po-send-dialog-cost-set-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
    expect(flowErrors.consoleErrors).toEqual([]);
    expect(flowErrors.failedResponses).toEqual([]);
  });
}
