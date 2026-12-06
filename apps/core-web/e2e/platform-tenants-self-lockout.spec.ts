import { test, expect, type Page } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import dePlatform from "../../../locales/de/platform.json" with { type: "json" };
import deErrors from "../../../locales/de/errors.json" with { type: "json" };

/** AUT-1504: a super admin cannot deactivate the tenant they are signed in to. */

const OWN_TENANT_ID = "e2e-tenant-id";
const SELF_DEACTIVATION_CODE = "PLATFORM_TENANT_SELF_DEACTIVATION_FORBIDDEN";

const tenants = [
  {
    id: OWN_TENANT_ID,
    name: "Own Workshop",
    slug: "own-workshop",
    isActive: true,
    memberCount: 5,
    createdAt: "2026-04-23T10:00:00.000Z",
    updatedAt: "2026-04-23T10:00:00.000Z",
  },
  {
    id: "other-tenant-id",
    name: "Other Workshop",
    slug: "other-workshop",
    isActive: true,
    memberCount: 2,
    createdAt: "2026-04-24T10:00:00.000Z",
    updatedAt: "2026-04-24T10:00:00.000Z",
  },
];

async function openPlatformTenants(page: Page) {
  await page.addInitScript(() => window.localStorage.setItem("e2e-platform-role", "SUPER_ADMIN"));
  await page.route(AutoCorePage.apiRouteMatcher("/api/platform/tenants"), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: tenants, meta: { total: 2, page: 1, limit: 100, totalPages: 1 } }),
    });
  });
  const corePage = new AutoCorePage(page, dePlatform.tenants.pageTitle);
  await corePage.navigate("/platform/tenants");
}

test.describe("AUT-1504: own tenant cannot be deactivated", () => {
  for (const viewport of [
    { name: "desktop", width: 1280, height: 800 },
    { name: "375", width: 375, height: 812 },
  ]) {
    test(`own tenant: inactive option is locked and explained (${viewport.name})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openPlatformTenants(page);

      await page.getByText("Own Workshop").click();
      await expect(page.getByRole("button", { name: dePlatform.tenants.form.ownTenantHintLabel })).toBeVisible();
      await page.getByRole("combobox", { name: dePlatform.tenants.form.status }).click();
      await expect(page.getByRole("option", { name: dePlatform.tenants.form.statusInactive })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
      await testInfo.attach(`platform-own-tenant-inactive-locked-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });
  }

  test("other tenant: inactive option is available, no hint", async ({ page }, testInfo) => {
    await openPlatformTenants(page);

    await page.getByText("Other Workshop").click();
    await expect(page.getByRole("button", { name: dePlatform.tenants.form.ownTenantHintLabel })).toHaveCount(0);
    await page.getByRole("combobox", { name: dePlatform.tenants.form.status }).click();
    await expect(page.getByRole("option", { name: dePlatform.tenants.form.statusInactive })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await testInfo.attach("platform-other-tenant-inactive-available-de", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });

  test("server rejection (409 code) is shown as a translated error", async ({ page }, testInfo) => {
    await openPlatformTenants(page);
    await page.route(AutoCorePage.apiRouteMatcher(`/api/platform/tenants/${OWN_TENANT_ID}`), async (route) => {
      await route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({ statusCode: 409, code: SELF_DEACTIVATION_CODE, message: "Conflict" }),
      });
    });

    await page.getByText("Own Workshop").click();
    await page.locator("#tenant-edit-name").fill("Own Workshop 2");
    await page.getByRole("button", { name: dePlatform.tenants.editSheet.submit }).click();
    const toast = page.locator("[data-sonner-toast]").filter({
      hasText: deErrors.codes.PLATFORM_TENANT_SELF_DEACTIVATION_FORBIDDEN,
    });
    await expect(toast).toBeVisible();
    // The toast fades in; capture only once it is fully opaque and settled.
    await expect(toast).toHaveAttribute("data-mounted", "true");
    await expect
      .poll(() => toast.evaluate((element) => getComputedStyle(element).opacity))
      .toBe("1");
    await testInfo.attach("platform-own-tenant-server-rejection-de", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });
});
