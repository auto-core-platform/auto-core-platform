import { test, expect } from "@playwright/test";
import { createPlatformMockTenant, mockPlatformTenants, openTenantDetail, watchForErrors } from "./utils/platform-tenants-mock";
import dePlatform from "../../../locales/de/platform.json" with { type: "json" };

/** AUT-1510: tenant name and slug are length-limited; long names do not break the list layout. */

const LEFT_ZERO = "Noch 0 Zeichen";

test.describe("AUT-1510: length limits for tenant name and slug", () => {
  for (const viewport of [
    { name: "375", width: 375, height: 812 },
    { name: "768", width: 768, height: 1024 },
    { name: "desktop", width: 1280, height: 800 },
  ]) {
    test(`list: a 3000-character name does not widen the page (${viewport.name})`, async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await mockPlatformTenants(page, [createPlatformMockTenant({ name: "A".repeat(3000), slug: "a".repeat(500) })]);
      await page.goto("/platform/tenants");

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
    await mockPlatformTenants(page, [createPlatformMockTenant()]);
    await page.goto("/platform/tenants");

    await page.getByRole("button", { name: dePlatform.tenants.createButton }).click();
    await page.locator("#tenant-name").fill("B".repeat(3000));
    await page.locator("#tenant-slug").fill("b".repeat(500));

    await expect(page.locator("#tenant-name")).toHaveValue("B".repeat(120));
    await expect(page.locator("#tenant-slug")).toHaveValue("b".repeat(63));
    await expect(page.locator("#tenant-name-count")).toHaveText(LEFT_ZERO);
    await expect(page.locator("#tenant-slug-count")).toHaveText(LEFT_ZERO);
    expect(problems).toEqual([]);
    await testInfo.attach("platform-tenant-create-limits-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });

  test("edit dialog limits name to 120 and slug to 63 and shows remaining characters", async ({ page }, testInfo) => {
    const problems = watchForErrors(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await mockPlatformTenants(page, [createPlatformMockTenant()]);
    await openTenantDetail(page, "Default Workshop");

    await page.locator("#tenant-edit-name").fill("C".repeat(3000));
    await page.locator("#tenant-edit-slug").fill("c".repeat(500));

    await expect(page.locator("#tenant-edit-name")).toHaveValue("C".repeat(120));
    await expect(page.locator("#tenant-edit-slug")).toHaveValue("c".repeat(63));
    await expect(page.locator("#tenant-edit-name-count")).toHaveText(LEFT_ZERO);
    await expect(page.locator("#tenant-edit-slug-count")).toHaveText(LEFT_ZERO);
    expect(problems).toEqual([]);
    await testInfo.attach("platform-tenant-edit-limits-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });
});
