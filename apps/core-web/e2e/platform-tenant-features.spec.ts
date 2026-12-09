import { test, expect, type Page, type TestInfo } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import { ensureDefaultScopeContextHandshake } from "./utils/scope-context-handshake";
import dePlatform from "../../../locales/de/platform.json" with { type: "json" };

/** AUT-1514: platform operators see and change a tenant's feature switches (confirmed, per tenant). */

const T = dePlatform.tenants;

type MockTenant = {
  id: string; name: string; slug: string; isActive: boolean; memberCount: number;
  customFieldsEnabled: boolean; publicApiWriteEnabled: boolean;
};

/** Collects console errors, page errors and failed or 4xx/5xx responses of the flow. */
function watchForErrors(page: Page) {
  const problems: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`console: ${message.text()}`);
  });
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  page.on("requestfailed", (request) => problems.push(`requestfailed: ${request.url()}`));
  page.on("response", (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`);
  });
  return problems;
}

async function mockTenants(page: Page, tenant: MockTenant) {
  const patches: Record<string, unknown>[] = [];

  await ensureDefaultScopeContextHandshake(page);
  await page.addInitScript(() => window.localStorage.setItem("e2e-platform-role", "SUPER_ADMIN"));
  await page.route(/\/api\/platform\/tenants\/[^/?]+$/, async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    patches.push(body);
    Object.assign(tenant, body);
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(tenant) });
  });
  await page.route(/\/api\/platform\/tenants\/[^/?]+\/members$/, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: "[]" }),
  );
  for (const path of ["/api/me/sites", "/api/saved-views"]) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: "[]" }),
    );
  }
  await page.route(AutoCorePage.apiRouteMatcher("/api/platform/tenants"), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: [tenant], meta: { total: 1, page: 1, limit: 100, totalPages: 1 } }),
    });
  });

  return { patches };
}

async function openDetail(page: Page, name: string) {
  await page.goto("/platform/tenants");
  await page.locator('[data-table-row="true"]').filter({ hasText: name }).first().click();
  return page.getByRole("dialog", { name: T.editSheet.title });
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: "image/png" });
}


const F = T.features;
const base = { isActive: true, memberCount: 5, customFieldsEnabled: false, publicApiWriteEnabled: true };

for (const viewport of [
  { label: "desktop", width: 1280, height: 800 },
  { label: "375", width: 375, height: 760 },
]) {
  test.describe(`Platform tenant features (${viewport.label})`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("shows both switches and enables custom fields after confirmation, for this tenant only", async ({ page }, testInfo) => {
      const tenant: MockTenant = { id: "t1", name: "Default Workshop", slug: "default-workshop", ...base };
      const problems = watchForErrors(page);
      const { patches } = await mockTenants(page, tenant);

      const sheet = await openDetail(page, tenant.name);
      const section = sheet.getByTestId("platform-tenant-features");
      const customFields = section.getByRole("checkbox", { name: F.customFieldsEnabled.label });
      const apiWrite = section.getByRole("checkbox", { name: F.publicApiWriteEnabled.label });
      await expect(customFields).not.toBeChecked();
      await expect(apiWrite).toBeChecked();
      await section.scrollIntoViewIfNeeded();
      await shot(page, testInfo, `tenant-features-section-de-${viewport.label}`);

      await customFields.click();
      const dialog = page.getByRole("dialog", { name: "Zusatzfelder einschalten?" });
      await expect(dialog).toContainText("Gilt nur für Default Workshop");
      expect(patches).toHaveLength(0);
      await shot(page, testInfo, `tenant-features-confirm-de-${viewport.label}`);

      await dialog.getByRole("button", { name: F.confirm }).click();
      await expect.poll(() => patches.length).toBe(1);
      expect(patches[0]).toEqual({ customFieldsEnabled: true });
      await expect(customFields).toBeChecked();
      await expect(dialog).toBeHidden();
      await section.scrollIntoViewIfNeeded();
      await shot(page, testInfo, `tenant-features-custom-fields-on-de-${viewport.label}`);
      expect(problems).toEqual([]);
    });

    test("cancelling keeps the switch unchanged; API write can be disabled", async ({ page }) => {
      const tenant: MockTenant = { id: "t1", name: "Default Workshop", slug: "default-workshop", ...base };
      const { patches } = await mockTenants(page, tenant);

      const sheet = await openDetail(page, tenant.name);
      const apiWrite = sheet.getByRole("checkbox", { name: F.publicApiWriteEnabled.label });
      await apiWrite.click();
      const dialog = page.getByRole("dialog", { name: "API-Schreibzugriff ausschalten?" });
      await dialog.getByRole("button", { name: T.statusDialog.cancel }).click();
      await expect(dialog).toBeHidden();
      expect(patches).toHaveLength(0);
      await expect(apiWrite).toBeChecked();

      await apiWrite.click();
      await page.getByRole("dialog", { name: "API-Schreibzugriff ausschalten?" }).getByRole("button", { name: F.confirm }).click();
      await expect.poll(() => patches.length).toBe(1);
      expect(patches[0]).toEqual({ publicApiWriteEnabled: false });
      await expect(apiWrite).not.toBeChecked();
    });

    test("failed update shows an error and leaves the switch off", async ({ page }, testInfo) => {
      const tenant: MockTenant = { id: "t1", name: "Default Workshop", slug: "default-workshop", ...base };
      await mockTenants(page, tenant);
      await page.route(/\/api\/platform\/tenants\/[^/?]+$/, (route) =>
        route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ message: "boom" }) }),
      );

      const sheet = await openDetail(page, tenant.name);
      const customFields = sheet.getByRole("checkbox", { name: F.customFieldsEnabled.label });
      await customFields.click();
      await page.getByRole("dialog", { name: "Zusatzfelder einschalten?" }).getByRole("button", { name: F.confirm }).click();
      await expect(page.locator("[data-sonner-toast][data-type=\"error\"]").first()).toBeVisible();
      await shot(page, testInfo, `tenant-features-error-de-${viewport.label}`);
      await page.getByRole("dialog", { name: "Zusatzfelder einschalten?" }).getByRole("button", { name: T.statusDialog.cancel }).click();
      await expect(customFields).not.toBeChecked();
    });
  });
}
