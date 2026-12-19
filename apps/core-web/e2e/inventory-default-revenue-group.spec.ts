import { test, expect, type Page } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import { mockCursorList } from "./utils/cursor-list-mock";
import { inventoryHistoryPage } from "./helpers/inventory-history-page";
import {
  createMockInventoryItem,
  createMockRevenueGroup,
} from "./utils/mock-factories";
import { ensureDefaultScopeContextHandshake } from "./utils/scope-context-handshake";
import { mockRevenueGroupTaxRates } from "./utils/settings-api-mocks";
import { pageOverflow } from "./utils/phone-layout";
import { trackErrors } from "./utils/track-errors";
import deSettings from "../../../locales/de/settings.json" with { type: "json" };
import deInventory from "../../../locales/de/inventory.json" with { type: "json" };

/** AUT-2168: exactly one default revenue group; a new article takes it and shows it on the article. */
const dlg = deSettings.revenueGroups.addDialog;
const ITEM_ID = "cda9dcba-19fe-559d-9ad9-bf9c58046086";
const json = (body: unknown, status = 200) => ({
  status,
  contentType: "application/json",
  body: JSON.stringify(body),
});

async function setup(
  page: Page,
  groups: unknown[],
  revenueGroupId: number | null,
) {
  const item = createMockInventoryItem({
    id: ITEM_ID,
    sku: "DEF-1",
    name: "Ölfilter",
  });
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
  await mockRevenueGroupTaxRates(page);
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/finance/revenue-groups"),
    (route) => route.fulfill(json(groups)),
  );
  // The revenue-groups page also reads the legal entities for the assignment column (AUT-2172).
  await page.route(AutoCorePage.apiRouteMatcher("/api/legal-entities"), (route) =>
    route.fulfill({ json: [] }),
  );
  await mockCursorList(page, { path: "/api/inventory", rows: [item] });
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}`),
    (route) =>
      route.fulfill({ json: { ...item, revenue_group_id: revenueGroupId } }),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/history`),
    (route) => route.fulfill({ json: inventoryHistoryPage([]) }),
  );
  for (const suffix of ["stock-by-location", "stock-other-sites"]) {
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/inventory/${ITEM_ID}/${suffix}`),
      (route) => route.fulfill({ json: [] }),
    );
  }
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/inventory/locations"),
    (route) => route.fulfill({ json: [] }),
  );
  return item;
}

for (const width of [375, 1280] as const) {
  test.describe(`Default revenue group at ${width}px (AUT-2168)`, () => {
    test.use({ viewport: { width, height: 900 } });

    test("WHEN a group is created as default THEN only it carries the Standard badge", async ({
      page,
    }, testInfo) => {
      const errors = trackErrors(page);
      await setup(page, [], null);
      let groups = [
        createMockRevenueGroup({
          id: 1,
          name: "Parts / Goods 20%",
          tax_rate: 20,
          is_default: true,
        }),
      ];
      await page.route(
        AutoCorePage.apiRouteMatcher("/api/finance/revenue-groups"),
        async (route) => {
          if (route.request().method() === "POST") {
            const body = route.request().postDataJSON() as {
              is_default?: boolean;
            };
            const created = createMockRevenueGroup({
              id: 2,
              name: "Teile 20 %",
              tax_rate: 20,
              is_default: body.is_default === true,
            });
            groups = [
              ...groups.map((g) => ({
                ...g,
                is_default: body.is_default ? false : g.is_default,
              })),
              created,
            ];
            return route.fulfill(json(created, 201));
          }
          return route.fulfill(json(groups));
        },
      );
      await new AutoCorePage(page, "").navigate("/settings/revenue-groups");
      await expect(
        page
          .locator("li, td")
          .getByText(deSettings.revenueGroups.table.defaultBadge, {
            exact: true,
          }),
      ).toHaveCount(1);

      await page
        .getByRole("button", { name: dlg.trigger, exact: true })
        .click();
      await page.getByLabel(dlg.name).fill("Teile 20 %");
      await page.getByLabel(dlg.accountNumber).fill("4010");
      await page.getByLabel(dlg.defaultCheckbox).click();
      await page.getByRole("button", { name: dlg.create, exact: true }).click();

      await expect(page.getByText("Teile 20 %")).toBeVisible();
      await expect(
        page
          .locator("li, td")
          .getByText(deSettings.revenueGroups.table.defaultBadge, {
            exact: true,
          }),
      ).toHaveCount(1);
      expect(await pageOverflow(page)).toBe(0);
      await testInfo.attach(`revenue-group-single-default-badge-de-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      expect(errors).toEqual([]);
    });

    test("WHEN an article got the default group THEN the article shows it", async ({
      page,
    }, testInfo) => {
      const errors = trackErrors(page);
      await setup(
        page,
        [
          createMockRevenueGroup({
            id: 7,
            name: "Teile 20 %",
            is_default: true,
          }),
        ],
        7,
      );
      await page.goto(`/inventory/${ITEM_ID}/ledger?sku=DEF-1`);
      const field = page.getByTestId("item-revenue-group");
      await expect(field).toContainText(deInventory.itemInfoCard.revenueGroup);
      await expect(field).toContainText("Teile 20 %");
      expect(await pageOverflow(page)).toBe(0);
      await field.scrollIntoViewIfNeeded();
      await testInfo.attach(`article-default-revenue-group-shown-de-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      expect(errors).toEqual([]);
    });
  });
}

test.describe("Article without revenue group (AUT-2168)", () => {
  test.use({ viewport: { width: 375, height: 900 } });

  test("WHEN an article has no revenue group THEN the field is hidden (empty state)", async ({
    page,
  }, testInfo) => {
    const errors = trackErrors(page);
    await setup(page, [], null);
    await page.goto(`/inventory/${ITEM_ID}/ledger?sku=DEF-1`);
    await expect(page.getByText("DEF-1").first()).toBeVisible();
    await expect(page.getByTestId("item-revenue-group")).toHaveCount(0);
    await testInfo.attach("article-without-revenue-group-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    expect(errors).toEqual([]);
  });
});
