import { test, expect, type Page } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import deInventory from "../../../locales/de/inventory.json" with { type: "json" };
import deSettings from "../../../locales/de/settings.json" with { type: "json" };
import { mockCursorList } from "./utils/cursor-list-mock";
import { mockCommonSettingsApi } from "./utils/settings-api-mocks";
import {
  createMockInventoryItem,
  createMockStorageLocation,
} from "./utils/mock-factories";

/**
 * AUT-2179: margin rules suggest the retail price when an item is created, and the settings page names where rules apply.
 * Demo data only; every API response is mocked.
 */
const copy = deInventory.addItemDialog;
const BIN = createMockStorageLocation({
  id: "loc-bin-1",
  code: "A-01",
  name: "Regal A, Fach 01",
  type: "bin",
});
type Suggestion = { retail_price: number | null; rule_name: string | null };

function collectProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`console: ${message.text()}`);
  });
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  page.on("requestfailed", (request) =>
    problems.push(`requestfailed: ${request.url()}`),
  );
  page.on("response", (response) => {
    if (response.status() >= 400)
      problems.push(`${response.status()}: ${response.url()}`);
  });
  return problems;
}

async function mockInventoryPage(page: Page, suggestion: Suggestion) {
  await page.addInitScript(() =>
    window.localStorage.setItem("acp:ui-language", "de"),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/brands"), (route) =>
    route.fulfill({
      json: {
        data: [],
        meta: { total: 0, page: 1, limit: 100, totalPages: 0 },
      },
    }),
  );
  for (const path of ["/api/me/sites", "/api/saved-views"]) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ json: [] }),
    );
  }
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/inventory/price-operations"),
    (route) =>
      route.fulfill({
        json: {
          data: [],
          meta: { limit: 50, hasNextPage: false, nextCursor: null },
        },
      }),
  );
  await page.route(/\/api\/inventory\/sku-lookup\//, (route) =>
    route.fulfill({ json: { exists: false, itemId: null } }),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/inventory/locations"),
    (route) => route.fulfill({ json: [BIN] }),
  );
  await mockCursorList(page, {
    path: "/api/inventory",
    rows: [createMockInventoryItem({ sku: "MOCK-SKU-001" })],
  });
  await page.route(/\/api\/margin-rules\/retail-suggestion/, (route) =>
    route.fulfill({ json: suggestion }),
  );
}

for (const { width, height } of [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
]) {
  test.describe(`Margin rule retail suggestion (AUT-2179) at ${width}px`, () => {
    test.use({ viewport: { width, height } });

    test("WHEN a cost is entered for a new item THEN the rule retail price is offered and applied with one click", async ({
      page,
    }, testInfo) => {
      const problems = collectProblems(page);
      await mockInventoryPage(page, {
        retail_price: 13.9,
        rule_name: "Kleinteile",
      });
      await page.goto("/inventory");
      await page.locator('[data-table-row="true"]').first().waitFor();
      await page.getByRole("button", { name: copy.trigger }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel(copy.costPrice).fill("8.4");
      const hint = dialog.getByTestId("retail-suggestion");
      await expect(hint).toContainText("Kleinteile");
      const apply = hint.getByRole("button", {
        name: deInventory.retailSuggestion.apply,
      });
      expect((await apply.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(
        44,
      );
      await testInfo.attach(`retail-suggestion-offered-de-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      await apply.click();
      await expect(dialog.getByLabel(copy.retailPrice)).toHaveValue("13.9");
      await expect(hint).toBeHidden();
      await testInfo.attach(`retail-suggestion-applied-de-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      expect(problems).toEqual([]);
    });

    test("WHEN no rule matches THEN no suggestion is shown", async ({
      page,
    }, testInfo) => {
      const problems = collectProblems(page);
      await mockInventoryPage(page, { retail_price: null, rule_name: null });
      await page.goto("/inventory");
      await page.locator('[data-table-row="true"]').first().waitFor();
      await page.getByRole("button", { name: copy.trigger }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel(copy.costPrice).fill("8.4");
      await expect(dialog.getByLabel(copy.costPrice)).toHaveValue("8.4");
      await expect(dialog.getByTestId("retail-suggestion")).toHaveCount(0);
      await testInfo.attach(`retail-suggestion-none-de-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      expect(problems).toEqual([]);
    });

    test("WHEN the margin rules settings open THEN they name where rules apply", async ({
      page,
    }, testInfo) => {
      await mockCommonSettingsApi(page);
      await page.route(
        AutoCorePage.apiRouteMatcher("/api/saved-views"),
        (route) => route.fulfill({ json: [] }),
      );
      await page.route(/\/api\/margin-rules(\/threshold)?(\?.*)?$/, (route) =>
        route.fulfill({
          json: route.request().url().includes("threshold")
            ? { thresholdPercent: 10 }
            : [],
        }),
      );
      await new AutoCorePage(page, "").navigate("/settings/margin-rules");
      await expect(page.getByTestId("margin-rules-applies-to")).toHaveText(
        deSettings.marginRules.activeRules.appliesTo,
      );
      await testInfo.attach(`margin-rules-applies-to-de-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });
  });
}
