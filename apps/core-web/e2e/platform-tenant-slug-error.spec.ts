import { test, expect, type Page } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import { mockOnboarding } from "./helpers/platform-onboarding";
import { mockPlatformTenantHistory } from "./utils/platform-tenant-history-mock";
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
  hasOwner: true,
  onboarding: mockOnboarding(['adminInvited']),
  createdAt: "2026-04-23T10:00:00.000Z",
  updatedAt: "2026-04-23T10:00:00.000Z",
};

/** Collects console/page errors, failed requests and 4xx/5xx responses, except the intended slug 400. */
function watchForErrors(page: Page) {
  const problems: string[] = [];
  const expected = (url: string) => /\/api\/platform\/tenants(\/tenant-1)?$/.test(url);
  page.on("console", (message) => {
    if (message.type() === "error" && !/status of 400/.test(message.text())) problems.push(`console: ${message.text()}`);
  });
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  page.on("requestfailed", (request) => problems.push(`requestfailed: ${request.url()}`));
  page.on("response", (response) => {
    const slugRejection = response.status() === 400 && expected(response.url());
    if (response.status() >= 400 && !slugRejection) problems.push(`${response.status()}: ${response.url()}`);
  });
  return problems;
}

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
    if (route.request().method() !== "PATCH") {
      await route.fallback();
      return;
    }
    await route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify(SLUG_INVALID) });
  });
  await page.route(/\/api\/platform\/tenants\/[^/?]+\/members$/, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: "[]" }),
  );
  await mockPlatformTenantHistory(page);
  for (const path of ["/api/me/sites", "/api/saved-views"]) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: "[]" }),
    );
  }
  const corePage = new AutoCorePage(page, dePlatform.tenants.pageTitle);
  await corePage.navigate("/platform/tenants");
}

test.describe("AUT-1507: invalid slug is shown at the field", () => {
  for (const viewport of [
    { name: "desktop", width: 1280, height: 800 },
    { name: "375", width: 375, height: 812 },
  ]) {
    test(`create: a slug the server rejects shows the field error (${viewport.name})`, async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openPlatformTenants(page);

      await page.getByRole("button", { name: dePlatform.tenants.createButton }).click();
      await page.locator("#tenant-name").fill("Autohaus Gruber");
      await page.locator("#tenant-slug").fill("autohaus-gruber");
      await page.getByRole("button", { name: dePlatform.tenants.createDialog.submit }).click();

      const error = page.locator("#tenant-slug-error");
      await expect(error).toHaveText(deErrors.codes.PLATFORM_TENANT_SLUG_INVALID);
      await expect(page.locator("#tenant-slug")).toHaveValue("autohaus-gruber");
      await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
      expect(problems).toEqual([]);
      await testInfo.attach(`platform-tenant-create-slug-error-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });
  }

  test("edit: slug \"Default Workshop\" shows field error", async ({ page }, testInfo) => {
    const problems = watchForErrors(page);
    await openPlatformTenants(page);

    await page.getByText("Default Workshop").click();
    await page.locator("#tenant-edit-slug").fill("Default Workshop");
    await page.getByRole("button", { name: dePlatform.tenants.editSheet.submit }).click();

    await expect(page.locator("#tenant-edit-slug-error")).toHaveText(deErrors.codes.PLATFORM_TENANT_SLUG_INVALID);
    await expect(page.locator("#tenant-edit-slug")).toHaveValue("Default Workshop");
    await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
    expect(problems).toEqual([]);
    await testInfo.attach("platform-tenant-edit-slug-error-de", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });
});
