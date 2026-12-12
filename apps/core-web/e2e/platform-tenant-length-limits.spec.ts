import { test, expect, type Page } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import { mockOnboarding } from "./helpers/platform-onboarding";
import { mockPlatformTenantHistory } from "./utils/platform-tenant-history-mock";
import dePlatform from "../../../locales/de/platform.json" with { type: "json" };

/** AUT-1510: tenant name and slug are length-limited; long names do not break the list layout. */

const longTenant = {
  id: "tenant-long",
  name: "A".repeat(3000),
  slug: "a".repeat(500),
  isActive: true,
  memberCount: 3,
  onboarding: mockOnboarding(["adminInvited"]),
  createdAt: "2026-04-23T10:00:00.000Z",
  updatedAt: "2026-04-23T10:00:00.000Z",
};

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

async function openPlatformTenants(page: Page) {
  await page.addInitScript(() => window.localStorage.setItem("e2e-platform-role", "SUPER_ADMIN"));
  await page.route(AutoCorePage.apiRouteMatcher("/api/platform/tenants"), (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: [longTenant], meta: { total: 1, page: 1, limit: 100, totalPages: 1 } }),
    }),
  );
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

test.describe("AUT-1510: length limits for tenant name and slug", () => {
  for (const viewport of [
    { name: "375", width: 375, height: 812 },
    { name: "desktop", width: 1280, height: 800 },
  ]) {
    test(`list: a 3000-character name does not widen the page (${viewport.name})`, async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openPlatformTenants(page);

      const name = page.getByText("A".repeat(3000)).first();
      await expect(name).toBeVisible();
      await expect(name).toHaveAttribute("title", "A".repeat(3000));
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
      expect(problems).toEqual([]);
      await testInfo.attach(`platform-tenant-long-name-list-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });
  }

  test("create dialog limits name to 120 and slug to 63 and shows remaining characters", async ({ page }, testInfo) => {
    const problems = watchForErrors(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await openPlatformTenants(page);

    await page.getByRole("button", { name: dePlatform.tenants.createButton }).click();
    await page.locator("#tenant-name").fill("B".repeat(3000));
    await page.locator("#tenant-slug").fill("b".repeat(500));

    await expect(page.locator("#tenant-name")).toHaveValue("B".repeat(120));
    await expect(page.locator("#tenant-slug")).toHaveValue("b".repeat(63));
    await expect(page.locator("#tenant-name-count")).toHaveText("Noch 0 Zeichen");
    await expect(page.locator("#tenant-slug-count")).toHaveText("Noch 0 Zeichen");
    expect(problems).toEqual([]);
    await testInfo.attach("platform-tenant-create-limits-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });
});
