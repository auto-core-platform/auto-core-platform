import { expect, test } from "./fixtures/test";
import deFinance from "../../../locales/de/finance.json" with { type: "json" };
import { AutoCorePage } from "./pom/AutoCorePage";
import {
  createMockListResponse,
  createMockPurchaseOrder,
  createMockVendor,
} from "./utils/mock-factories";
import { ensureDefaultScopeContextHandshake } from "./utils/scope-context-handshake";
import { expectNoPageScroll } from "./utils/phone-layout";

/** AUT-4581: the supplier names another part number than the one ordered. */
const texts = deFinance.purchaseOrders.replacement;
const PO_ID = "po-replace-1";
const VENDOR_ID = "vendor-replace-1";

test("AUT-4581: WHEN a successor is known THEN the dialog proposes it on a phone", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const vendor = createMockVendor({ id: VENDOR_ID, name: "Nordstern Ersatzteile GmbH" });
  const order = createMockPurchaseOrder({
    id: PO_ID,
    order_number: "PO-2026-0042",
    status: "SENT",
    vendor_id: VENDOR_ID,
    vendor,
    items: [
      {
        id: "item-1",
        catalog_item_id: "cat-a",
        quantity: 2,
        quantity_received: 0,
        unit_cost: 15,
        catalog_item: { sku: "BB-1000", name: "Bremsbelagsatz" },
      },
    ],
  });
  const successor = { catalogItemId: "cat-b", sku: "BB-2000", name: "Bremsbelagsatz neu", retailPrice: "95.00" };

  await ensureDefaultScopeContextHandshake(page);
  const mocks: [string, unknown][] = [
    [`/api/purchase-orders/${PO_ID}`, order],
    [`/api/purchase-orders/${PO_ID}/receipts`, []],
    [`/api/purchase-orders/${PO_ID}/history`, { data: [], nextCursor: null }],
    [
      `/api/purchase-orders/${PO_ID}/items/item-1/replacement-preview`,
      { openQuantity: 2, replacedQuantity: 0, successor, match: null, customer: null },
    ],
    ["/api/vendors", createMockListResponse([vendor])],
    ["/api/inventory", createMockListResponse([])],
    [`/api/vendors/${VENDOR_ID}/unbilled-receipts`, []],
    ["/api/me/sites", []],
    ["/api/saved-views", []],
  ];
  for (const [path, json] of mocks) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json }));
  }

  await page.goto(`/purchase-orders/${PO_ID}`);
  await page.getByRole("button", { name: `${texts.title} BB-1000` }).click();

  const dialog = page.getByRole("dialog", { name: texts.title });
  await expect(dialog.getByRole("button", { name: texts.apply.replace("{{sku}}", "BB-2000") })).toBeInViewport();
  await expect(dialog.getByText(texts.reasons.numberRequired)).toBeVisible();
  await expectNoPageScroll(page);
  await testInfo.attach("po-replacement-dialog-de-375", { body: await page.screenshot(), contentType: "image/png" });
});
