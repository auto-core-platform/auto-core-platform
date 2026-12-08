import { test, expect, type Page } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import dePlatform from "../../../locales/de/platform.json" with { type: "json" };
import deErrors from "../../../locales/de/errors.json" with { type: "json" };

/** AUT-1507: an invalid tenant slug is explained at the slug field, on create and edit. */

const SLUG_INVALID = {
  statusCode: 400,
  code: "PLATFORM_TENANT_SLUG_INVALID",
  message: "Bad Request",
};

const tenant = {
  id: "tenant-1",
  name: "Default Workshop",
  slug: "default-workshop",
  isActive: true,
  memberCount: 3,
  createdAt: "2026-04-23T10:00:00.000Z",
  updatedAt: "2026-04-23T10:00:00.000Z",
};

async function openPlatformTenants(page: Page) {
  await page.addInitScript(() => window.localStorage.setItem("e2e-platform-role", "SUPER_ADMIN"));
  await page.route(AutoCorePage.apiRouteMatcher("/api/platform/tenants"), async (route) => {
    if (route.request().method() === "POST") {
      await route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify(SLUG_INVALID) });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: [tenant], meta: { total: 1, page: 1, limit: 100, totalPages: 1 } }),
    });
  });
  await page.route(AutoCorePage.apiRouteMatcher(`/api/platform/tenants/${tenant.id}`), async (route) => {
    await route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify(SLUG_INVALID) });
  });
  const corePage = new AutoCorePage(page, dePlatform.tenants.pageTitle);
  await corePage.navigate("/platform/tenants");
}

test.describe("AUT-1507: invalid slug is shown at the field", () => {
  for (const viewport of [
    { name: "desktop", width: 1280, height: 800 },
    { name: "375", width: 375, height: 812 },
  ]) {
    test(`create: slug "Autohaus Gruber" shows field error (${viewport.name})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openPlatformTenants(page);

      await page.getByRole("button", { name: dePlatform.tenants.createButton }).click();
      await page.locator("#tenant-name").fill("Autohaus Gruber");
      await page.locator("#tenant-slug").fill("Autohaus Gruber");
      await page.getByRole("button", { name: dePlatform.tenants.createDialog.submit }).click();

      const error = page.locator("#tenant-slug-error");
      await expect(error).toHaveText(deErrors.codes.PLATFORM_TENANT_SLUG_INVALID);
      await expect(page.locator("#tenant-slug")).toHaveValue("Autohaus Gruber");
      await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
      await testInfo.attach(`platform-tenant-create-slug-error-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });
  }

  test("edit: slug \"Default Workshop\" shows field error", async ({ page }, testInfo) => {
    await openPlatformTenants(page);

    await page.getByText("Default Workshop").click();
    await page.locator("#tenant-edit-slug").fill("Default Workshop");
    await page.getByRole("button", { name: dePlatform.tenants.editSheet.submit }).click();

    await expect(page.locator("#tenant-edit-slug-error")).toHaveText(deErrors.codes.PLATFORM_TENANT_SLUG_INVALID);
    await expect(page.locator("#tenant-edit-slug")).toHaveValue("Default Workshop");
    await testInfo.attach("platform-tenant-edit-slug-error-de", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });
});
