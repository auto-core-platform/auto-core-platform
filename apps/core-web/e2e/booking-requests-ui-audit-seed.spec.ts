import { test, expect, type Page, type TestInfo } from "@playwright/test";
import deNav from "../../../locales/de/nav.json" with { type: "json" };
import deWorkshop from "../../../locales/de/workshop.json" with { type: "json" };
import seeded from "./fixtures/booking-requests-ui-audit-seed.json" with { type: "json" };
import { AutoCorePage } from "./pom/AutoCorePage";

/**
 * AUT-1897: the booking request list with the requests the UI audit seed creates. The API answer is captured
 * from the real seed (see `capturedWith` in the fixture); `ui-audit-booking.e2e-spec.ts` in core-api checks the
 * same six held requests against the database.
 */

// Shortly after the capture, so every captured hold is still running and the "1 h" hold is not yet expired.
const CAPTURE_TIME = new Date(new Date(seeded.capturedAt).getTime() + 60_000);

async function openSeededList(page: Page, width: number) {
  await page.addInitScript(() => {
    window.localStorage.setItem("e2e-online-booking-enabled", "true");
    window.localStorage.setItem("e2e-active-role", "SALES");
  });
  await page.clock.setFixedTime(CAPTURE_TIME);
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/online-booking/requests"),
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: seeded.items }),
      }),
  );
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/workshop/booking-requests");
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });
}

test.describe("AUT-1897: booking requests with UI audit seed data", () => {
  test("WHEN the seeded tenant opens the module THEN the nav entry is visible and the six seed requests are listed", async ({
    page,
  }, testInfo) => {
    await openSeededList(page, 1280);

    await test.step("seeded list at 1280px: nav entry and six requests", async () => {
      await expect(
        page.getByRole("heading", { name: deWorkshop.bookingRequests.title }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: deNav.modules.workshopBookingRequests }),
      ).toBeVisible();
      const cards = page.getByTestId("booking-request-card");
      await expect(cards).toHaveCount(6);
      for (const item of seeded.items) {
        await expect(
          page.getByText(item.customerName, { exact: true }).first(),
        ).toBeVisible();
      }
      await attach(page, testInfo, "booking-requests-ui-audit-seed-de-1280");
    });

    await test.step("seeded list at 375px: no overflow and 44px accept", async () => {
      await page.setViewportSize({ width: 375, height: 900 });
      await page.goto("/workshop/booking-requests");

      const cards = page.getByTestId("booking-request-card");
      await expect(cards).toHaveCount(6);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(overflow).toBe(false);
      const box = await cards
        .first()
        .getByRole("button", { name: deWorkshop.bookingRequests.accept })
        .boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(43.5);
      await attach(page, testInfo, "booking-requests-ui-audit-seed-de-375");
    });
  });
});
