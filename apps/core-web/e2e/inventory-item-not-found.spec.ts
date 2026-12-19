import { test, expect, type Page } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import { mockCursorList } from "./utils/cursor-list-mock";
import { inventoryHistoryPage } from "./helpers/inventory-history-page";
import { createMockInventoryItem } from "./utils/mock-factories";
import { ensureDefaultScopeContextHandshake } from "./utils/scope-context-handshake";
import { pageOverflow } from "./utils/phone-layout";

/** AUT-2680: invalid or unknown article links show "Artikel nicht gefunden", no failed requests. */
const KNOWN_ID = "1d0554e6-309b-4817-8cc2-c85889a17488";
const UNKNOWN_ID = "9a1b2c3d-0000-4000-8000-00000000abcd";

async function setup(page: Page) {
  await page.addInitScript(() =>
    window.localStorage.setItem("e2e-active-role", "ADMIN"),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/auth/session"), (route) =>
    route.fulfill({
      json: {
        user: { id: "u1", email: "user@example.invalid" },
        tenant: { id: "t1", name: "Demo" },
        activeRole: "ADMIN",
      },
    }),
  );
  await ensureDefaultScopeContextHandshake(page);
  for (const path of ["/api/me/sites", "/api/saved-views"]) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ json: [] }),
    );
  }
  await mockCursorList(page, { path: "/api/inventory", rows: [] });
  await page.route(AutoCorePage.apiRouteMatcher("/api/inventory/locations"), (route) =>
    route.fulfill({ json: [] }),
  );
  const failed: string[] = [];
  page.on("response", (res) => {
    if (res.url().includes("/api/") && res.status() >= 400) {
      failed.push(`${res.status()} ${res.url()}`);
    }
  });
  return failed;
}

for (const width of [375, 1280] as const) {
  test.describe(`Article not found at ${width}px (AUT-2680)`, () => {
    test.use({ viewport: { width, height: 900 } });

    for (const path of ["/inventory/counts", "/inventory/counts/ledger", "/inventory/not-a-uuid"]) {
      test(`WHEN ${path} is opened THEN "Artikel nicht gefunden" with link to stock list and no failed request`, async ({
        page,
      }, testInfo) => {
        const failed = await setup(page);
        const itemRequests: string[] = [];
        page.on("request", (req) => {
          if (/\/api\/inventory\/(?!locations)[^/?]+/.test(req.url())) itemRequests.push(req.url());
        });
        await page.goto(path);
        await expect(page.getByText("Artikel nicht gefunden")).toBeVisible();
        const back = page.getByRole("link", { name: "Zurück zum Lager" });
        await expect(back).toHaveAttribute("href", "/inventory");
        await expect(page.locator("body")).not.toContainText("konnte nicht geladen werden");
        await expect(page.locator("body")).not.toContainText("Artikeldetails nicht verfügbar");
        expect(await pageOverflow(page)).toBe(0);
        expect(itemRequests).toEqual([]);
        expect(failed).toEqual([]);
        await testInfo.attach(
          `item-not-found-invalid-${path.replace(/\W+/g, "-").replace(/^-|-$/g, "")}-de-${width}`,
          { body: await page.screenshot(), contentType: "image/png" },
        );
      });
    }

    test("WHEN an unknown UUID is opened THEN the same page appears", async ({ page }, testInfo) => {
      await setup(page);
      await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${UNKNOWN_ID}`), (route) =>
        route.fulfill({ status: 404, json: { message: "Not Found", statusCode: 404 } }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${UNKNOWN_ID}/history`), (route) =>
        route.fulfill({ status: 404, json: { message: "Not Found", statusCode: 404 } }),
      );
      await page.goto(`/inventory/${UNKNOWN_ID}`);
      await expect(page.getByText("Artikel nicht gefunden")).toBeVisible();
      await expect(page.getByRole("link", { name: "Zurück zum Lager" })).toHaveAttribute("href", "/inventory");
      await expect(page.locator("body")).not.toContainText("konnte nicht geladen werden");
      await testInfo.attach(`item-not-found-unknown-uuid-de-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });

    test("WHEN a valid article is opened THEN the article page is unchanged", async ({ page }, testInfo) => {
      await setup(page);
      const item = createMockInventoryItem({ id: KNOWN_ID, sku: "OF-1007-MAH", name: "Ölfilter" });
      await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${KNOWN_ID}`), (route) =>
        route.fulfill({ json: item }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${KNOWN_ID}/history`), (route) =>
        route.fulfill({ json: inventoryHistoryPage([]) }),
      );
      for (const suffix of ["stock-by-location", "stock-other-sites"]) {
        await page.route(AutoCorePage.apiRouteMatcher(`/api/inventory/${KNOWN_ID}/${suffix}`), (route) =>
          route.fulfill({ json: [] }),
        );
      }
      await page.goto(`/inventory/${KNOWN_ID}`);
      await expect(page).toHaveURL(new RegExp(`/inventory/${KNOWN_ID}/ledger`));
      await expect(page.getByText("OF-1007-MAH").first()).toBeVisible();
      await expect(page.getByText("Artikel nicht gefunden")).toHaveCount(0);
      await testInfo.attach(`item-valid-article-de-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });
  });
}
