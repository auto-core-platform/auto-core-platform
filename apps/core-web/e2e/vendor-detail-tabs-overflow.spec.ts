import { test, expect, type Page } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import { heightOf } from "./utils/height-of";
import { pageOverflow } from "./utils/phone-layout";
import { ensureDefaultScopeContextHandshake } from "./utils/scope-context-handshake";
import { trackErrors } from "./utils/track-errors";
import { createMockVendor } from "./utils/mock-factories";
import { NO_VENDOR_CREDITS } from "./utils/vendor-credit-mock";

const VENDOR_ID = "vendor-tabs-1";
const TAB_LABELS = ["Offene Bestellungen", "Rechnungen", "Marken", "Artikel", "Bestellweg"] as const;

async function mockVendor(page: Page) {
  await ensureDefaultScopeContextHandshake(page);
  const vendor = { ...createMockVendor({ id: VENDOR_ID, name: "Bosch Parts Direct" }), purchase_orders: [], purchase_invoices: [] };
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), (route) => route.fulfill({ json: vendor }));
  const article = {
    id: "a1",
    vendor_article_no: "BOS-0204114532",
    last_cost: "1234.5",
    last_cost_at: "2020-03-04T10:00:00Z",
    catalog_item: { id: "p1", sku: "0204114532", name: "Bremsbelagsatz Vorderachse" },
  };
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/articles`), (route) => route.fulfill({ json: [article] }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/open-orders`), (route) =>
    route.fulfill({ json: { data: [], meta: { page: 1, pageSize: 20, totalCount: 0, pageCount: 0, hasMore: false } } }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/bank-history`), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/payables`), (route) =>
    route.fulfill({ json: { open_amount: "0.00", overdue_amount: "0.00", open_count: 0, overdue_count: 0 } }),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/brands"), (route) => route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 25, totalPages: 1 } } }));
  await page.route(AutoCorePage.apiRouteMatcher("/api/vendor-credit-notes"), (route) => route.fulfill({ json: NO_VENDOR_CREDITS }));
  await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), (route) => route.fulfill({ json: [] }));
}

const viewports = [
  { name: "768", width: 768, height: 1024 },
  { name: "390", width: 390, height: 844 },
] as const;

for (const viewport of viewports) {
  test.describe(`AUT-1849 vendor detail tabs (${viewport.name}px, touch)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height }, hasTouch: true });

    test(`WHEN the vendor detail opens THEN the page does not overflow and every tab is reachable at 44px (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await mockVendor(page);
      await page.goto(`/vendors/${VENDOR_ID}`);

      const tabs = page.getByRole("tab");
      await expect(tabs).toHaveCount(5);
      expect(await pageOverflow(page)).toBe(0);
      expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);

      for (const label of TAB_LABELS) {
        const tab = page.getByRole("tab", { name: label, exact: true });
        await tab.scrollIntoViewIfNeeded();
        await expect(tab).toBeVisible();
        expect((await tab.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
      await page.getByRole("tab", { name: "Artikel", exact: true }).click();
      await expect(page.getByRole("tab", { name: "Artikel", exact: true })).toHaveAttribute("data-state", "active");
      expect(await pageOverflow(page)).toBe(0);

      await testInfo.attach(`vendor-detail-tabs-no-overflow-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      expect(errors).toEqual([]);
    });
  });
}

test.describe("AUT-3712 assign a supplier article (375px, touch)", () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true });

  test("WHEN Artikel zuordnen is opened THEN the dialog fits the phone and names what is missing", async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockVendor(page);
    await page.goto(`/vendors/${VENDOR_ID}?tab=articles`);

    // The price and both row actions are on screen without sideways scrolling.
    for (const name of ["Bremsbelagsatz Vorderachse ändern", "Bremsbelagsatz Vorderachse entfernen"]) {
      const action = page.getByRole("button", { name });
      await expect
        .poll(async () => {
          const box = await action.boundingBox();
          return Math.round((box?.x ?? 0) + (box?.width ?? 999));
        })
        .toBeLessThanOrEqual(375);
    }
    const assign = page.getByRole("button", { name: "Artikel zuordnen" });
    await expect.poll(heightOf(assign)).toBeGreaterThanOrEqual(44);
    await assign.click();

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByTestId("disabled-reason")).toHaveText("Teil auswählen");
    expect(await pageOverflow(page)).toBe(0);
    await testInfo.attach("vendor-article-assign-dialog-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    expect(errors).toEqual([]);
  });
});
