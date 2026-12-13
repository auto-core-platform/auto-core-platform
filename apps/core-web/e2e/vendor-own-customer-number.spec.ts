import { test, expect, type Page } from "@playwright/test";
import { DE_FINANCE } from "./helpers/de-finance";
import { AutoCorePage } from "./pom/AutoCorePage";
import { trackErrors } from "./utils/track-errors";
import { createMockVendor } from "./utils/mock-factories";

const labels = DE_FINANCE.vendors.detail.ownCustomerNumber;
const VENDOR_ID = "vendor-own-no-1";

async function mockVendor(page: Page, overrides: Record<string, unknown>) {
  let vendor = {
    ...createMockVendor({ id: VENDOR_ID, name: "Bosch Parts Direct", account_number: "VEND-BOS" }),
    purchase_orders: [],
    purchase_invoices: [],
    contacts: [],
    own_customer_number: null,
    ...overrides,
  };
  const saved: Record<string, unknown>[] = [];
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/bank-history`), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/articles`), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/payables`), (route) => route.fulfill({ json: { open_amount: "0.00", overdue_amount: "0.00", open_count: 0, overdue_count: 0 } }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/invoices`), (route) => route.fulfill({ json: { data: [], meta: { total: 0, page: 1, pageSize: 10, pageCount: 0 } } }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/open-orders`), (route) =>
    route.fulfill({ json: { data: [], meta: { page: 1, pageSize: 20, totalCount: 0, pageCount: 0, hasMore: false } } }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), async (route) => {
    if (route.request().method() === "PUT") {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      saved.push(body);
      if (body.ownCustomerNumber !== undefined) vendor = { ...vendor, own_customer_number: (body.ownCustomerNumber as string | null) || null };
    }
    await route.fulfill({ json: vendor });
  });
  await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), (route) => route.fulfill({ json: [] }));
  return saved;
}

const viewports = [
  { name: "375", width: 375, height: 812 },
  { name: "1280", width: 1280, height: 720 },
] as const;

for (const viewport of viewports) {
  test.describe(`AUT-1831 own customer number (${viewport.name}px)`, () => {
    test.beforeEach(async ({ page, context }) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => undefined);
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
    });

    test(`WHEN the number is entered and the page reloaded THEN it is saved and shown next to the creditor number (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      const saved = await mockVendor(page, {});
      await new AutoCorePage(page, "Bosch Parts Direct").navigate(`/vendors/${VENDOR_ID}`);

      await expect(page.getByText(labels.label)).toBeVisible();
      await expect(page.getByRole("button", { name: "VEND-BOS" })).toBeVisible();
      await expect(page.getByRole("button", { name: labels.copy })).toHaveCount(0);
      await testInfo.attach(`vendor-own-customer-number-empty-de-${viewport.name}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });

      await page.getByRole("button", { name: labels.add }).click();
      await page.getByLabel(labels.aria).fill("KD-4711");
      await page.getByLabel(labels.aria).press("Enter");

      await expect(page.getByRole("button", { name: "KD-4711" })).toBeVisible();
      expect(saved[0]).toMatchObject({ ownCustomerNumber: "KD-4711" });

      expect(errors).toEqual([]);
      await page.waitForLoadState("networkidle");
      await page.reload();
      const errorsAfterReload = trackErrors(page);
      await expect(page.getByRole("button", { name: "KD-4711" })).toBeVisible();
      const copy = page.getByRole("button", { name: labels.copy });
      const box = await copy.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(viewport.width);
      await testInfo.attach(`vendor-own-customer-number-saved-de-${viewport.name}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
      expect(errorsAfterReload).toEqual([]);
    });

    test(`WHEN the copy button is clicked THEN the number is on the clipboard and confirmed (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await mockVendor(page, { own_customer_number: "KD-4711" });
      await new AutoCorePage(page, "Bosch Parts Direct").navigate(`/vendors/${VENDOR_ID}`);

      await page.getByRole("button", { name: labels.copy }).click();

      await expect(page.getByText(labels.copied)).toBeVisible();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("KD-4711");
      await testInfo.attach(`vendor-own-customer-number-copied-de-${viewport.name}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
      expect(errors).toEqual([]);
    });
  });
}
