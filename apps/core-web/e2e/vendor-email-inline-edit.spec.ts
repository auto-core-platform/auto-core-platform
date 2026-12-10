import { test, expect, type Page } from "@playwright/test";
import { DE_FINANCE } from "./helpers/de-finance";
import { AutoCorePage } from "./pom/AutoCorePage";
import { trackErrors } from "./utils/track-errors";
import { createMockVendor } from "./utils/mock-factories";

const detail = DE_FINANCE.vendors.detail;
const VENDOR_ID = "vendor-email-1";

async function mockVendor(page: Page, putStatus?: number) {
  const vendor = createMockVendor({ id: VENDOR_ID, name: "Bosch Parts Direct", email: "sales@bosch-parts.com" });
  const puts: string[] = [];
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), async (route) => {
    if (route.request().method() === "PUT") {
      puts.push(route.request().postData() ?? "");
      return route.fulfill({ status: putStatus ?? 200, json: putStatus ? { statusCode: 400, message: ["email must be an email"] } : vendor });
    }
    return route.fulfill({ json: { ...vendor, purchase_orders: [], purchase_invoices: [] } });
  });
  await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/bank-history`), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/articles`), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/payables`), (route) =>
    route.fulfill({ json: { open_amount: '0.00', overdue_amount: '0.00', open_count: 0, overdue_count: 0 } }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/invoices`), (route) =>
    route.fulfill({ json: { data: [], meta: { total: 0, page: 1, pageSize: 10, pageCount: 0 } } }),
  );
  return puts;
}

async function typeEmail(page: Page, value: string) {
  await page.getByRole("button", { name: "sales@bosch-parts.com" }).click();
  const input = page.getByLabel(detail.vendorEmailAria);
  await input.fill(value);
  await input.press("Enter");
  return input;
}

const viewports = [
  { name: "375", width: 375, height: 812 },
  { name: "1280", width: 1280, height: 720 },
] as const;

for (const viewport of viewports) {
  test.describe(`AUT-1839 vendor email inline edit (${viewport.name}px)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
    });

    test(`WHEN the email has no @ THEN the field names the reason, keeps the input and sends no request (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      const puts = await mockVendor(page);
      await new AutoCorePage(page, "Bosch Parts Direct").navigate(`/vendors/${VENDOR_ID}`);

      const input = await typeEmail(page, "kein-mail");

      await expect(page.getByRole("alert").filter({ hasText: detail.emailInvalid })).toBeVisible();
      await expect(input).toHaveValue("kein-mail");
      expect(puts).toHaveLength(0);
      if (viewport.width < 768) {
        expect((await input.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
      await testInfo.attach(`vendor-email-invalid-client-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
      expect(errors).toEqual([]);
    });

    test(`WHEN the server answers 400 THEN the field names the reason and offers no retry (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page, { status: 400, urlSuffix: `/api/vendors/${VENDOR_ID}` });
      const puts = await mockVendor(page, 400);
      await new AutoCorePage(page, "Bosch Parts Direct").navigate(`/vendors/${VENDOR_ID}`);

      const input = await typeEmail(page, "a@b.co");

      await expect(page.getByRole("alert").filter({ hasText: detail.emailInvalid })).toBeVisible();
      await expect(input).toHaveValue("a@b.co");
      await expect(page.getByRole("button", { name: /Erneut/ })).toHaveCount(0);
      expect(puts).toHaveLength(1);
      await testInfo.attach(`vendor-email-invalid-server-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
      expect(errors).toEqual([]);
    });
  });
}
