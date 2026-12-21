import { expect, type Page } from "@playwright/test";
import { AutoCorePage } from "../pom/AutoCorePage";
import { createMockPurchaseOrder, createMockVendor, createMockListResponse } from "./mock-factories";

export const PO_MOCK_ID = "po-mock-1";
const VENDOR_ID = "vendor-mock-1";

type OrderStatus = "DRAFT" | "SENT" | "PARTIAL" | "COMPLETED";

/**
 * Mocks a purchase order detail with one line and the calls around it. Item PATCHes are recorded in `writes` and,
 * unless `patchStatus` is >= 400, applied to the served order (so a refetch shows the saved cost).
 */
export async function mockPurchaseOrder(
  page: Page,
  opts: {
    status: OrderStatus;
    orderNumber?: string;
    quantityReceived?: number;
    unitCost?: number;
    patchStatus?: number;
    vendorActive?: boolean;
  },
) {
  const vendor = {
    ...createMockVendor({ id: VENDOR_ID, name: "Nordstern Ersatzteile GmbH" }),
    ...(opts.vendorActive === undefined ? {} : { is_active: opts.vendorActive }),
  };
  const order = createMockPurchaseOrder({
    id: PO_MOCK_ID,
    order_number: opts.orderNumber ?? "PO-2026-0004",
    status: opts.status,
    vendor_id: VENDOR_ID,
    vendor,
    items: [
      {
        id: "item-1",
        catalog_item_id: "cat-1",
        quantity: 12,
        quantity_received: opts.quantityReceived ?? 0,
        unit_cost: opts.unitCost ?? 15.0,
        catalog_item: { sku: "OF-1007-MAH", name: "Oelfilter" },
      },
    ],
  });
  const writes: unknown[] = [];
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_MOCK_ID}`), (route) => {
    if (route.request().method() !== "GET") writes.push(route.request().method());
    return route.fulfill({ json: order });
  });
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_MOCK_ID}/receipts`), (route) =>
    route.fulfill({ json: [] }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_MOCK_ID}/items/item-1`), async (route) => {
    const body = JSON.parse(route.request().postData() || "{}") as { unitCost?: number; quantity?: number };
    writes.push(body);
    if (opts.patchStatus && opts.patchStatus >= 400) {
      await route.fulfill({ status: opts.patchStatus, json: { message: "locked" } });
      return;
    }
    if (body.unitCost !== undefined) Object.assign(order.items[0], { unit_cost: body.unitCost });
    if (body.quantity !== undefined) Object.assign(order.items[0], { quantity: body.quantity });
    await route.fulfill({ json: order });
  });
  await page.route(AutoCorePage.apiRouteMatcher("/api/vendors"), (route) =>
    route.fulfill({ json: createMockListResponse([vendor]) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher("/api/inventory"), (route) =>
    route.fulfill({ json: createMockListResponse([]) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), (route) =>
    route.fulfill({ json: [] }),
  );
  return writes;
}

export async function openPurchaseOrder(page: Page, createLabel: string, orderNumber: string) {
  await new AutoCorePage(page, createLabel).navigate(`/purchase-orders/${PO_MOCK_ID}`);
  await expect(page.getByRole("heading", { name: orderNumber, exact: true })).toBeVisible();
}
