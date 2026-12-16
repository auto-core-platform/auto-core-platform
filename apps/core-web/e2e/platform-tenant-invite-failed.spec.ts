import { test, expect, type Page } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import { mockOnboarding } from "./helpers/platform-onboarding";
import { mockPlatformTenantHistory } from "./utils/platform-tenant-history-mock";
import dePlatform from "../../../locales/de/platform.json" with { type: "json" };

/** AUT-2384: a failed first-admin invitation after create shows one toast naming both facts. */

const ADMIN_EMAIL = "chef@autohaus-gruber.example";
const created = {
  id: "tenant-2",
  name: "Autohaus Gruber",
  slug: "autohaus-gruber",
  isActive: true,
  memberCount: 0,
  onboarding: mockOnboarding([]),
  createdAt: "2026-04-23T10:00:00.000Z",
  updatedAt: "2026-04-23T10:00:00.000Z",
};

async function openPlatformTenants(page: Page, invite: { status: number; body: unknown }) {
  await page.addInitScript(() => window.localStorage.setItem("e2e-platform-role", "SUPER_ADMIN"));
  await page.route(AutoCorePage.apiRouteMatcher("/api/platform/tenants"), async (route) => {
    if (route.request().method() === "POST") {
      await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify(created) });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 0 } }),
    });
  });
  await page.route(/\/api\/platform\/tenants\/[^/?]+\/members\/invite$/, (route) =>
    route.fulfill({ status: invite.status, contentType: "application/json", body: JSON.stringify(invite.body) }),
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

async function createWithAdmin(page: Page) {
  await page.getByRole("button", { name: dePlatform.tenants.createButton }).click();
  await page.locator("#tenant-name").fill(created.name);
  await page.locator("#tenant-slug").fill(created.slug);
  await page.locator("#tenant-admin-email").fill(ADMIN_EMAIL);
  await page.getByRole("button", { name: dePlatform.tenants.createDialog.submit }).click();
}

test.describe("AUT-2384: invitation fails after tenant create", () => {
  const failures = [
    { name: "idp-unavailable-503", status: 503, body: { statusCode: 503, code: "TENANT_MEMBER_IDP_UNAVAILABLE", message: "Service Unavailable" } },
    { name: "generic-400", status: 400, body: { statusCode: 400, code: "HTTP_400", message: "Bad Request" } },
  ];
  for (const failure of failures) {
    test(`shows exactly one toast: tenant created, invitation failed (${failure.name})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 });
      await openPlatformTenants(page, failure);
      await createWithAdmin(page);

      const toasts = page.locator("[data-sonner-toast]");
      await expect(toasts).toHaveCount(1);
      await expect(toasts.first()).toContainText(dePlatform.tenants.toast.createdInviteFailed.replace("{{email}}", ADMIN_EMAIL));
      await expect(toasts.first()).not.toContainText("Firebase");
      await testInfo.attach(`platform-tenant-invite-failed-${failure.name}-de-375`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });
  }

  test("success: tenant created and admin invited", async ({ page }, testInfo) => {
    await openPlatformTenants(page, { status: 200, body: {} });
    await createWithAdmin(page);

    await expect(page.locator("[data-sonner-toast]").filter({ hasText: dePlatform.tenants.toast.invited })).toBeVisible();
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: dePlatform.tenants.toast.createdInviteFailed.slice(0, 20) })).toHaveCount(0);
    await testInfo.attach("platform-tenant-invite-success-de", { body: await page.screenshot(), contentType: "image/png" });
  });
});
