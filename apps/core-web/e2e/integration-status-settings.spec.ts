import { test, expect, type Page } from "@playwright/test";
import { DE_SETTINGS } from "./helpers/de-settings";
import { mockSettingsBootstrap } from "./helpers/settings-bootstrap";
import { trackErrors } from "./utils/track-errors";
import { AutoCorePage } from "./pom/AutoCorePage";

/** Integration status + "Test connection" for catalog adapters and voice translation (AUT-2187). */

const I = DE_SETTINGS.integration;
const V = DE_SETTINGS.vehicleData;
const VT = DE_SETTINGS.voiceTranslation;
const VIEWPORTS = [
  { name: "1280", width: 1280, height: 900 },
  { name: "375", width: 375, height: 812 },
];

const catalogSettings = {
  id: "settings-1",
  defaultIdentityAdapterId: null,
  defaultPartsAftermarketAdapterId: "sandbox-aftermarket-parts",
  defaultLaborAftermarketAdapterId: "sandbox-aftermarket-labor",
  defaultLaborCategoryId: null,
  defaultLaborCategory: null,
  awMinutes: 6,
  hasIdentityCredential: false,
  hasPartsAftermarketCredential: false,
  hasLaborAftermarketCredential: false,
  oemConcerns: [],
  updatedAt: "2026-12-01T10:00:00.000Z",
};

const json = (body: unknown, status = 200) => ({
  status,
  contentType: "application/json",
  body: JSON.stringify(body),
});

async function openAs(page: Page, role: string, path: string) {
  await page.addInitScript((r) => window.localStorage.setItem("e2e-active-role", r), role);
  await mockSettingsBootstrap(page);
  for (const apiPath of ["/api/me/sites", "/api/saved-views", "/api/workshop/holidays"]) {
    await page.route(AutoCorePage.apiRouteMatcher(apiPath), (route) => route.fulfill(json([])));
  }
  await page.route(AutoCorePage.apiRouteMatcher("/api/labor/categories"), (route) =>
    route.fulfill(json({ data: [] })),
  );
  await new AutoCorePage(page, DE_SETTINGS.page.title).navigate(path);
}

async function mockCatalog(
  page: Page,
  testResponse: { status: number; body: unknown },
  settings: typeof catalogSettings = catalogSettings,
) {
  const testCalls: string[] = [];
  await page.route(AutoCorePage.apiRouteMatcher("/api/settings/catalog-providers"), (route) =>
    route.fulfill(json(settings)),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/settings/catalog-providers/test-connection"), (route) => {
    testCalls.push(route.request().method());
    return route.fulfill(json(testResponse.body, testResponse.status));
  });
  return testCalls;
}

async function mockVoice(page: Page, hasCredential: boolean, testResponse: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher("/api/voice-translation/settings"), (route) =>
    route.fulfill(
      json({
        id: "v-1",
        targetLanguageCode: "de",
        googleProjectId: "proj-123",
        googleLocation: "global",
        hasGoogleCredential: hasCredential,
        updatedAt: "2026-12-01T10:00:00.000Z",
      }),
    ),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/voice-translation/settings/test-connection"), (route) =>
    route.fulfill(json(testResponse)),
  );
}

async function noHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(overflow).toBe(false);
}

const okTest = {
  checkedAt: "2026-12-11T10:00:00.000Z",
  checks: [
    { slot: "identity", adapterId: null, status: "not_configured", code: "not_configured" },
    { slot: "partsAftermarket", adapterId: "sandbox-aftermarket-parts", status: "ok", code: "ok" },
    { slot: "laborAftermarket", adapterId: "sandbox-aftermarket-labor", status: "ok", code: "ok" },
  ],
};

test.describe("Integration status: vehicle data (AUT-2187)", () => {
  for (const viewport of VIEWPORTS) {
    test(`shows what is missing without an identity adapter and tests the connection (${viewport.name}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const errors = trackErrors(page);
      const calls = await mockCatalog(page, { status: 200, body: okTest });
      await openAs(page, "OWNER", "/settings/vehicle-data");

      const block = page.getByTestId("integration-status");
      await expect(block.getByText(V.catalog.dependentIdentity)).toBeVisible();
      await expect(page.getByTestId("integration-status-badge")).toHaveText(I.status.notConfigured);
      await block.getByText(V.catalog.dependentIdentity).scrollIntoViewIfNeeded();
      await testInfo.attach(`vehicle-data-status-missing-identity-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });

      const testButton = block.getByRole("button", { name: I.test });
      expect((await testButton.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(viewport.width === 375 ? 44 : 30);
      await testButton.click();
      await expect(block.getByText(/Verbindung funktioniert/)).toHaveCount(0);
      await expect(block.getByRole("listitem")).toHaveCount(0);
      expect(calls).toEqual(["POST"]);
      await noHorizontalOverflow(page);
      expect(errors).toEqual([]);
    });
  }

  for (const viewport of VIEWPORTS) {
    test(`shows Verbunden without extra text when all adapters work (${viewport.name}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const errors = trackErrors(page);
      const allOk = {
        ...okTest,
        checks: okTest.checks.map((c) => ({ ...c, adapterId: `sandbox-${c.slot}`, status: "ok", code: "ok" })),
      };
      await mockCatalog(page, { status: 200, body: allOk }, {
        ...catalogSettings,
        defaultIdentityAdapterId: "sandbox-vehicle-identity",
      });
      await openAs(page, "OWNER", "/settings/vehicle-data");

      const block = page.getByTestId("integration-status");
      await expect(page.getByTestId("integration-status-badge")).toHaveText(I.status.configured);
      await block.getByRole("button", { name: I.test }).click();
      await expect(page.getByTestId("integration-status-badge")).toHaveText(I.status.connected);
      await expect(block.getByRole("listitem")).toHaveCount(0);
      await expect(block.getByText(V.catalog.dependentIdentity)).toHaveCount(0);
      await noHorizontalOverflow(page);
      await block.scrollIntoViewIfNeeded();
      await testInfo.attach(`vehicle-data-connected-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      expect(errors).toEqual([]);
    });
  }

  test("shows a plain-language error for an unusable adapter and no developer names", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await mockCatalog(page, {
      status: 200,
      body: {
        ...okTest,
        checks: okTest.checks.map((c) =>
          c.slot === "laborAftermarket" ? { ...c, status: "error", code: "adapter_unknown" } : c,
        ),
      },
    });
    await openAs(page, "ADMIN", "/settings/vehicle-data");

    await expect(page.getByText(/Sandbox/)).toHaveCount(0);
    await page.getByRole("button", { name: I.test }).click();
    await expect(page.getByTestId("integration-status-badge")).toHaveText(I.status.error);
    await expect(page.getByText(I.result.adapter_unknown)).toBeVisible();
    await page.getByTestId("integration-status").scrollIntoViewIfNeeded();
    await testInfo.attach("vehicle-data-test-error-de-375", { body: await page.screenshot(), contentType: "image/png" });
  });

  test("shows a plain error when the test request fails", async ({ page }, testInfo) => {
    const errors = trackErrors(page, { status: 500, urlSuffix: "/api/settings/catalog-providers/test-connection" });
    await mockCatalog(page, { status: 500, body: { message: "boom" } });
    await openAs(page, "OWNER", "/settings/vehicle-data");

    await page.getByRole("button", { name: I.test }).click();
    await expect(page.getByText(I.result.test_request_failed)).toBeVisible();
    await page.getByTestId("integration-status").scrollIntoViewIfNeeded();
    await testInfo.attach("vehicle-data-test-request-failed-de-1280", { body: await page.screenshot(), contentType: "image/png" });
    expect(errors.filter((e) => !e.includes("500"))).toEqual([]);
  });

  test("role without access sees no status block and fires no test request", async ({ page }) => {
    const calls = await mockCatalog(page, { status: 200, body: okTest });
    await openAs(page, "SALES", "/settings/vehicle-data");

    await expect(page.getByRole("heading", { name: DE_SETTINGS.page.title }).first()).toBeVisible();
    await expect(page.getByTestId("integration-status")).toHaveCount(0);
    await expect(page.getByRole("button", { name: I.test })).toHaveCount(0);
    expect(calls).toEqual([]);
  });
});

test.describe("Integration status: voice translation (AUT-2187)", () => {
  for (const viewport of VIEWPORTS) {
    test(`names who is affected when not configured (${viewport.name}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await mockVoice(page, false, { status: "not_configured", code: "not_configured", checkedAt: "2026-12-11T10:00:00.000Z" });
      await openAs(page, "OWNER", "/settings/voice-translation");

      const block = page.getByTestId("integration-status");
      await expect(block.getByText(VT.dependentFeatures)).toBeVisible();
      await expect(page.getByTestId("integration-status-badge")).toHaveText(I.status.notConfigured);
      await block.getByRole("button", { name: I.test }).click();
      await expect(block.getByText(/Nicht eingerichtet/)).toHaveCount(0);
      await noHorizontalOverflow(page);
      await block.scrollIntoViewIfNeeded();
      await testInfo.attach(`voice-translation-not-configured-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });
  }

  test("shows connected after a successful test", async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockVoice(page, true, { status: "ok", code: "ok", checkedAt: "2026-12-11T10:00:00.000Z" });
    await openAs(page, "OWNER", "/settings/voice-translation");

    await expect(page.getByTestId("integration-status-badge")).toHaveText(I.status.configured);
    await page.getByRole("button", { name: I.test }).click();
    await expect(page.getByTestId("integration-status-badge")).toHaveText(I.status.connected);
    await expect(page.getByText(/Verbindung funktioniert/)).toHaveCount(0);
    await page.getByTestId("integration-status").scrollIntoViewIfNeeded();
    await testInfo.attach("voice-translation-connected-de-1280", { body: await page.screenshot(), contentType: "image/png" });
    expect(errors).toEqual([]);
  });

  test("shows a plain error when Google rejects the credentials", async ({ page }, testInfo) => {
    await mockVoice(page, true, { status: "error", code: "provider_rejected", checkedAt: "2026-12-11T10:00:00.000Z" });
    await openAs(page, "ADMIN", "/settings/voice-translation");

    await page.getByRole("button", { name: I.test }).click();
    await expect(page.getByTestId("integration-status-badge")).toHaveText(I.status.error);
    await expect(page.getByText(I.result.provider_rejected)).toBeVisible();
    await page.getByTestId("integration-status").scrollIntoViewIfNeeded();
    await testInfo.attach("voice-translation-error-de-1280", { body: await page.screenshot(), contentType: "image/png" });
  });
});

test.describe("Settings sub-pages explain themselves (AUT-2188)", () => {
  test("vehicle data shows no subtitle or help paragraphs, only the labor category hint", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const errors = trackErrors(page);
    await mockCatalog(page, { status: 200, body: okTest });
    await openAs(page, "OWNER", "/settings/vehicle-data");

    await expect(page.getByRole("heading", { level: 1, name: DE_SETTINGS.tabs.vehicleData })).toBeVisible();
    await expect(page.getByText(DE_SETTINGS.descriptions.vehicleData)).toHaveCount(0);
    await expect(page.getByText(DE_SETTINGS.vehicleData.catalog.identityAdapterHint)).toHaveCount(0);
    await page.getByRole("button", { name: V.catalog.defaultLaborCategoryInfoAria }).click();
    await expect(page.getByText(V.catalog.defaultLaborCategoryHint)).toBeVisible();
    await noHorizontalOverflow(page);
    await testInfo.attach("vehicle-data-no-subtitle-de-375", { body: await page.screenshot(), contentType: "image/png" });
    expect(errors).toEqual([]);
  });

  test("voice translation shows no subtitle or purpose sentence, only the target language hint", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const errors = trackErrors(page);
    await mockVoice(page, true, okTest);
    await openAs(page, "OWNER", "/settings/voice-translation");

    await expect(page.getByRole("heading", { level: 1, name: DE_SETTINGS.tabs.voiceTranslation })).toBeVisible();
    await expect(page.getByText(DE_SETTINGS.descriptions.voiceTranslation)).toHaveCount(0);
    await page.getByRole("button", { name: VT.targetLanguageInfoAria }).click();
    await expect(page.getByText(VT.targetLanguageHint)).toBeVisible();
    await noHorizontalOverflow(page);
    await testInfo.attach("voice-translation-no-subtitle-de-375", { body: await page.screenshot(), contentType: "image/png" });
    expect(errors).toEqual([]);
  });
});

test.describe("Settings pages show no subtitle under the title (AUT-2617)", () => {
  const sections = ["hours", "labor", "finance", "scanner", "webhooks"] as const;
  for (const width of [375, 1280] as const) {
    for (const path of sections) {
      test(`/settings/${path} has no subtitle at ${width}px`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height: 900 });
        await page.route(/\/api\//, (route) =>
          route.fulfill(json({ data: [], items: [], nextCursor: null, meta: { total: 0, topLevelCount: 0, childCount: 0 } })),
        );
        await page.route(AutoCorePage.apiRouteMatcher("/api/workshop/settings"), (route) =>
          route.fulfill(
            json({
              timezone: "Europe/Vienna",
              slotMinutes: 60,
              holidayCountryIso: "AT",
              holidaySubdivisionCode: null,
              openingHours: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, isClosed: weekday >= 6, openTime: "07:30", closeTime: "17:00" })),
            }),
          ),
        );
        // AUT-3975: the labor tab reads this setting; the catch-all shape above does not fit it.
        await page.route(AutoCorePage.apiRouteMatcher("/api/reports/workshop-kpi-person-report"), (route) =>
          route.fulfill(json({ enabled: false, basis: null, enabled_at: null, enabled_by_name: null, countries: ["AT"] })),
        );
        // AUT-3993: the finance tab reads the loaner cost settings; the catch-all shape above does not fit them.
        await page.route(AutoCorePage.apiRouteMatcher("/api/workshop/loaner-charge-settings"), (route) =>
          route.fulfill(
            json({
              fuelPriceCentsPerLiter: null,
              fuelFlatFeeCents: null,
              nonTaxableRevenueGroupId: null,
              taxTypes: {
                FUEL: "STANDARD",
                EXTRA_KM: "STANDARD",
                CLEANING: "STANDARD",
                TOLL: "STANDARD",
                FINE: "NON_TAXABLE",
                FINE_HANDLING: "STANDARD",
                DAMAGE: "NON_TAXABLE",
              },
            }),
          ),
        );
        await openAs(page, "OWNER", `/settings/${path}`);

        await expect(page.getByRole("heading", { level: 1, name: DE_SETTINGS.tabs[path] })).toBeVisible();
        await expect(page.getByText(DE_SETTINGS.descriptions[path], { exact: true })).toHaveCount(0);
        await testInfo.attach(`settings-${path}-no-subtitle-de-${width}`, { body: await page.screenshot(), contentType: "image/png" });
      });
    }
  }
});

test.describe("Settings employees page addresses users with Sie (AUT-2617)", () => {
  test("/settings/employees shows the Sie hint and no du at 375px", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.route(/\/api\//, (route) => route.fulfill(json({ data: [], items: [], nextCursor: null })));
    await openAs(page, "OWNER", "/settings/employees");

    await expect(page.getByText(DE_SETTINGS.employees.movedHint)).toBeVisible();
    await expect(page.getByText("Mitarbeiter werden unter Personal gepflegt.")).toBeVisible();
    await expect(page.getByRole("main").getByText(/\bdu\b/i)).toHaveCount(0);
    await testInfo.attach("settings-employees-sie-de-375", { body: await page.screenshot(), contentType: "image/png" });
  });
});
