import { test, expect, type Page, type TestInfo } from "@playwright/test";
import { mockOnboarding } from "./helpers/platform-onboarding";
import { AutoCorePage } from "./pom/AutoCorePage";
import { ensureDefaultScopeContextHandshake } from "./utils/scope-context-handshake";
import dePlatform from "../../../locales/de/platform.json" with { type: "json" };

/** AUT-1503: a tenant is only deactivated through its own confirmation dialog, never through "save". */

const T = dePlatform.tenants;

type MockTenant = { id: string; name: string; slug: string; isActive: boolean; memberCount: number; onboarding: ReturnType<typeof mockOnboarding> };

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

for (const viewport of [
  { label: "desktop", width: 1280, height: 800 },
  { label: "375", width: 375, height: 760 },
]) {
  test.describe(`Platform tenant deactivation (${viewport.label})`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("saving name/slug never sends isActive; cancel keeps the tenant active", async ({ page }, testInfo) => {
      const tenant: MockTenant = { id: "t1", name: "Default Workshop", slug: "default-workshop", isActive: true, memberCount: 5, onboarding: mockOnboarding() };
      const problems = watchForErrors(page);
      const { patches } = await mockTenants(page, tenant);

      const sheet = await openDetail(page, tenant.name);
      await sheet.getByLabel(T.form.name).fill("Default Workshop GmbH");
      await sheet.getByRole("button", { name: T.editSheet.submit }).click();
      await expect.poll(() => patches.length).toBe(1);
      expect(patches[0]).toEqual({ name: "Default Workshop GmbH", slug: "default-workshop" });

      await sheet.getByRole("button", { name: T.deactivate.button }).click();
      const dialog = page.getByRole("dialog", { name: /deaktivieren\?/ });
      await expect(dialog).toContainText("Alle 5 Mitglieder werden sofort abgemeldet");
      await expect(dialog.getByRole("button", { name: T.deactivate.confirm })).toBeDisabled();
      await shot(page, testInfo, `tenant-deactivate-dialog-de-${viewport.label}`);

      await dialog.getByRole("button", { name: T.statusDialog.cancel }).click();
      await expect(dialog).toBeHidden();
      expect(patches).toHaveLength(1);
      await expect(sheet.getByText(`${T.form.status}: ${T.form.statusActive}`)).toBeVisible();
      await shot(page, testInfo, `tenant-deactivate-cancelled-still-active-de-${viewport.label}`);
      expect(problems).toEqual([]);
    });

    test("typing the tenant name enables deactivation, then reactivation is possible", async ({ page }, testInfo) => {
      const tenant: MockTenant = { id: "t1", name: "Default Workshop", slug: "default-workshop", isActive: true, memberCount: 5, onboarding: mockOnboarding() };
      const problems = watchForErrors(page);
      const { patches } = await mockTenants(page, tenant);

      const sheet = await openDetail(page, tenant.name);
      await sheet.getByRole("button", { name: T.deactivate.button }).click();
      const dialog = page.getByRole("dialog", { name: /deaktivieren\?/ });
      await dialog.getByRole("textbox").fill(tenant.name);
      await dialog.getByRole("button", { name: T.deactivate.confirm }).click();
      await expect.poll(() => patches.length).toBe(1);
      expect(patches[0]).toEqual({ isActive: false });
      await expect(sheet.getByText(`${T.form.status}: ${T.form.statusInactive}`)).toBeVisible();
      await shot(page, testInfo, `tenant-deactivated-de-${viewport.label}`);

      await sheet.getByRole("button", { name: T.activate.button }).click();
      await page.getByRole("dialog", { name: /aktivieren\?/ }).getByRole("button", { name: T.activate.confirm }).click();
      await expect.poll(() => patches.length).toBe(2);
      expect(patches[1]).toEqual({ isActive: true });
      expect(problems).toEqual([]);
    });

    test("tenant without members needs no typed name", async ({ page }) => {
      const tenant: MockTenant = { id: "t2", name: "Empty Shop", slug: "empty-shop", isActive: true, memberCount: 0, onboarding: mockOnboarding() };
      await mockTenants(page, tenant);

      const sheet = await openDetail(page, tenant.name);
      await sheet.getByRole("button", { name: T.deactivate.button }).click();
      const dialog = page.getByRole("dialog", { name: /deaktivieren\?/ });
      await expect(dialog.getByRole("textbox")).toHaveCount(0);
      await expect(dialog.getByRole("button", { name: T.deactivate.confirm })).toBeEnabled();
    });
  });
}
