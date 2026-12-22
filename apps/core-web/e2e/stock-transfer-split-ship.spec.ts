import { test, expect, type Page } from "@playwright/test";
import deInventory from "../../../locales/de/inventory.json" with { type: "json" };
import enInventory from "../../../locales/en/inventory.json" with { type: "json" };
import { AutoCorePage } from "./pom/AutoCorePage";
import { collectFlowErrors } from "./helpers/flow-errors";
import {
  controlsShorterThan44,
  expectNoPageScroll,
} from "./utils/phone-layout";
import { ensureDefaultScopeContextHandshake } from "./utils/scope-context-handshake";
import {
  createMockInventoryItem,
  createMockStockTransfer,
} from "./utils/mock-factories";

const MAIN_SITE_ID = "site-main";
const GRZ_SITE_ID = "site-grz";
const TRANSFER_ID = "transfer-split-1";
const ITEM_ID = "catalog-1";
const BINS = [
  {
    id: "5814c62c-1111-4000-8000-000000000001",
    code: "A01",
    name: "Fach 01",
    type: "bin",
    siteId: MAIN_SITE_ID,
  },
  {
    id: "5814c62c-2222-4000-8000-000000000002",
    code: "A02",
    name: "Fach 02",
    type: "bin",
    siteId: MAIN_SITE_ID,
  },
];
const SITES = [
  {
    id: MAIN_SITE_ID,
    code: "MAIN",
    name: "Vienna Workshop",
    legalEntityId: "entity-1",
    legalEntityName: "AT GmbH",
  },
  {
    id: GRZ_SITE_ID,
    code: "GRZ",
    name: "Graz Workshop",
    legalEntityId: "entity-1",
    legalEntityName: "AT GmbH",
  },
];

function splitTransfer(status: "APPROVED" | "SHIPPED") {
  const shipped = status === "SHIPPED";
  return createMockStockTransfer({
    id: TRANSFER_ID,
    transferNumber: "TR-2026-0009",
    fromSiteId: MAIN_SITE_ID,
    fromSiteName: "Vienna Workshop",
    toSiteId: GRZ_SITE_ID,
    toSiteName: "Graz Workshop",
    status,
    version: shipped ? 3 : 2,
    lines: [
      {
        id: "line-1",
        catalogItemId: ITEM_ID,
        sku: "FILTER-01",
        name: "Oil Filter",
        requestedQty: "5.000",
        approvedQty: "5.000",
        shippedQty: shipped ? "5.000" : "0.000",
        receivedQty: "0.000",
        returnedQty: "0.000",
        sourceLocationId: shipped ? BINS[0].id : null,
        destLocationId: null,
        fromBinCode: shipped ? "A01" : null,
        fromBinName: shipped ? "Fach 01" : null,
        availableQty: shipped ? null : "6",
        availableByBin: shipped
          ? null
          : BINS.map((bin) => ({
              locationId: bin.id,
              code: bin.code,
              name: bin.name,
              qty: "3",
            })),
        sourceBins: shipped
          ? [
              {
                locationId: BINS[0].id,
                code: "A01",
                name: "Fach 01",
                quantity: "3",
                returnedQty: "0",
              },
              {
                locationId: BINS[1].id,
                code: "A02",
                name: "Fach 02",
                quantity: "2",
                returnedQty: "0",
              },
            ]
          : null,
      },
    ],
  });
}

const HISTORY = [
  {
    id: "shipped",
    kind: "SHIPPED",
    occurredAt: "2026-09-17T10:00:00.000Z",
    actorName: "Teiledienst",
    reason: null,
    lines: [
      { sku: "FILTER-01", name: "Oil Filter", quantity: "3", binCode: "A01" },
      { sku: "FILTER-01", name: "Oil Filter", quantity: "2", binCode: "A02" },
    ],
  },
];

async function json(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ json: body }),
  );
}

/** 3 pieces in A01 and 3 in A02, 5 approved; `shipStatus` makes the ship request fail. */
async function openSplitTransfer(
  page: Page,
  options: { shipError?: object } = {},
) {
  let transfer = splitTransfer("APPROVED");
  const shipBodies: unknown[] = [];
  await page.addInitScript(
    (siteId) => window.localStorage.setItem("e2e-active-site-id", siteId),
    MAIN_SITE_ID,
  );
  await ensureDefaultScopeContextHandshake(page);
  await json(page, "/api/saved-views", []);
  await json(page, "/api/stock-transfers/open-steps", { count: 0 });
  await json(page, "/api/me/sites", SITES);
  await json(page, "/api/sites", SITES);
  await json(page, "/api/inventory/locations", BINS);
  await json(
    page,
    `/api/inventory/${ITEM_ID}`,
    createMockInventoryItem({
      id: ITEM_ID,
      sku: "FILTER-01",
      name: "Oil Filter",
    }),
  );
  await json(
    page,
    `/api/inventory/${ITEM_ID}/stock-by-location`,
    BINS.map((bin) => ({
      location_id: bin.id,
      location_code: bin.code,
      location_name: bin.name,
      quantity_on_hand: 3,
      quantity_reserved: 0,
      last_movement_at: null,
    })),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${TRANSFER_ID}`),
    (route) => route.fulfill({ json: transfer }),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${TRANSFER_ID}/history`),
    (route) =>
      route.fulfill({ json: transfer.status === "SHIPPED" ? HISTORY : [] }),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${TRANSFER_ID}/ship`),
    async (route) => {
      shipBodies.push(route.request().postDataJSON());
      if (options.shipError) {
        await route.fulfill({ status: 422, json: options.shipError });
        return;
      }
      transfer = splitTransfer("SHIPPED");
      await route.fulfill({ status: 201, json: transfer });
    },
  );
  await page.goto(`/stock-transfers/${TRANSFER_ID}`);
  return shipBodies;
}

test.describe("Stock transfer ship from two bins (AUT-3547)", () => {
  for (const [width, locale, copy] of [
    [1280, "de", deInventory],
    [375, "de", deInventory],
    [375, "en", enInventory],
  ] as const) {
    test(`WHEN 5 are approved and two bins hold 3 each THEN the split is proposed and one ship sends both bins (${locale}, ${width}px)`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await page.addInitScript(
        (language) => window.localStorage.setItem("acp:ui-language", language),
        locale,
      );
      const flowErrors = collectFlowErrors(page);
      const shipBodies = await openSplitTransfer(page);
      const part = (qty: string, code: string) =>
        copy.stockTransfers.detail.split.part
          .replace("{{qty}}", qty)
          .replace("{{code}}", code);
      const proposal = `${part("3", "A01")}, ${part("2", "A02")}`;

      const split = page.getByTestId("ship-split");
      await expect(split.getByTestId("ship-split-summary")).toHaveText(
        proposal,
      );
      const ship = page.getByRole("button", {
        name: copy.actions.ship,
        exact: true,
      });
      await expect(ship).toBeEnabled();
      if (width < 768) {
        await expectNoPageScroll(page);
        expect(await controlsShorterThan44(split)).toEqual([]);
      }
      await split.scrollIntoViewIfNeeded();
      await testInfo.attach(`transfer-ship-split-proposed-${locale}-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });

      await ship.click();
      await expect
        .poll(() => shipBodies)
        .toEqual([
          {
            expectedVersion: 2,
            lines: [
              {
                id: "line-1",
                sources: [
                  { locationId: BINS[0].id, quantity: 3 },
                  { locationId: BINS[1].id, quantity: 2 },
                ],
              },
            ],
          },
        ]);
      await expect(page.getByText(proposal).first()).toBeVisible();
      const history = page.getByTestId("transfer-history-SHIPPED");
      await expect(history).toContainText("FILTER-01 · Oil Filter · A01");
      await expect(history).toContainText("FILTER-01 · Oil Filter · A02");
      await history.scrollIntoViewIfNeeded();
      await testInfo.attach(
        `transfer-shipped-split-history-${locale}-${width}`,
        {
          body: await page.screenshot({ fullPage: true }),
          contentType: "image/png",
        },
      );
      expect(flowErrors).toEqual([]);
    });
  }

  test("WHEN the person changes the quantities THEN shipping is off with a reason until they add up, and the changed split is sent (de, 375px)", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 900 });
    const flowErrors = collectFlowErrors(page);
    const shipBodies = await openSplitTransfer(page);
    const copy = deInventory.stockTransfers.detail.split;
    const split = page.getByTestId("ship-split");
    const quantity = (number: number) =>
      split.getByLabel(copy.qtyLabel.replace("{{number}}", String(number)));

    await quantity(1).fill("");
    await quantity(1).pressSequentially("2");
    await expect(quantity(1)).toBeFocused();
    const ship = page.getByRole("button", {
      name: deInventory.actions.ship,
      exact: true,
    });
    await expect(ship).toBeDisabled();
    await expect(page.getByTestId("disabled-reason")).toHaveText(
      copy.shipBlocked
        .replace("{{assigned}}", "4")
        .replace("{{requested}}", "5"),
    );
    await page.getByTestId("disabled-reason").scrollIntoViewIfNeeded();
    await testInfo.attach("transfer-ship-split-mismatch-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });

    await quantity(2).fill("3");
    await expect(ship).toBeEnabled();
    await ship.click();
    await expect
      .poll(() => shipBodies)
      .toMatchObject([
        { lines: [{ sources: [{ quantity: 2 }, { quantity: 3 }] }] },
      ]);
    expect(flowErrors).toEqual([]);
  });

  test("WHEN the person goes back to one bin THEN that choice is kept and can be split again (de, 1280px)", async ({
    page,
  }, testInfo) => {
    await openSplitTransfer(page);
    const copy = deInventory.stockTransfers.detail.split;
    const split = page.getByTestId("ship-split");

    await split.getByRole("button", { name: copy.single }).click();
    await expect(split).toHaveCount(0);
    await page.getByRole("button", { name: copy.start }).click();
    await expect(split.getByTestId("ship-split-summary")).toContainText("A02");
    await split.scrollIntoViewIfNeeded();
    await testInfo.attach("transfer-ship-split-again-de-1280", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });

  test("WHEN a bin no longer holds enough THEN the error names bin and position and the split stays (de, 375px)", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 900 });
    await openSplitTransfer(page, {
      shipError: {
        code: "STOCK_TRANSFER_INSUFFICIENT_STOCK",
        message: "Insufficient available stock at the source bin.",
        lineId: "line-1",
        sku: "FILTER-01",
        locationCode: "A02",
        available: "1",
        requested: "2",
      },
    });
    await page
      .getByRole("button", { name: deInventory.actions.ship, exact: true })
      .click();

    const alert = page.locator('[data-line-error="true"]').getByRole("alert");
    await expect(alert).toContainText("A02");
    await expect(alert).toContainText("FILTER-01");
    await expect(page.getByTestId("ship-split")).toBeVisible();
    await alert.scrollIntoViewIfNeeded();
    await testInfo.attach("transfer-ship-split-bin-short-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });
});
