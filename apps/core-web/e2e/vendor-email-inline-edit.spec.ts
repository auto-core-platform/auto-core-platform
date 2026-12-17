import { test, expect, type Page } from "@playwright/test";
import { DE_FINANCE } from "./helpers/de-finance";
import { AutoCorePage } from "./pom/AutoCorePage";
import { trackErrors } from "./utils/track-errors";
import { createMockVendor } from "./utils/mock-factories";

const detail = DE_FINANCE.vendors.detail;
const VENDOR_ID = "vendor-email-1";

async function mockVendor(page: Page, putStatus?: number, message = "email must be an email") {
  const vendor = createMockVendor({ id: VENDOR_ID, name: "Bosch Parts Direct", email: "sales@bosch-parts.com" });
  const puts: string[] = [];
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), async (route) => {
    if (route.request().method() === "PUT") {
      puts.push(route.request().postData() ?? "");
      return route.fulfill({ status: putStatus ?? 200, json: putStatus ? { statusCode: 400, code: 'VALIDATION_FAILED', message: 'Validation failed', field_issues: [{ field: message.split(' ')[0], code: 'invalid_email' }] } : vendor });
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
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/open-orders`), (route) =>
    route.fulfill({ json: { data: [], meta: { page: 1, pageSize: 20, totalCount: 0, pageCount: 0, hasMore: false } } }),
  );
  return puts;
}

async function typeEmail(page: Page, value: string) {
  await page.getByRole("button", { name: DE_FINANCE.vendors.detail.contacts.edit }).click();
  const input = page.getByRole("dialog").getByLabel(DE_FINANCE.vendors.detail.contacts.email, { exact: true });
  await input.fill(value);
  await input.press("Enter");
  return input;
}

const viewports = [
  { name: "375", width: 375, height: 812 },
  { name: "1280", width: 1280, height: 720 },
] as const;

for (const viewport of viewports) {
  test.describe(`AUT-1839 vendor email in the contacts dialog (${viewport.name}px)`, () => {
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

    test(`WHEN the server answers 400 THEN the field names the reason and keeps the dialog open (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page, { status: 400, urlSuffix: `/api/vendors/${VENDOR_ID}` });
      const puts = await mockVendor(page, 400);
      await new AutoCorePage(page, "Bosch Parts Direct").navigate(`/vendors/${VENDOR_ID}`);

      const input = await typeEmail(page, "a@b.co");

      await expect(page.getByRole("alert").filter({ hasText: detail.emailInvalid })).toBeVisible();
      await expect(input).toHaveValue("a@b.co");
      expect(puts).toHaveLength(1);
      await testInfo.attach(`vendor-email-invalid-server-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
      expect(errors).toEqual([]);
    });

    test(`WHEN a contact person's e-mail is invalid THEN the error sits at that person and not at the vendor e-mail (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      const puts = await mockVendor(page);
      await new AutoCorePage(page, "Bosch Parts Direct").navigate(`/vendors/${VENDOR_ID}`);

      await page.getByRole("button", { name: detail.contacts.edit }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: detail.contacts.add }).click();
      await dialog.getByLabel(detail.contacts.name).fill("Huber");
      const personEmail = dialog.getByLabel(`${detail.contacts.personN.replace("{{n}}", "1")}: ${detail.contacts.personEmail}`, { exact: true });
      await personEmail.fill("huber@");
      await dialog.getByRole("button", { name: DE_FINANCE.actions.save }).click();

      await expect(personEmail).toHaveAttribute("aria-invalid", "true");
      await expect(dialog.getByRole("alert")).toHaveCount(1);
      await expect(dialog.getByLabel(detail.contacts.email, { exact: true })).not.toHaveAttribute("aria-invalid", "true");
      expect(puts).toHaveLength(0);
      await testInfo.attach(`vendor-contact-person-email-invalid-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
      expect(errors).toEqual([]);
    });

    test(`WHEN the server refuses a contact person's e-mail THEN the vendor e-mail field is not flagged (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page, { status: 400, urlSuffix: `/api/vendors/${VENDOR_ID}` });
      const puts = await mockVendor(page, 400, "contacts.0.email must be an email");
      await new AutoCorePage(page, "Bosch Parts Direct").navigate(`/vendors/${VENDOR_ID}`);

      await page.getByRole("button", { name: detail.contacts.edit }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: detail.contacts.add }).click();
      await dialog.getByLabel(detail.contacts.name).fill("Huber");
      await dialog.getByRole("button", { name: DE_FINANCE.actions.save }).click();

      await expect.poll(() => puts.length).toBe(1);
      await expect(page.getByText(detail.contacts.saveFailed)).toBeVisible();
      await expect(dialog.getByLabel(detail.contacts.email, { exact: true })).not.toHaveAttribute("aria-invalid", "true");
      await expect(dialog.getByRole("alert")).toHaveCount(0);
      await testInfo.attach(`vendor-contact-person-email-server-refused-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
      expect(errors).toEqual([]);
    });
  });
}
