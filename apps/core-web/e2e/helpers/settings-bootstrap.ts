import type { Page } from "@playwright/test";
import { AutoCorePage } from "../pom/AutoCorePage";
import { createMockFinanceSettings, createMockListResponse } from "../utils/mock-factories";

/** Settings loads these endpoints on mount, whichever tab is open. */
export async function mockSettingsBootstrap(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher("/api/finance/settings"), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(createMockFinanceSettings()),
    });
  });
  await page.route(AutoCorePage.apiRouteMatcher("/api/finance/revenue-groups"), async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
  });
  await page.route(AutoCorePage.apiRouteMatcher("/api/brands"), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(createMockListResponse([])),
    });
  });
  await page.route(AutoCorePage.apiRouteMatcher("/api/inventory/locations/tree"), async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
  });
}
