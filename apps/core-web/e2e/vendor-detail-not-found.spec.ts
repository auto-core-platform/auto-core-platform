import { test, expect } from "@playwright/test";
import { DE_FINANCE } from "./helpers/de-finance";
import { AutoCorePage } from "./pom/AutoCorePage";
import { expectNoPageScroll } from "./utils/phone-layout";
import { trackErrors } from "./utils/track-errors";

const detail = DE_FINANCE.vendors.detail;
const UNKNOWN_ID = "00000000-0000-0000-0000-000000000000";

const viewports = [
  { name: "375", width: 375, height: 812 },
  { name: "1280", width: 1280, height: 720 },
] as const;

for (const viewport of viewports) {
  test.describe(`AUT-1838 vendor detail not found (${viewport.name}px)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) => route.fulfill({ json: [] }));
      await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), (route) => route.fulfill({ json: [] }));
    });

    test(`WHEN the API answers 404 for an unknown vendor THEN not-found text and a link to the list are shown (${viewport.name})`, async ({
      page,
    }, testInfo) => {
      const errors = trackErrors(page, { status: 404, urlSuffix: `/api/vendors/${UNKNOWN_ID}` });
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${UNKNOWN_ID}`), (route) =>
        route.fulfill({ status: 404, json: { statusCode: 404, code: "HTTP_404", message: "Vendor not found" } }),
      );
      await new AutoCorePage(page, detail.notFound).navigate(`/vendors/${UNKNOWN_ID}`);

      await expect(page.getByText(detail.notFound)).toBeVisible();
      await expect(page.getByText(/unerwarteter Fehler/)).toHaveCount(0);
      const link = page.getByRole("link", { name: detail.backToList });
      await expect(link).toBeVisible();
      if (viewport.width < 768) {
        await expectNoPageScroll(page);
        expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
      await testInfo.attach(`vendor-detail-not-found-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      expect(errors).toEqual([]);
    });
  });
}
