import { test, expect } from "@playwright/test";
import deCommon from "../../../locales/de/common.json" with { type: "json" };

/** AUT-1505: a member of a deactivated tenant sees an explanation, not a silent login loop. */

for (const viewport of [
  { name: "desktop", width: 1280, height: 800 },
  { name: "375", width: 375, height: 812 },
]) {
  test(`member of inactive tenant sees the deactivation notice (${viewport.name})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.addInitScript(() => window.localStorage.setItem("e2e-no-membership", "tenant-inactive"));
    await page.goto("/customers");

    await expect(page.getByRole("heading", { name: deCommon.tenantInactive.title })).toBeVisible();
    await expect(page.getByText(deCommon.tenantInactive.description)).toBeVisible();
    const signOut = page.getByRole("button", { name: deCommon.tenantInactive.signOut });
    await expect(signOut).toBeVisible();
    expect((await signOut.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await expect(page).toHaveURL(/\/customers/);
    await testInfo.attach(`tenant-inactive-notice-de-${viewport.name}`, {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });
}
