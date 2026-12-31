import { test, expect, type Page, type TestInfo } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import {
  createPlatformMockTenant,
  mockPlatformTenants,
  openTenantDetail,
  watchForErrors,
} from "./utils/platform-tenants-mock";
import dePlatform from "../../../locales/de/platform.json" with { type: "json" };

/** AUT-1514: platform operators see and change a tenant's feature switches (confirmed, per tenant). */

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: "image/png" });
}

const T = dePlatform.tenants;
const F = T.features;
const title = (template: string, feature: string) => template.replace("{{feature}}", feature);
const enableTitle = (feature: string) => title(F.enableTitle, feature);
const disableTitle = (feature: string) => title(F.disableTitle, feature);

const targetTenant = () =>
  createPlatformMockTenant({ id: "t1", name: "Default Workshop", slug: "default-workshop", publicApiWriteEnabled: true });
const otherTenant = () =>
  createPlatformMockTenant({ id: "t2", name: "North Branch", slug: "north-branch" });

for (const viewport of [
  { label: "desktop", width: 1280, height: 800 },
  { label: "375", width: 375, height: 760 },
]) {
  test.describe(`Platform tenant features (${viewport.label})`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("shows all switches and enables custom fields after confirmation, for this tenant only", async ({ page }, testInfo) => {
      const tenant = targetTenant();
      const other = otherTenant();
      const problems = watchForErrors(page);
      const { requests } = await mockPlatformTenants(page, [tenant, other]);

      const sheet = await openTenantDetail(page, tenant.name);
      const section = sheet.getByTestId("platform-tenant-features");
      const customFields = section.getByRole("checkbox", { name: F.customFieldsEnabled.label });
      const apiWrite = section.getByRole("checkbox", { name: F.publicApiWriteEnabled.label });
      await expect(customFields).not.toBeChecked();
      await expect(apiWrite).toBeChecked();
      await expect(section.getByRole("checkbox", { name: F.counterCollectiveBillingEnabled.label })).not.toBeChecked();
      await section.scrollIntoViewIfNeeded();
      await shot(page, testInfo, `tenant-features-section-de-${viewport.label}`);

      await customFields.click();
      const dialog = page.getByRole("dialog", { name: enableTitle(F.customFieldsEnabled.label) });
      await expect(dialog).toContainText(F.confirmDescription.replace("{{name}}", tenant.name));
      expect(requests).toHaveLength(0);
      await shot(page, testInfo, `tenant-features-confirm-de-${viewport.label}`);

      await dialog.getByRole("button", { name: F.confirm }).click();
      await expect.poll(() => requests.length).toBe(1);
      expect(requests[0]).toEqual({
        method: "PATCH",
        path: `/api/platform/tenants/${tenant.id}`,
        body: { customFieldsEnabled: true },
      });
      expect(other).toEqual(otherTenant());
      await expect(customFields).toBeChecked();
      await expect(dialog).toBeHidden();
      await section.scrollIntoViewIfNeeded();
      await shot(page, testInfo, `tenant-features-custom-fields-on-de-${viewport.label}`);
      expect(problems).toEqual([]);
    });

    test("cancelling keeps the switch unchanged; API write can be disabled", async ({ page }) => {
      const tenant = targetTenant();
      const { patches } = await mockPlatformTenants(page, [tenant]);

      const sheet = await openTenantDetail(page, tenant.name);
      const apiWrite = sheet.getByRole("checkbox", { name: F.publicApiWriteEnabled.label });
      await apiWrite.click();
      const dialog = page.getByRole("dialog", { name: disableTitle(F.publicApiWriteEnabled.label) });
      await dialog.getByRole("button", { name: T.statusDialog.cancel }).click();
      await expect(dialog).toBeHidden();
      expect(patches).toHaveLength(0);
      await expect(apiWrite).toBeChecked();

      await apiWrite.click();
      await page.getByRole("dialog", { name: disableTitle(F.publicApiWriteEnabled.label) }).getByRole("button", { name: F.confirm }).click();
      await expect.poll(() => patches.length).toBe(1);
      expect(patches[0]).toEqual({ publicApiWriteEnabled: false });
      await expect(apiWrite).not.toBeChecked();
    });

    test("failed update shows an error and leaves the switch off", async ({ page }, testInfo) => {
      const tenant = targetTenant();
      await mockPlatformTenants(page, [tenant]);
      await page.route(/\/api\/platform\/tenants\/[^/?]+$/, (route) =>
        route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ message: "boom" }) }),
      );

      const sheet = await openTenantDetail(page, tenant.name);
      const customFields = sheet.getByRole("checkbox", { name: F.customFieldsEnabled.label });
      await customFields.click();
      const dialogName = enableTitle(F.customFieldsEnabled.label);
      await page.getByRole("dialog", { name: dialogName }).getByRole("button", { name: F.confirm }).click();
      await expect(page.locator("[data-sonner-toast][data-type=\"error\"]").first()).toBeVisible();
      await shot(page, testInfo, `tenant-features-error-de-${viewport.label}`);
      await page.getByRole("dialog", { name: dialogName }).getByRole("button", { name: T.statusDialog.cancel }).click();
      await expect(customFields).not.toBeChecked();
    });
  });
}

test("enabling custom fields for the tenant makes the customer file show the Zusatzfelder section", async ({ page }, testInfo) => {
  const tenant = targetTenant();
  const { requests } = await mockPlatformTenants(page, [tenant]);

  const sheet = await openTenantDetail(page, tenant.name);
  await sheet.getByRole("checkbox", { name: F.customFieldsEnabled.label }).click();
  await page.getByRole("dialog", { name: enableTitle(F.customFieldsEnabled.label) }).getByRole("button", { name: F.confirm }).click();
  await expect.poll(() => requests.length).toBe(1);
  expect(tenant.customFieldsEnabled).toBe(true);

  // Hand-off: the tenant user's session now carries the flag the platform switch just stored.
  await page.evaluate((enabled) => window.localStorage.setItem("e2e-custom-fields-enabled", String(enabled)), tenant.customFieldsEnabled);
  await page.route(AutoCorePage.apiRouteMatcher("/api/custom-fields/definitions"), (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([
        {
          id: "def-1",
          entity: "CUSTOMER",
          key: "flottennummer",
          label: "Flottennummer",
          type: "TEXT",
          options: null,
          purpose: "Flottenabrechnung",
          personal_data: true,
          retention_class: "PARENT_OBJECT",
          archived: false,
          sort_order: 0,
          createdAt: "2026-11-24T00:00:00.000Z",
          updatedAt: "2026-11-24T00:00:00.000Z",
        },
      ]),
    }),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/customers/cust-1"), (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: "cust-1",
        type: "PRIVATE",
        first_name: "Erika",
        last_name: "Musterfrau",
        legacy_ids: [],
        vehicles: [],
        vehicle_parties: [],
        sales_orders: [],
        workshop_orders: [],
        invoices: [],
        workshop_orders_meta: { page: 1, pageSize: 5, totalCount: 0, pageCount: 1, hasMore: false },
        invoices_meta: { page: 1, pageSize: 5, totalCount: 0, pageCount: 1, hasMore: false },
        block_level: "NONE",
        custom_fields: {},
      }),
    }),
  );
  await page.goto("/customers/cust-1");
  const customFieldsSection = page.getByTestId("custom-fields-section-customer");
  await expect(customFieldsSection).toBeVisible();
  await expect(customFieldsSection).toContainText("Flottennummer");
  await customFieldsSection.scrollIntoViewIfNeeded();
  await shot(page, testInfo, "tenant-features-customer-form-custom-fields-de-desktop");
});
