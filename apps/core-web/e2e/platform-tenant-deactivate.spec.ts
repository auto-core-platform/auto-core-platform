import { test, expect, type Page, type TestInfo } from "@playwright/test";
import {
  createPlatformMockTenant,
  mockPlatformTenants as mockTenants,
  openTenantDetail as openDetail,
  watchForErrors,
} from "./utils/platform-tenants-mock";
import dePlatform from "../../../locales/de/platform.json" with { type: "json" };

/** AUT-1503: a tenant is only deactivated through its own confirmation dialog, never through "save". */

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: "image/png" });
}

const T = dePlatform.tenants;

for (const viewport of [
  { label: "desktop", width: 1280, height: 800 },
  { label: "375", width: 375, height: 760 },
]) {
  test.describe(`Platform tenant deactivation (${viewport.label})`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("saving name/slug never sends isActive; cancel keeps the tenant active", async ({ page }, testInfo) => {
      const tenant = createPlatformMockTenant({ id: "t1", name: "Default Workshop", slug: "default-workshop", memberCount: 5 });
      const problems = watchForErrors(page);
      const { patches } = await mockTenants(page, [tenant]);

      const sheet = await openDetail(page, tenant.name);
      await sheet.getByLabel(T.form.name, { exact: true }).fill("Default Workshop GmbH");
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

    test("typing the tenant name enables deactivation, then reactivation is possible", { tag: ['@golden-auth'] }, async ({ page }, testInfo) => {
      const tenant = createPlatformMockTenant({ id: "t1", name: "Default Workshop", slug: "default-workshop", memberCount: 5 });
      const problems = watchForErrors(page);
      const { patches } = await mockTenants(page, [tenant]);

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
      const tenant = createPlatformMockTenant({ id: "t2", name: "Empty Shop", slug: "empty-shop", memberCount: 0 });
      await mockTenants(page, [tenant]);

      const sheet = await openDetail(page, tenant.name);
      await sheet.getByRole("button", { name: T.deactivate.button }).click();
      const dialog = page.getByRole("dialog", { name: /deaktivieren\?/ });
      await expect(dialog.getByRole("textbox")).toHaveCount(0);
      await expect(dialog.getByRole("button", { name: T.deactivate.confirm })).toBeEnabled();
    });
  });
}
