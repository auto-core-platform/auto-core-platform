import { test, expect, type Page } from "@playwright/test";
import { DE_FINANCE } from "./helpers/de-finance";
import { AutoCorePage } from "./pom/AutoCorePage";
import { expectNoPageScroll } from "./utils/phone-layout";
import rolePermissions from "../src/access/role-permissions.generated.json" with { type: "json" };
import { createMockPurchaseOrder, createMockVendor, createMockListResponse } from "./utils/mock-factories";
import { RecordPagePOM } from "./pom/RecordPagePOM";

/** AUT-2644: receive dialog names its target, fills the phone and scrolls; the order line links the part. */
const PO_ID = "po-target";
const VENDOR_ID = "vendor-target";
const LONG_SKU = "BRK-PAD-FRONT-2041-XL";
const ONE_WAREHOUSE = [{ id: "wh-1", code: "WH-1", name: "Teilelager", type: "warehouse" }];
const TWO_WAREHOUSES = [...ONE_WAREHOUSE, { id: "wh-2", code: "WH-2", name: "Zentrallager", type: "warehouse" }];

function line(id: string, sku: string) {
  return {
    id,
    catalog_item_id: `cat-${id}`,
    quantity: 4,
    quantity_received: 1,
    unit_cost: 10,
    catalog_item: { sku, name: `Teil ${sku}` },
  };
}

async function openOrder(page: Page, locations: unknown[], withoutStockAccess = false, items: unknown[] = [line("i1", LONG_SKU), line("i2", "SKU-2")]) {
  if (withoutStockAccess) {
    const permissions = rolePermissions.ADMIN.filter((id) => id !== "catalog.read");
    await page.addInitScript((value) => window.localStorage.setItem("e2e-permissions-override", value), JSON.stringify(permissions));
  }
  const vendor = createMockVendor({ id: VENDOR_ID, name: "Nordstern Ersatzteile GmbH" });
  const po = createMockPurchaseOrder({
    id: PO_ID,
    order_number: "PO-2026-0016",
    status: "PARTIAL",
    vendor_id: VENDOR_ID,
    vendor,
    items,
  });
  const json = (body: unknown) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}`), (route) => route.fulfill(json(po)));
  await page.route(AutoCorePage.apiRouteMatcher("/api/vendors"), (route) => route.fulfill(json(createMockListResponse([vendor]))));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), (route) => route.fulfill(json([])));
  await page.route(AutoCorePage.apiRouteMatcher("/api/inventory/locations"), (route) => route.fulfill(json(locations)));
  await new AutoCorePage(page, DE_FINANCE.purchaseOrders.list.create).navigate(`/purchase-orders/${PO_ID}`);
}

async function openDialog(page: Page, locations: unknown[]) {
  await openOrder(page, locations);
  await new RecordPagePOM(page).run("purchaseOrder.receive");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  return dialog;
}

for (const { width, height } of [
  { width: 1280, height: 900 },
  { width: 375, height: 640 },
]) {
  test.describe(`AUT-2644: Wareneingang Ziel und Bestellzeile (de-${width})`, () => {
    test.use({ viewport: { width, height } });

    test("WHEN one warehouse exists THEN every line says → and the warehouse name", async ({ page }, testInfo) => {
      const dialog = await openDialog(page, ONE_WAREHOUSE);
      const targets = dialog.getByTestId("receive-target");
      await expect(targets).toHaveCount(2);
      for (const target of await targets.all()) await expect(target).toHaveText("→ Teilelager");
      await testInfo.attach(`po-receive-target-one-warehouse-de-${width}`, { body: await page.screenshot(), contentType: "image/png" });
    });

    test("WHEN several warehouses exist and none is chosen THEN lines say → Lager wählen, then the chosen name", async ({ page }, testInfo) => {
      const dialog = await openDialog(page, [...TWO_WAREHOUSES, { id: "wh-3", code: "WH-3", name: "Hauptlager", type: "warehouse" }]);
      await expect(dialog.getByTestId("receive-target").first()).toHaveText("→ Lager wählen");
      await testInfo.attach(`po-receive-target-choose-de-${width}`, { body: await page.screenshot(), contentType: "image/png" });
      await dialog.getByRole("combobox").click();
      await page.getByRole("option", { name: /WH-2/ }).click();
      await expect(dialog.getByTestId("receive-target").first()).toHaveText("→ Zentrallager");
      await testInfo.attach(`po-receive-target-chosen-de-${width}`, { body: await page.screenshot(), contentType: "image/png" });
    });

    test("WHEN the dialog is open THEN the SKU stays on one line and the dialog gives its parts no link", async ({ page }, testInfo) => {
      const dialog = await openDialog(page, ONE_WAREHOUSE);
      const sku = dialog.getByText(LONG_SKU, { exact: true });
      await expect(sku).toHaveCSS("white-space", "nowrap");
      const box = await sku.boundingBox();
      expect(box?.height ?? 0).toBeLessThan(30);
      await expect(dialog.getByRole("link", { name: LONG_SKU })).toHaveCount(0);
      await expectNoPageScroll(page);
      await testInfo.attach(`po-receive-sku-nowrap-de-${width}`, { body: await page.screenshot(), contentType: "image/png" });
    });

    test("WHEN the dialog is open THEN all content is reachable by scrolling and the footer covers no field", async ({ page }, testInfo) => {
      const dialog = await openDialog(page, ONE_WAREHOUSE);
      if (width < 640) {
        await expect(dialog.getByTestId("receive-line-cards")).toBeVisible();
        const box = await dialog.boundingBox();
        expect(box?.width).toBe(width);
        expect(box?.height).toBe(height);
      }
      const receivedOn = dialog.getByLabel("Lieferdatum");
      await receivedOn.scrollIntoViewIfNeeded();
      const confirm = dialog.getByRole("button", { name: DE_FINANCE.actions.confirmReceipt });
      await expect(confirm).toBeInViewport();
      const fieldBox = await receivedOn.boundingBox();
      const confirmBox = await confirm.boundingBox();
      expect((fieldBox?.y ?? 0) + (fieldBox?.height ?? 0)).toBeLessThanOrEqual((confirmBox?.y ?? 0) + 1);
      await expect(receivedOn).toBeInViewport({ ratio: 1 });
      await testInfo.attach(`po-receive-scroll-footer-de-${width}`, { body: await page.screenshot(), contentType: "image/png" });
    });

    test("WHEN a member with stock access opens the order THEN the SKU of the line links the part", async ({ page }, testInfo) => {
      await openOrder(page, ONE_WAREHOUSE);
      const link = page.getByTestId("po-line-sku-link").first();
      await expect(link).toHaveAttribute("href", "/inventory/cat-i1");
      await expect(link).toHaveText(LONG_SKU);
      await link.scrollIntoViewIfNeeded();
      await testInfo.attach(`po-line-sku-link-de-${width}`, { body: await page.screenshot(), contentType: "image/png" });
    });

    test("WHEN a member without stock access opens the order THEN the SKU is never a link", async ({ page }, testInfo) => {
      await openOrder(page, ONE_WAREHOUSE, true);
      await expect(page.getByText(LONG_SKU, { exact: true }).first()).toBeVisible();
      await expect(page.getByTestId("po-line-sku-link")).toHaveCount(0);
      await page.getByText(LONG_SKU, { exact: true }).first().scrollIntoViewIfNeeded();
      await testInfo.attach(`po-line-sku-no-link-de-${width}`, { body: await page.screenshot(), contentType: "image/png" });
    });
  });
}

test.describe("AUT-4512: Etikett für bestellte Kundenteile (de-375)", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("WHEN the goods of a customer are printed THEN only the label with customer and order number is on the sheet", async ({ page }, testInfo) => {
    const sales_link = {
      salesOrderId: "so-1",
      salesOrderNumber: "SO-2026-0007",
      customerName: "Erika Musterfrau",
      lineCancelled: false,
      decision: null,
    };
    await openOrder(page, ONE_WAREHOUSE, false, [{ ...line("i1", "WB-1"), sales_link }]);
    await expect(page.getByTestId("pickup-labels")).toBeVisible();

    await page.emulateMedia({ media: "print" });

    const label = page.locator(".pickup-label-sheet .pickup-label");
    await expect(label).toBeVisible();
    await expect(label).toContainText("Erika Musterfrau");
    await expect(label).toContainText("SO-2026-0007");
    await expect(page.getByTestId("pickup-labels")).toBeHidden();
    await testInfo.attach("counter-pickup-label-print-de-375", { body: await page.screenshot(), contentType: "image/png" });
  });
});

const json = (body: unknown) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });

const targets = {
  warehouses: [{ warehouseId: "wh-1", generalBinCode: "WH-1-GEN" }],
  bins: [{ catalogItemId: "cat-i25", warehouseId: "wh-1", locationId: "bin-a", code: "A-01-03" }],
};

test.describe("AUT-3300: Wareneingang mit Scanner (de-375)", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("WHEN a part far down the order is scanned twice THEN its line is in view with 2 and the cursor stays in the scan field", async ({ page }, testInfo) => {
    await page.route(AutoCorePage.apiRouteMatcher("/api/purchase-deliveries/targets"), (route) => route.fulfill(json(targets)));
    const items = Array.from({ length: 30 }, (_, i) => line(`i${i + 1}`, `SKU-${i + 1}`));
    await openOrder(page, ONE_WAREHOUSE, false, items);
    await new RecordPagePOM(page).run("purchaseOrder.receive");
    const dialog = page.getByRole("dialog");
    const field = dialog.getByRole("textbox", { name: DE_FINANCE.purchaseOrders.detail.receiveDialog.scanLabel });
    await expect(field).toBeFocused();

    // A hand scanner types the code and sends Enter.
    for (let i = 0; i < 2; i += 1) {
      await page.keyboard.type("SKU-25");
      await page.keyboard.press("Enter");
    }

    const row = dialog.locator("#receive-line-i25");
    await expect(row).toBeInViewport();
    await expect(row.getByRole("textbox", { name: "Empfangsmenge SKU-25" })).toHaveValue("2");
    await expect(row.getByTestId("receive-target")).toContainText("A-01-03");
    await expect(field).toBeFocused();
    await expect(field).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByTestId("receive-scan-message")).toBeInViewport({ ratio: 1 });
    await expectNoPageScroll(page);
    await testInfo.attach("po-receive-scan-row-de-375", { body: await page.screenshot(), contentType: "image/png" });
  });
});

test.describe("AUT-3300: Lieferung einbuchen (de-375)", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("WHEN a supplier is chosen from the order list THEN the lines of all orders are ready to scan", async ({ page }, testInfo) => {
    const order = (id: string, number: string, sku: string) => ({
      ...createMockPurchaseOrder({ id, order_number: number, status: "SENT", vendor_id: VENDOR_ID, items: [line(`${id}-l`, sku)] }),
    });
    await page.route(AutoCorePage.apiRouteMatcher("/api/purchase-orders"), (route) => route.fulfill(json(createMockListResponse([]))));
    await page.route(AutoCorePage.apiRouteMatcher("/api/inventory/locations"), (route) => route.fulfill(json(ONE_WAREHOUSE)));
    await page.route(AutoCorePage.apiRouteMatcher("/api/purchase-deliveries/vendors"), (route) =>
      route.fulfill(json([{ id: VENDOR_ID, name: "Nordstern Ersatzteile GmbH", openOrders: 2 }])),
    );
    await page.route(AutoCorePage.apiRouteMatcher("/api/purchase-deliveries/open"), (route) =>
      route.fulfill(json({ orders: [order("po-a", "PO-2026-0016", "SKU-1"), order("po-b", "PO-2026-0017", LONG_SKU)], targets })),
    );

    await new AutoCorePage(page, DE_FINANCE.purchaseOrders.list.create).navigate("/purchase-orders");
    await page.getByRole("link", { name: DE_FINANCE.purchaseOrders.incoming.title }).click();
    await page.getByRole("combobox").click();
    await page.getByRole("option", { name: /Nordstern/ }).click();

    await expect(page.getByRole("textbox", { name: DE_FINANCE.purchaseOrders.detail.receiveDialog.scanLabel })).toBeFocused();
    await expect(page.getByTestId("receive-line-cards").getByRole("listitem")).toHaveCount(2);
    await expectNoPageScroll(page);
    await testInfo.attach("po-delivery-page-de-375", { body: await page.screenshot(), contentType: "image/png" });
  });
});
