import { test, expect, type Page } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import { mockOnboarding } from "./helpers/platform-onboarding";
import dePlatform from "../../../locales/de/platform.json" with { type: "json" };
import enPlatform from "../../../locales/en/platform.json" with { type: "json" };

/** AUT-1508: a taken tenant slug is a field error naming the existing tenant, with a free suggestion. */

const SLUG_TAKEN = "PLATFORM_TENANT_SLUG_TAKEN";
const T = dePlatform.tenants;

const tenants = [
  {
    id: "tenant-1",
    name: "Default Workshop",
    slug: "default-workshop",
    isActive: true,
    memberCount: 3,
    hasOwner: true,
    onboarding: mockOnboarding(['adminInvited']),
    createdAt: "2026-04-23T10:00:00.000Z",
    updatedAt: "2026-04-23T10:00:00.000Z",
  },
];

async function openTenants(page: Page) {
  await page.addInitScript(() => window.localStorage.setItem("e2e-platform-role", "SUPER_ADMIN"));
  await page.route(AutoCorePage.apiRouteMatcher("/api/platform/tenants"), async (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as { name: string; slug: string };
      if (body.slug === "default-workshop") {
        await route.fulfill({
          status: 409,
          contentType: "application/json",
          body: JSON.stringify({
            statusCode: 409,
            code: SLUG_TAKEN,
            message: "x",
            existingTenantName: "Default Workshop",
            suggestedSlug: "default-workshop-2",
          }),
        });
        return;
      }
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ ...tenants[0], id: "tenant-new", name: body.name, slug: body.slug, memberCount: 0 }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: tenants, meta: { total: 1, page: 1, limit: 100, totalPages: 1 } }),
    });
  });
  await page.route(AutoCorePage.apiRouteMatcher("/api/platform/tenants/tenant-1"), async (route) => {
    await route.fulfill({
      status: 409,
      contentType: "application/json",
      body: JSON.stringify({
        statusCode: 409,
        code: SLUG_TAKEN,
        message: "x",
        existingTenantName: "Other Workshop",
        suggestedSlug: "other-workshop-2",
      }),
    });
  });
  await new AutoCorePage(page, T.pageTitle).navigate("/platform/tenants");
}

/** Console errors and uncaught page errors; the expected 409 and unmocked shell calls only log "Failed to load resource". */
function trackConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) {
      errors.push(`console: ${message.text()}`);
    }
  });
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
}

for (const viewport of [
  { name: "1280", width: 1280, height: 800 },
  { name: "375", width: 375, height: 812 },
]) {
  test.describe(`AUT-1508 slug taken (${viewport.name}px)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
    });

    test("create: taken slug shows field error with tenant name; suggestion creates the tenant", async ({ page }, testInfo) => {
      const consoleErrors = trackConsoleErrors(page);
      await openTenants(page);

      await page.getByRole("button", { name: T.createButton }).click();
      const dialog = page.getByRole("dialog", { name: T.createDialog.title });
      await dialog.getByLabel(T.form.name, { exact: true }).fill("Second Workshop");
      await dialog.getByLabel(T.form.slug).fill("Default-Workshop");
      await dialog.getByRole("button", { name: T.createDialog.submit }).click();

      const alert = dialog.getByRole("alert");
      await expect(alert).toContainText("Dieser Kurzname ist schon vergeben (Mandant „Default Workshop“).");
      await expect(dialog.getByLabel(T.form.slug)).toHaveAttribute("aria-invalid", "true");
      await expect(dialog).toBeVisible();
      const suggestion = dialog.getByRole("button", { name: T.form.useSuggestedSlug.replace("{{slug}}", "default-workshop-2") });
      expect((await suggestion.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      await testInfo.attach(`platform-tenant-slug-taken-create-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });

      await suggestion.click();
      await expect(dialog.getByLabel(T.form.slug)).toHaveValue("default-workshop-2");
      await expect(alert).toHaveCount(0);
      await dialog.getByRole("button", { name: T.createDialog.submit }).click();
      await expect(page.getByRole("dialog", { name: T.editSheet.title })).toBeVisible();
      expect(consoleErrors).toEqual([]);
    });

    test("edit: taken slug shows field error with tenant name", async ({ page }, testInfo) => {
      const consoleErrors = trackConsoleErrors(page);
      await openTenants(page);
      await page.getByText("Default Workshop").first().click();
      const sheet = page.getByRole("dialog", { name: T.editSheet.title });
      await sheet.getByLabel(T.form.slug).fill("other-workshop");
      await sheet.getByRole("button", { name: T.editSheet.submit }).click();
      await expect(sheet.getByRole("alert")).toContainText("Mandant „Other Workshop“");
      await testInfo.attach(`platform-tenant-slug-taken-edit-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      // Closing the sheet and reopening the tenant must not keep the stale slug error.
      await page.keyboard.press("Escape");
      await expect(sheet).toBeHidden();
      await page.getByText("Default Workshop").first().click();
      await expect(sheet.getByLabel(T.form.slug)).toHaveValue("default-workshop");
      await expect(sheet.getByRole("alert")).toHaveCount(0);
      expect(consoleErrors).toEqual([]);
    });
  });
}

test("create: taken slug error is shown in English", async ({ page }, testInfo) => {
  await page.addInitScript(() => window.localStorage.setItem("acp:ui-language", "en"));
  await openTenants(page);
  await page.getByRole("button", { name: enPlatform.tenants.createButton }).click();
  const dialog = page.getByRole("dialog", { name: enPlatform.tenants.createDialog.title });
  await dialog.getByLabel(enPlatform.tenants.form.name, { exact: true }).fill("Second Workshop");
  await dialog.getByLabel(enPlatform.tenants.form.slug).fill("default-workshop");
  await dialog.getByRole("button", { name: enPlatform.tenants.createDialog.submit }).click();
  await expect(dialog.getByRole("alert")).toContainText('This short name is already taken (tenant "Default Workshop").');
  await testInfo.attach("platform-tenant-slug-taken-create-en", {
    body: await page.screenshot(),
    contentType: "image/png",
  });
});
