import { test, expect } from "@playwright/test";
import { DE_FINANCE } from "./helpers/de-finance";
import { AutoCorePage } from "./pom/AutoCorePage";
import { createMockPurchaseOrder, createMockVendor, createMockListResponse } from "./utils/mock-factories";

const PO_ID = "po-receive-all";
const VENDOR_ID = "vendor-receive-all";
const D = DE_FINANCE.purchaseOrders.detail.receiveDialog;

function line(id: string, sku: string, quantity: number, received: number) {
  return {
    id,
    catalog_item_id: `cat-${id}`,
    quantity,
    quantity_received: received,
    unit_cost: 10,
    catalog_item: { sku, name: `Teil ${sku}` },
  };
}

async function openDialog(page: import("@playwright/test").Page, receiveBodies: unknown[]) {
  const vendor = createMockVendor({ id: VENDOR_ID, name: "Nordstern Ersatzteile GmbH" });
  const po = createMockPurchaseOrder({
    id: PO_ID,
    order_number: "PO-2026-0003",
    status: "PARTIAL",
    vendor_id: VENDOR_ID,
    vendor,
    items: [line("i1", "SKU-1", 10, 4), line("i2", "SKU-2", 5, 0), line("i3", "SKU-3", 3, 3)],
  });
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}`), (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(po) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/receive`), (route) => {
    receiveBodies.push(route.request().postDataJSON());
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(po) });
  });
  await page.route(AutoCorePage.apiRouteMatcher("/api/vendors"), (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(createMockListResponse([vendor])) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) }),
  );
  const corePage = new AutoCorePage(page, DE_FINANCE.purchaseOrders.list.create);
  await corePage.navigate(`/purchase-orders/${PO_ID}`);
  await page.getByRole("button", { name: DE_FINANCE.actions.receiveGoods }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  return dialog;
}

test.describe("AUT-1562: receive goods dialog", () => {
  test.use({ viewport: { width: 768, height: 1024 } });

  test("WHEN no quantity is entered THEN confirm is disabled and the hint explains why (de-768)", async ({ page }, testInfo) => {
    const dialog = await openDialog(page, []);
    await expect(dialog.getByRole("button", { name: DE_FINANCE.actions.confirmReceipt })).toBeDisabled();
    await expect(dialog.getByText(D.quantityRequired)).toBeVisible();
    await testInfo.attach("po-receive-no-quantity-disabled-de-768", { body: await page.screenshot(), contentType: "image/png" });
  });

  test("WHEN Alles erhalten is clicked THEN every open remainder is filled and receipt posts them (de-768)", async ({ page }, testInfo) => {
    const bodies: Array<{ items: Array<{ itemId: string; quantity: number }> }> = [];
    const dialog = await openDialog(page, bodies);
    await dialog.getByRole("button", { name: D.receiveAll }).click();
    const inputs = dialog.getByRole("spinbutton");
    await expect(inputs).toHaveCount(2);
    await expect(inputs.nth(0)).toHaveValue("6");
    await expect(inputs.nth(1)).toHaveValue("5");
    await expect(dialog.getByText(D.quantityRequired)).toBeHidden();
    await testInfo.attach("po-receive-all-filled-de-768", { body: await page.screenshot(), contentType: "image/png" });
    await dialog.getByRole("button", { name: DE_FINANCE.actions.confirmReceipt }).click();
    await expect(page.getByText(DE_FINANCE.purchaseOrders.detail.toast.received)).toBeVisible();
    expect(bodies[0].items).toEqual([
      { itemId: "i1", quantity: 6 },
      { itemId: "i2", quantity: 5 },
    ]);
  });

  test("WHEN Rest übernehmen is clicked on one row THEN only that row is filled and touch targets are 44px (de-768)", async ({ page }, testInfo) => {
    const dialog = await openDialog(page, []);
    await dialog.getByRole("button", { name: D.takeRest }).nth(1).click();
    const inputs = dialog.getByRole("spinbutton");
    await expect(inputs.nth(0)).toHaveValue("");
    await expect(inputs.nth(1)).toHaveValue("5");
    for (const target of [
      inputs.nth(0),
      dialog.getByRole("button", { name: D.takeRest }).first(),
      dialog.getByRole("button", { name: D.receiveAll }),
      dialog.getByRole("button", { name: DE_FINANCE.actions.confirmReceipt }),
      dialog.getByRole("button", { name: DE_FINANCE.actions.cancel }),
    ]) {
      expect((await target.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    await testInfo.attach("po-receive-rest-one-row-de-768", { body: await page.screenshot(), contentType: "image/png" });
  });
});
