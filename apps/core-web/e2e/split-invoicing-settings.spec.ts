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

  test("admin sees the flag but cannot change it (role matrix)", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const mocks = await mockSettingsPage(page, "ADMIN", false);
    await page.goto("/settings/finance");
    await expect(
      page.getByRole("checkbox", { name: copy.toggle }),
    ).toBeDisabled();
    await expect(
      page.getByTestId("split-invoicing-settings").getByText(copy.ownerOnly),
    ).toBeVisible();
    expect(mocks.patches).toEqual([]);
    await attach(page, testInfo, "split-invoicing-admin-read-only-de-1280");
  });

  test("warranty setting dialog of a brand fits a phone (AUT-4583, DE 375px)", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await mockSettingsPage(page, "OWNER", false);
    await page.route(
      AutoCorePage.apiRouteMatcher("/api/workshop/warranty-settings"),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            data: [
              {
                brandId: 7,
                brandName: "Demo",
                config: {
                  fields: [
                    { key: "vin", required: true },
                    { key: "faultCode", required: true, codes: ["F100", "F200"] },
                  ],
                  shares: { parts: 50 },
                  maxAmounts: {},
                },
              },
            ],
          }),
        });
      },
    );
    await page.goto("/settings/finance");

    const warranty = DE_SETTINGS.finance.warranty;
    await page.getByRole("button", { name: warranty.edit.replace("{{name}}", "Demo") }).click();
    const dialog = page.getByRole("dialog", { name: "Demo" });
    await expect(dialog.getByText(warranty.fields)).toBeVisible();
    expect(await pageOverflow(page), "page is wider than the screen").toBeLessThanOrEqual(0);
    expect(await dialog.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
    await attach(page, testInfo, "aut-4583-warranty-setting-dialog-de-375");
  });
});
