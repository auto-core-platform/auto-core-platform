import { test, expect } from "@playwright/test";
import { DE_FINANCE } from "./helpers/de-finance";
import { trackFlowErrors } from "./helpers/flow-errors";
import { AutoCorePage } from "./pom/AutoCorePage";
import { expectNoPageScroll } from "./utils/phone-layout";
import { createMockPurchaseOrder, createMockVendor, createMockListResponse } from "./utils/mock-factories";
import { RecordPagePOM } from "./pom/RecordPagePOM";

const PO_ID = "po-receive-all";
const VENDOR_ID = "vendor-receive-all";
const D = DE_FINANCE.purchaseOrders.detail.receiveDialog;

function line(id: string, sku: string, quantity: number, received: number, unit = "pcs") {
  return {
    id,
    catalog_item_id: `cat-${id}`,
    quantity,
    quantity_received: received,
    unit_cost: 10,
    catalog_item: { sku, name: `Teil ${sku}`, unit },
  };
}

async function openDialog(page: import("@playwright/test").Page, receiveBodies: unknown[], locations: unknown[] = []) {
  const vendor = createMockVendor({ id: VENDOR_ID, name: "Nordstern Ersatzteile GmbH" });
  const po = createMockPurchaseOrder({
    id: PO_ID,
    order_number: "PO-2026-0003",
    status: "PARTIAL",
    vendor_id: VENDOR_ID,
    vendor,
    items: [line("i1", "SKU-1", 10, 4), line("i2", "SKU-2", 2.5, 1.2, "l"), line("i3", "SKU-3", 3, 3)],
  });
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}`), (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(po) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/receive`), (route) => {
    receiveBodies.push(route.request().postDataJSON());
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(po) });
  });
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/receipts`), (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/vendors"), (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(createMockListResponse([vendor])) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/inventory/locations"), (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(locations) }),
  );
  const corePage = new AutoCorePage(page, DE_FINANCE.purchaseOrders.list.create);
  await corePage.navigate(`/purchase-orders/${PO_ID}`);
  await new RecordPagePOM(page).run("purchaseOrder.receive");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  return dialog;
}

const VIEWPORTS = [
  { width: 1280, height: 900 },
  { width: 768, height: 1024 },
  { width: 375, height: 812 },
];

for (const { width, height } of VIEWPORTS) {
  test.describe(`AUT-1562: receive goods dialog (de-${width})`, () => {
    test.use({ viewport: { width, height } });

    async function expectTouchTargets(dialog: import("@playwright/test").Locator) {
      for (const target of [
        dialog.getByRole("textbox", { name: /^Empfangsmenge/ }).first(),
        dialog.getByRole("button", { name: D.takeRest }).first(),
        dialog.getByRole("button", { name: D.receiveAll }),
        dialog.getByRole("button", { name: DE_FINANCE.actions.confirmReceipt }),
        dialog.getByRole("button", { name: DE_FINANCE.actions.cancel }),
      ]) {
        await target.scrollIntoViewIfNeeded();
        expect((await target.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
    }

    test("WHEN no quantity is entered THEN confirm is disabled and the hint explains why", async ({ page }, testInfo) => {
      const dialog = await openDialog(page, []);
      const confirm = dialog.getByRole("button", { name: DE_FINANCE.actions.confirmReceipt });
      await expect(confirm).toBeDisabled();
      await expect(dialog.getByTestId("disabled-reason")).toHaveText(D.quantityRequired);
      await expect(confirm).not.toHaveAttribute("title");
      await expect(confirm).toHaveAttribute("aria-describedby", /.+/);
      await testInfo.attach(`po-receive-no-quantity-disabled-de-${width}`, { body: await page.screenshot(), contentType: "image/png" });
    });

    test("WHEN no target warehouse is chosen THEN Ziellager is starred and the reason sits under Bestätigen; repeated texts appear once", async ({ page }, testInfo) => {
      const dialog = await openDialog(page, [], [
        { id: "wh-1", code: "WH-1", name: "Teilelager", type: "warehouse" },
        { id: "wh-2", code: "WH-2", name: "Hauptlager", type: "warehouse" },
      ]);
      await expect(dialog.locator("label[for=receive-warehouse]")).toHaveClass(/after:content/);
      await expect(dialog.getByRole("combobox")).toHaveAttribute("aria-required", "true");
      await dialog.getByRole("textbox", { name: /^Empfangsmenge/ }).first().fill("1");
      const confirm = dialog.getByRole("button", { name: DE_FINANCE.actions.confirmReceipt });
      await expect(confirm).toBeDisabled();
      await expect(dialog.getByTestId("disabled-reason")).toHaveText(D.warehouseRequired);
      await expect(dialog.getByTestId("receive-target").first()).toHaveText("→ Lager wählen");
      if (width >= 640) await expect(dialog.locator("thead").getByText(D.takeRest, { exact: true }).filter({ visible: true })).toHaveCount(1);
      await confirm.scrollIntoViewIfNeeded();
      await testInfo.attach(`po-receive-no-warehouse-disabled-de-${width}`, { body: await page.screenshot(), contentType: "image/png" });
    });

    test("WHEN a quantity is entered and no reason remains THEN no reason line is shown", async ({ page }, testInfo) => {
      const dialog = await openDialog(page, []);
      await dialog.getByRole("textbox", { name: /^Empfangsmenge/ }).first().fill("1");
      await expect(dialog.getByRole("button", { name: DE_FINANCE.actions.confirmReceipt })).toBeEnabled();
      await expect(dialog.getByTestId("disabled-reason")).toHaveCount(0);
      await testInfo.attach(`po-receive-enabled-no-reason-de-${width}`, { body: await page.screenshot(), contentType: "image/png" });
    });

    test("WHEN Alles erhalten is clicked THEN every open remainder is filled and receipt posts them", { tag: ['@golden-stock'] }, async ({ page }, testInfo) => {
      const flowErrors = trackFlowErrors(page);
      const bodies: Array<{ items: Array<{ itemId: string; quantity: number }> }> = [];
      const dialog = await openDialog(page, bodies);
      await dialog.getByRole("button", { name: D.receiveAll }).click();
      const inputs = dialog.getByRole("textbox", { name: /^Empfangsmenge/ });
      await expect(inputs).toHaveCount(2);
      await expect(inputs.nth(0)).toHaveValue("6");
      await expect(inputs.nth(1)).toHaveValue("1,3");
      await expect(dialog.getByText(D.quantityRequired)).toBeHidden();
      const confirm = dialog.getByRole("button", { name: DE_FINANCE.actions.confirmReceipt });
      await expect(confirm).toBeEnabled();
      await expectNoPageScroll(page);
      await testInfo.attach(`po-receive-all-filled-de-${width}`, { body: await page.screenshot(), contentType: "image/png" });
      await confirm.click();
      await expect(page.getByText(DE_FINANCE.purchaseOrders.detail.toast.received, { exact: true })).toBeVisible();
      expect(bodies[0].items).toEqual([
        { itemId: "i1", quantity: 6 },
        { itemId: "i2", quantity: 1.3 },
      ]);
      expect(flowErrors).toEqual({ consoleErrors: [], failedResponses: [] });
    });

    test("WHEN Rest übernehmen is clicked on one row THEN only that row is filled and touch targets are 44px", async ({ page }, testInfo) => {
      const dialog = await openDialog(page, []);
      await dialog.getByRole("button", { name: D.takeRest }).nth(1).click();
      const inputs = dialog.getByRole("textbox", { name: /^Empfangsmenge/ });
      await expect(inputs.nth(0)).toHaveValue("");
      await expect(inputs.nth(1)).toHaveValue("1,3");
      await expect(dialog.getByRole("button", { name: DE_FINANCE.actions.confirmReceipt })).toBeEnabled();
      await expectNoPageScroll(page);
      await expect(dialog.getByText("SKU-1", { exact: true })).toBeInViewport({ ratio: 1 });
      await expect(dialog.getByRole("button", { name: D.takeRest }).nth(1)).toBeInViewport({ ratio: 1 });
      await testInfo.attach(`po-receive-rest-one-row-de-${width}`, { body: await page.screenshot(), contentType: "image/png" });
      await expectTouchTargets(dialog);
    });
  });
}

test.describe("AUT-3289: one booking per dialog (de-375)", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("WHEN confirm is double-clicked, the answer is lost and the retry is offline THEN a hint shows and the same key is sent again", async ({ page, context }, testInfo) => {
    const flowErrors = trackFlowErrors(page);
    const failedRequests: string[] = [];
    page.on("requestfailed", (request) => {
      // ERR_ABORTED is a query the app cancelled itself, not a network error.
      if (request.failure()?.errorText !== "net::ERR_ABORTED") failedRequests.push(new URL(request.url()).pathname);
    });
    const dialog = await openDialog(page, []);
    const keys: string[] = [];
    await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO_ID}/receive`), async (route) => {
      keys.push(route.request().headers()["idempotency-key"]);
      // The first answer gets lost on the way back.
      if (keys.length === 1) return route.abort("connectionreset");
      await route.fulfill({ status: 201, contentType: "application/json", body: "{}" });
    });
    await dialog.getByRole("textbox", { name: /^Empfangsmenge/ }).first().fill("1");
    const confirm = dialog.getByRole("button", { name: DE_FINANCE.actions.confirmReceipt });

    await confirm.dblclick();
    await expect(page.getByText(DE_FINANCE.purchaseOrders.detail.toast.receiveFailed)).toBeVisible();
    await expect(confirm).toBeEnabled();
    expect(keys).toHaveLength(1);

    // The failure toast slides over the dialog; let it leave before checking the layout.
    await expect(page.locator("[data-sonner-toast]")).toHaveCount(0, { timeout: 10_000 });

    await context.setOffline(true);
    await confirm.click();
    const hint = dialog.getByTestId("disabled-reason");
    await expect(hint).toHaveText(D.offlineQueued);
    await hint.scrollIntoViewIfNeeded();
    await expect(hint).toBeInViewport({ ratio: 1 });
    await expectNoPageScroll(page);
    await testInfo.attach("po-receive-offline-queued-de-375", { body: await page.screenshot(), contentType: "image/png" });

    await context.setOffline(false);
    await expect(page.getByText(DE_FINANCE.purchaseOrders.detail.toast.received, { exact: true })).toBeVisible();
    expect(keys).toHaveLength(2);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[1]).toBe(keys[0]);
    // Only the deliberately dropped first answer failed.
    expect(failedRequests).toEqual([`/api/purchase-orders/${PO_ID}/receive`]);
    expect(flowErrors).toEqual({ consoleErrors: [], failedResponses: [] });
  });
});
