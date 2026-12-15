import { test, expect, type Page } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import dePlatform from "../../../locales/de/platform.json" with { type: "json" };
import deCommon from "../../../locales/de/common.json" with { type: "json" };

/** AUT-1505: a member of a deactivated tenant sees an explanation, not a silent login loop. */

/** Background bootstrap prefetches run in parallel with /api/auth/me; the e2e server has no API behind them. */
async function mockBootstrapPrefetches(page: Page) {
  for (const path of ["/api/auth/scope-context", "/api/me/sites", "/api/saved-views"]) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: path === "/api/auth/scope-context" ? "{}" : "[]" }),
    );
  }
}

function collectBrowserErrors(page: Page) {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const failedRequests: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("requestfailed", (request) => failedRequests.push(`${request.method()} ${request.url()}`));
  page.on("response", (response) => {
    if (response.status() >= 500) failedRequests.push(`${response.status()} ${response.url()}`);
  });
  return { consoleErrors, pageErrors, failedRequests };
}

for (const viewport of [
  { name: "desktop", width: 1280, height: 800 },
  { name: "375", width: 375, height: 812 },
]) {
  test(`member of inactive tenant sees the deactivation notice (${viewport.name})`, { tag: ['@golden-auth'] }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.addInitScript(() => window.localStorage.setItem("e2e-no-membership", "tenant-inactive"));
    await mockBootstrapPrefetches(page);
    const errors = collectBrowserErrors(page);
    await page.goto("/customers");

    await expect(page.getByRole("heading", { name: deCommon.tenantInactive.title })).toBeVisible();
    await expect(page.getByText(deCommon.tenantInactive.message)).toBeVisible();
    const signOut = page.getByRole("button", { name: deCommon.tenantInactive.signOut });
    await expect(signOut).toBeVisible();
    await expect(page.getByRole("link", { name: deCommon.tenantInactive.platformTenants })).toHaveCount(0);
    expect((await signOut.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await expect(page).toHaveURL(/\/customers/);
    await testInfo.attach(`tenant-inactive-notice-de-${viewport.name}`, {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    expect(errors).toEqual({ consoleErrors: [], pageErrors: [], failedRequests: [] });
  });
}

test("super admin of inactive tenant gets a link to the tenant management (375)", { tag: ['@golden-auth'] }, async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.addInitScript(() => {
    window.localStorage.setItem("e2e-no-membership", "tenant-inactive");
    window.localStorage.setItem("e2e-platform-role", "SUPER_ADMIN");
  });
  await mockBootstrapPrefetches(page);
  await page.route(AutoCorePage.apiRouteMatcher("/api/platform/tenants"), (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } }),
    }),
  );
  const errors = collectBrowserErrors(page);
  await page.goto("/dashboard");

  const link = page.getByRole("link", { name: deCommon.tenantInactive.platformTenants });
  await expect(link).toBeVisible();
  expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await testInfo.attach("tenant-inactive-notice-super-admin-link-de-375", {
    body: await page.screenshot(),
    contentType: "image/png",
  });
  await link.click();
  await expect(page).toHaveURL(/\/platform\/tenants$/);
  await expect(page.getByRole("heading", { name: dePlatform.tenants.pageTitle })).toBeVisible();
  await expect(page.getByRole("heading", { name: deCommon.tenantInactive.title })).toHaveCount(0);
  expect(errors).toEqual({ consoleErrors: [], pageErrors: [], failedRequests: [] });
});
