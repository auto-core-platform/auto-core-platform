import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import { DE_SETTINGS } from "./helpers/de-settings";
import {
  createMockFinanceSettings,
  createMockListResponse,
} from "./utils/mock-factories";
import { controlsShorterThan44, pageOverflow } from "./utils/phone-layout";

/** AUT-640: split invoicing flag (OWNER only) and the payers of warranty/goodwill lines, synthetic data only. */
const copy = DE_SETTINGS.finance.splitInvoicing;
const PAYER = {
  id: "payer-1",
  cost_bearer: "WARRANTY",
  brand_id: null,
  payer_customer_id: "cust-importer",
  payer_name: "Importer Beispiel GmbH",
  labor_price_group_id: null,
};

type Mocks = { patches: Array<Record<string, unknown>> };

async function mockSettingsPage(
  page: Page,
  role: "OWNER" | "ADMIN",
  enabled: boolean,
  payers: unknown[] = [],
): Promise<Mocks> {
  const mocks: Mocks = { patches: [] };
  let flag = enabled;
  await page.addInitScript(
    (activeRole) => window.localStorage.setItem("e2e-active-role", activeRole),
    role,
  );
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/finance/settings"),
    async (route) => {
      if (route.request().method() === "PATCH") {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        mocks.patches.push(body);
        if (typeof body.split_invoicing_enabled === "boolean")
          flag = body.split_invoicing_enabled;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ...createMockFinanceSettings(),
          split_invoicing_enabled: flag,
        }),
      });
    },
  );
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/finance/cost-bearer-payers"),
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(payers),
      });
    },
  );
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/finance/revenue-groups"),
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: "[]",
      });
    },
  );
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/brands"),
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(createMockListResponse([])),
      });
    },
  );
  return mocks;
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, {
    body: await page.screenshot(),
    contentType: "image/png",
  });
}

const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
] as const;

test.describe("Split invoicing settings (AUT-640)", () => {
  for (const viewport of VIEWPORTS) {
    test(`${viewport.width}px: owner switches the flag on and sees the payer panel (DE)`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      const mocks = await mockSettingsPage(page, "OWNER", false);
      await page.goto("/settings/finance");

      const toggle = page.getByRole("checkbox", { name: copy.toggle });
      await expect(toggle).not.toBeChecked();
      await expect(page.getByTestId("cost-bearer-payers-panel")).toHaveCount(0);
      await attach(
        page,
        testInfo,
        `split-invoicing-flag-off-owner-de-${viewport.width}`,
      );

      await toggle.click();
      await expect(page.getByTestId("cost-bearer-payers-panel")).toBeVisible();
      await expect(page.getByText(copy.payers.empty)).toBeVisible();
      expect(mocks.patches).toContainEqual({ split_invoicing_enabled: true });
      await attach(
        page,
        testInfo,
        `split-invoicing-flag-on-empty-payers-de-${viewport.width}`,
      );
      if (viewport.width < 600) {
        expect(
          await pageOverflow(page),
          "page is wider than the screen",
        ).toBeLessThanOrEqual(0);
        expect(
          await controlsShorterThan44(
            page.getByTestId("cost-bearer-payers-panel"),
          ),
        ).toEqual([]);
        // The checkbox itself is 16px; its label is the 44px touch target.
        const label = await page
          .locator('label[for="split-invoicing-enabled"]')
          .boundingBox();
        expect(label?.height ?? 0).toBeGreaterThanOrEqual(43.5);
      }
    });
  }

  test("flag on lists the configured payer by name (DE, 1280)", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockSettingsPage(page, "OWNER", true, [PAYER]);
    await page.goto("/settings/finance");
    await expect(page.getByTestId("cost-bearer-payer-list")).toContainText(
      "Importer Beispiel GmbH",
    );
    await attach(page, testInfo, "split-invoicing-payer-list-de-1280");
  });

  test("admin sees the flag but cannot change it (role matrix)", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const mocks = await mockSettingsPage(page, "ADMIN", false);
    await page.goto("/settings/finance");
    await expect(
      page.getByRole("checkbox", { name: copy.toggle }),
    ).toBeDisabled();
    await expect(page.getByText(copy.ownerOnly)).toBeVisible();
    expect(mocks.patches).toEqual([]);
    await attach(page, testInfo, "split-invoicing-admin-read-only-de-1280");
  });
});
