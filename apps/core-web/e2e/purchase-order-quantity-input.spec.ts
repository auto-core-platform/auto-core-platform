import { test, expect, type Page, type Route, type TestInfo } from "@playwright/test";
import { DE_FINANCE } from "./helpers/de-finance";
import { collectFlowErrors } from "./helpers/flow-errors";
import { AutoCorePage } from "./pom/AutoCorePage";
import { mockScopeContextHandshake } from "./utils/scope-context-handshake";
import { mockDeliveryTargets } from "./utils/mock-delivery-targets";
import { expectNoPageScroll, pageOverflow } from "./utils/phone-layout";
import {
  createMockInventoryItem,
  createMockListResponse,
  createMockPurchaseOrder,
  createMockStorageLocation,
  createMockVendor,
} from "./utils/mock-factories";
import { RecordPagePOM } from "./pom/RecordPagePOM";

const PO_ID = "po-aut-3285";
const VENDOR_ID = "vendor-aut-3285";
const detail = DE_FINANCE.purchaseOrders.detail;

type Line = { id: string; quantity: number; quantity_received: number; [key: string]: unknown };

const line = (over: Partial<Line> = {}): Line => ({
  id: "item-1",
  catalog_item_id: "cat-1",
  quantity: 2000,
  quantity_received: 0,
  quantity_over_accepted: 0,
  quantity_rejected: 0,
  unit_cost: "0.50",
  catalog_item: { sku: "CLIP-1", name: "Halteclip", unit: "pcs" },
  ...over,
});

const json = (body: () => unknown) => (route: Route) =>
  route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body()) });

test.beforeEach(async ({ page }) => mockDeliveryTargets(page));

/** Stateful mock order: every write is recorded and applied, so the page shows what was booked. */
async function openOrder(page: Page, items: Line[], status: "DRAFT" | "SENT") {
  const errors = collectFlowErrors(page);
  const vendor = createMockVendor({ id: VENDOR_ID, name: "Nordteile" });
  const order = createMockPurchaseOrder({ id: PO_ID, status, vendor_id: VENDOR_ID, vendor, items: items as never });
  const lines = () => order.items as unknown as Line[];
  const added: number[] = [];
  const patched: number[] = [];
  const received: number[] = [];
  const part = createMockInventoryItem({ id: "cat-2", sku: "OIL-2", name: "Motoröl", cost_price: 4 });

  await mockScopeContextHandshake(page);
  await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), json(() => []));
  await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), json(() => []));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}`), json(() => order));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/receipts`), json(() => []));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/items`), async (route) => {
    const [sent] = route.request().postDataJSON().items;
    added.push(sent.quantity);
    order.items = [...lines(), line({ id: "item-2", catalog_item_id: "cat-2", quantity: sent.quantity, catalog_item: { sku: "OIL-2", name: "Motoröl", unit: "l" } })] as never;
    await json(() => order)(route);
  });
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/items/item-1`), async (route) => {
    const { quantity } = route.request().postDataJSON();
    patched.push(quantity);
    order.items = [{ ...lines()[0], quantity }] as never;
    await json(() => order)(route);
  });
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/receive`), async (route) => {
    const [sent] = route.request().postDataJSON().items;
    received.push(sent.quantity);
    order.status = "PARTIAL";
    order.items = [{ ...lines()[0], quantity_received: sent.quantity }] as never;
    await json(() => order)(route);
  });
  await page.route(AutoCorePage.apiRouteMatcher("/api/vendors"), json(() => createMockListResponse([vendor])));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), json(() => []));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/articles`), json(() => []));
  // The second search (other brands) finds nothing.
  await page.route(AutoCorePage.apiRouteMatcher("/api/inventory"), (route) => {
    const parts = route.request().url().includes("notVendorId") ? [] : [{ ...part, unit: currentUnit }];
    return json(() => createMockListResponse(parts))(route);
  });
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/inventory/locations"),
    json(() => [createMockStorageLocation({ id: "wh-parts", code: "WH-VIE-01", name: "Teilelager", type: "warehouse" })]),
  );
  let currentUnit = "pcs";
  await page.goto(`/purchase-orders/${PO_ID}`);
  return {
    errors,
    added,
    patched,
    received,
    useUnit: (unit: string) => {
      currentUnit = unit;
    },
  };
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: "image/png" });
}

async function stagePart(page: Page) {
  const search = page.getByPlaceholder(detail.searchPartsPlaceholder);
  await search.fill("OIL");
  await page.getByRole("option", { name: /OIL-2/ }).click();
  return page.getByPlaceholder(detail.qtyPlaceholder);
}

for (const viewport of [
  { width: 1280, height: 900 },
  { width: 375, height: 812 },
]) {
  const suffix = `de-${viewport.width}`;

  test.describe(`AUT-3285 quantities in German notation (${suffix})`, () => {
    test.use({ viewport });

    for (const [typed, booked, shown, slug] of [
      ["1.000", 1000, "1.000", "thousand"],
      ["10,0", 10, "10", "ten"],
    ] as const) {
      test(`WHEN ${typed} is entered in quick add THEN ${booked} is ordered`, async ({ page }, testInfo) => {
        const flow = await openOrder(page, [line()], "DRAFT");
        const quantity = await stagePart(page);
        await quantity.fill(typed);
        await quantity.press("Enter");
        await expect.poll(() => flow.added).toEqual([booked]);
        const cell = page.getByRole("button", { name: shown, exact: true });
        await cell.scrollIntoViewIfNeeded();
        await expect(cell).toBeVisible();
        // A toast is on screen here, so only the page itself is measured.
        expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
        await attach(page, testInfo, `po-quantity-quick-add-${slug}-${suffix}`);
        expect(flow.errors).toEqual([]);
      });
    }

    test("WHEN 2,5 is entered in quick add for a piece part THEN a message shows at the field and nothing is added", async ({ page }, testInfo) => {
      const flow = await openOrder(page, [line()], "DRAFT");
      const quantity = await stagePart(page);
      await quantity.fill("2,5");
      await quantity.press("Enter");
      await expect(quantity).toHaveAccessibleDescription(detail.quantityWholeOnly);
      await expect(quantity).toHaveAttribute("aria-invalid", "true");
      await expectNoPageScroll(page);
      await attach(page, testInfo, `po-quantity-quick-add-fraction-refused-${suffix}`);
      expect(flow.added).toEqual([]);
      expect(flow.errors).toEqual([]);
    });

    for (const typed of ["2,5", "2.5"]) {
      test(`WHEN the keypad types ${typed} for a litre part THEN 2.5 is added`, async ({ page }, testInfo) => {
        const flow = await openOrder(page, [line()], "DRAFT");
        flow.useUnit("l");
        const quantity = await stagePart(page);
        await expect(quantity).toHaveAttribute("inputmode", "decimal");
        await quantity.fill("");
        await quantity.pressSequentially(typed);
        await quantity.press("Enter");
        await expect.poll(() => flow.added).toEqual([2.5]);
        const cell = page.getByRole("button", { name: "2,5", exact: true });
        await cell.scrollIntoViewIfNeeded();
        await expect(cell).toBeVisible();
        await attach(page, testInfo, `po-quantity-keypad-${typed.includes(",") ? "comma" : "dot"}-${suffix}`);
        expect(flow.errors).toEqual([]);
      });
    }

    test("WHEN 1.000 is entered in the line field THEN 1000 is saved and shown as 1.000", async ({ page }, testInfo) => {
      const flow = await openOrder(page, [line({ quantity: 5 })], "DRAFT");
      await page.getByRole("button", { name: "5", exact: true }).click();
      const input = page.getByRole("textbox", { name: "Menge CLIP-1" });
      await input.fill("2,5");
      await input.press("Enter");
      await expect(input).toHaveAccessibleDescription(detail.quantityWholeOnly);
      await input.scrollIntoViewIfNeeded();
      await attach(page, testInfo, `po-quantity-line-fraction-refused-${suffix}`);
      await input.fill("1.000");
      await input.press("Enter");
      await expect.poll(() => flow.patched).toEqual([1000]);
      const cell = page.getByRole("button", { name: "1.000", exact: true });
      await cell.scrollIntoViewIfNeeded();
      await expect(cell).toBeVisible();
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
      await attach(page, testInfo, `po-quantity-line-thousand-${suffix}`);
      expect(flow.errors).toEqual([]);
    });

    test("WHEN 1.000 is received THEN 1000 is booked and ordered, received and rest are grouped", async ({ page }, testInfo) => {
      const flow = await openOrder(page, [line({ quantity: 2500 })], "SENT");
      await new RecordPagePOM(page).run("purchaseOrder.receive");
      const dialog = page.getByRole("dialog");
      const input = dialog.getByRole("textbox", { name: /^Empfangsmenge/ });
      await expect(dialog.getByText("2.500", { exact: true })).toBeVisible();
      await input.fill("1.000");
      await attach(page, testInfo, `po-quantity-receive-entry-${suffix}`);
      await dialog.getByRole("button", { name: DE_FINANCE.actions.confirmReceipt }).click();
      await expect.poll(() => flow.received).toEqual([1000]);
      await expect(dialog).toBeHidden();
      for (const figure of ["2.500", "1.000", "1.500"]) {
        const cell = page.getByText(figure, { exact: true }).first();
        await cell.scrollIntoViewIfNeeded();
        await expect(cell).toBeVisible();
      }
      // A toast is on screen here, so only the page itself is measured.
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
      await attach(page, testInfo, `po-quantity-received-figures-${suffix}`);
      expect(flow.errors).toEqual([]);
    });

    test("WHEN 2,5 is received for a piece part THEN the field says why and confirm stays blocked", async ({ page }, testInfo) => {
      const flow = await openOrder(page, [line()], "SENT");
      await new RecordPagePOM(page).run("purchaseOrder.receive");
      const dialog = page.getByRole("dialog");
      const input = dialog.getByRole("textbox", { name: /^Empfangsmenge/ });
      await input.fill("2,5");
      await expect(input).toHaveAccessibleDescription(detail.quantityWholeOnly);
      await expect(dialog.getByRole("button", { name: DE_FINANCE.actions.confirmReceipt })).toBeDisabled();
      await expect(dialog.getByTestId("disabled-reason")).toHaveText(detail.receiveDialog.quantityCheck);
      await expectNoPageScroll(page);
      await attach(page, testInfo, `po-quantity-receive-fraction-refused-${suffix}`);
      expect(flow.received).toEqual([]);
      expect(flow.errors).toEqual([]);
    });
  });
}
