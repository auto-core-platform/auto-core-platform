import { test, expect } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import { createMockCustomer } from "./utils/mock-factories";
import { mockCursorList } from "./utils/cursor-list-mock";
import { DE_CUSTOMERS } from "./helpers/de-customers";

/**
 * AUT-2619: the API now answers invalid paging values with 400 INVALID_PAGINATION. The customer list must keep
 * sending only valid values (positive integer limit within 1..100, no page/pageSize in cursor mode) and render.
 */
test.describe("Customer list paging parameters (AUT-2619)", () => {
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 375, height: 800 },
  ]) {
    test(`sends only valid paging values at ${viewport.width}px`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({
        width: viewport.width,
        height: viewport.height,
      });
      const rows = Array.from({ length: 3 }, (_, index) =>
        createMockCustomer({
          id: `cust-paging-${index}`,
          first_name: "Kunde",
          last_name: `Seite${index + 1}`,
          email: `paging-${index}@example.at`,
        }),
      );
      const requests = await mockCursorList(page, {
        path: "/api/customers",
        rows,
      });

      await new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer).navigate(
        "/customers",
      );
      await expect(
        page.locator('[data-table-row="true"]').first(),
      ).toBeVisible();
      await expect(page.getByText("Kunde Seite1").first()).toBeVisible();

      expect(requests.list.length).toBeGreaterThan(0);
      for (const request of requests.list) {
        const limit = request.searchParams.get("limit");
        expect(limit).toMatch(/^[1-9]\d*$/);
        expect(Number(limit)).toBeLessThanOrEqual(100);
        expect(request.searchParams.has("page")).toBe(false);
        expect(request.searchParams.has("pageSize")).toBe(false);
      }

      await testInfo.attach(
        `customers-list-valid-paging-de-${viewport.width}`,
        { body: await page.screenshot(), contentType: "image/png" },
      );
    });
  }
});
