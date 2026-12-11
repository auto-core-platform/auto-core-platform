import { test, expect, type Page } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import { trackErrors } from "./utils/track-errors";
import { createMockVendor } from "./utils/mock-factories";

const VENDOR_ID = "vendor-open-orders-1";
const vienna = { id: "site-wien", code: "WIEN", name: "Wien", legalEntityId: "le-1" };
const graz = { id: "site-graz", code: "GRAZ", name: "Graz", legalEntityId: "le-1" };

const order = (n: number, status: string, site: { id: string; name: string }) => ({
  id: `po-${n}`,
  order_number: `PO-2026-000${n}`,
  status,
  createdAt: "2026-01-05T10:00:00.000Z",
  site: { id: site.id, name: site.name },
  items: [{ id: `i-${n}`, quantity: "2", unit_cost: "10" }],
});

const meta = (totalCount: number, pageCount = 1, page = 1) => ({
  page,
  pageSize: 20,
  totalCount,
  pageCount,
  hasMore: page < pageCount,
});

/** `orders` is the full open list; the mock honours the siteId filter and records requested pages. */
async function mockVendor(page: Page, orders: ReturnType<typeof order>[], pageCount = 1) {
  const requests: URL[] = [];
  const vendor = { ...createMockVendor({ id: VENDOR_ID, name: "Bosch Parts Direct" }), purchase_invoices: [] };
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/open-orders`), (route) => {
    const url = new URL(route.request().url());
    requests.push(url);
    const siteId = url.searchParams.get("siteId");
    const rows = siteId ? orders.filter((o) => o.site.id === siteId) : orders;
    return route.fulfill({
      json: { data: rows, meta: meta(siteId ? rows.length : Math.max(rows.length, pageCount > 1 ? 45 : 0), pageCount, Number(url.searchParams.get("page") ?? 1)) },
    });
  });
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/articles`), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/bank-history`), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/payables`), (route) =>
    route.fulfill({ json: { open_amount: '0.00', overdue_amount: '0.00', open_count: 0, overdue_count: 0 } }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/invoices`), (route) =>
    route.fulfill({ json: { data: [], meta: { total: 0, page: 1, pageSize: 10, pageCount: 0 } } }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), (route) => route.fulfill({ json: vendor }));
  await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher("/api/stock-transfers/open-steps"), (route) => route.fulfill({ json: { count: 0 } }));
  await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) => route.fulfill({ json: [vienna, graz] }));
  return requests;
}

for (const width of [375, 1280]) {
  test.describe(`AUT-1842 vendor open orders (${width}px)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 720 });
    });

    test(`WHEN open orders exist in two sites THEN both show with site and a filter narrows them (${width})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      const requests = await mockVendor(page, [order(5, "SENT", graz), order(6, "DRAFT", vienna)]);
      await new AutoCorePage(page, "Bosch Parts Direct").navigate(`/vendors/${VENDOR_ID}`);

      const card = page.getByTestId("vendor-open-orders");
      await expect(card.getByText("PO-2026-0005")).toBeVisible();
      await expect(card.getByText("PO-2026-0006")).toBeVisible();
      await expect(card.getByRole("columnheader", { name: "Standort" })).toBeVisible();
      await expect(card.getByText("2 offene Bestellungen")).toBeVisible();
      await card.scrollIntoViewIfNeeded();
      await testInfo.attach(`vendor-open-orders-all-sites-de-${width}`, { body: await card.screenshot(), contentType: "image/png" });

      await card.getByRole("combobox", { name: "Nach Standort filtern" }).click();
      await page.getByRole("option", { name: "Graz" }).click();
      await expect(card.getByText("PO-2026-0006")).toBeHidden();
      await expect(card.getByText("PO-2026-0005")).toBeVisible();
      expect(requests.at(-1)?.searchParams.get("siteId")).toBe(graz.id);
      await testInfo.attach(`vendor-open-orders-site-filtered-de-${width}`, { body: await card.screenshot(), contentType: "image/png" });
      expect(errors).toEqual([]);
    });

    test(`WHEN there are more open orders than one page THEN the pager shows the total and loads page 2 (${width})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      const requests = await mockVendor(page, [order(5, "SENT", graz)], 3);
      await new AutoCorePage(page, "Bosch Parts Direct").navigate(`/vendors/${VENDOR_ID}`);

      const card = page.getByTestId("vendor-open-orders");
      await expect(card.getByText("45 offene Bestellungen")).toBeVisible();
      await card.getByRole("button", { name: "Weiter" }).click();
      await expect(card.getByText("Seite 2 von 3")).toBeVisible();
      expect(requests.at(-1)?.searchParams.get("page")).toBe("2");
      await card.scrollIntoViewIfNeeded();
      await testInfo.attach(`vendor-open-orders-page-2-de-${width}`, { body: await card.screenshot(), contentType: "image/png" });
      expect(errors).toEqual([]);
    });

    test(`WHEN there are no open orders THEN the empty state shows (${width})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await mockVendor(page, []);
      await new AutoCorePage(page, "Bosch Parts Direct").navigate(`/vendors/${VENDOR_ID}`);

      const card = page.getByTestId("vendor-open-orders");
      await expect(card.getByText("Keine aktiven Bestellungen")).toBeVisible();
      await card.scrollIntoViewIfNeeded();
      await testInfo.attach(`vendor-open-orders-empty-de-${width}`, { body: await card.screenshot(), contentType: "image/png" });
      expect(errors).toEqual([]);
    });
  });
}
