import { test, expect, type Page } from "@playwright/test";
import { trackErrors } from "./utils/track-errors";
import { DE_INVENTORY } from "./helpers/de-inventory";
import { AutoCorePage } from "./pom/AutoCorePage";
import {
  controlsShorterThan44,
  expectNoPageScroll,
} from "./utils/phone-layout";
import {
  createMockInventoryItem,
  createMockListResponse,
} from "./utils/mock-factories";

const VIE = {
  id: "site-vie",
  code: "VIE",
  name: "Wien",
  legalEntityId: "entity-1",
  legalEntityName: "DE GmbH",
};
const GRZ = {
  id: "site-grz",
  code: "GRZ",
  name: "Graz",
  legalEntityId: "entity-1",
  legalEntityName: "DE GmbH",
};

const PARTS = [
  { id: "part-man", sku: "WB-1022-MAN", name: "Wischerblatt Manner", vie: 0 },
  { id: "part-mah", sku: "OF-1007-MAH", name: "Wiper Ölfilter Mahle", vie: 5 },
  { id: "part-bos", sku: "WB-1034-BOS", name: "Wischerblatt Bosch", vie: 4 },
];

const create = DE_INVENTORY.stockTransfers.create;

type Mocks = {
  stockStatus?: number;
  parts?: typeof PARTS;
  stockRequests: string[];
  created: unknown[];
};

async function mockTransferDialog(
  page: Page,
  options: Pick<Mocks, "stockStatus" | "parts"> & {
    inventoryDelayMs?: number;
  } = {},
): Promise<Mocks> {
  const mocks: Mocks = { ...options, stockRequests: [], created: [] };
  const json = (body: unknown, status = 200) => ({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
  });

  // The workshop order picker of the create dialog (AUT-1670) loads the bays.
  await page.route(AutoCorePage.apiRouteMatcher("/api/bays"), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0 } })),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), (route) =>
    route.fulfill(json([])),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) =>
    route.fulfill(json([GRZ])),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/sites"), (route) =>
    route.fulfill(json([VIE, GRZ])),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/inventory"), async (route) => {
    if (options.inventoryDelayMs)
      await new Promise((resolve) => setTimeout(resolve, options.inventoryDelayMs));
    await route.fulfill(
      json(
        createMockListResponse(
          (mocks.parts ?? PARTS).map((part) =>
            createMockInventoryItem({
              id: part.id,
              sku: part.sku,
              name: part.name,
            }),
          ),
        ),
      ),
    );
  });
  await page.route(/\/api\/inventory\/stock-at-site\?/, (route) => {
    const url = new URL(route.request().url());
    mocks.stockRequests.push(url.searchParams.get("siteId") ?? "");
    if (mocks.stockStatus && mocks.stockStatus >= 400)
      return route.fulfill(json({ message: "boom" }, mocks.stockStatus));
    const fromVienna = url.searchParams.get("siteId") === VIE.id;
    const ids = (url.searchParams.get("itemIds") ?? "").split(",");
    return route.fulfill(
      json(
        ids.map((id) => ({
          catalog_item_id: id,
          quantity_available: fromVienna
            ? (PARTS.find((part) => part.id === id)?.vie ?? 0)
            : 2,
        })),
      ),
    );
  });
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/stock-transfers"),
    async (route) => {
      if (route.request().method() === "POST") {
        mocks.created.push(JSON.parse(route.request().postData() || "{}"));
        await route.fulfill(json({ message: "stop" }, 500));
        return;
      }
      await route.fulfill(json([]));
    },
  );
  return mocks;
}

async function openDialogFromVienna(page: Page, search: string) {
  const corePage = new AutoCorePage(
    page,
    DE_INVENTORY.stockTransfers.list.newTransfer,
  );
  await corePage.navigate("/stock-transfers");
  await corePage.createButton.click();
  await page.getByLabel(create.fromSite).click();
  await page.getByRole("option", { name: /Wien/ }).click();
  await page.getByLabel(create.addParts).fill(search);
}

const sizes = [
  { width: 1280, height: 900 },
  { width: 375, height: 812 },
];

test.describe("Stock transfer part search shows stock at the source site (AUT-1668)", () => {
  for (const size of sizes) {
    test(`WHEN the source is Wien and "Wiper" is searched THEN parts with stock come first with their quantity (${size.width}px)`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize(size);
      const mocks = await mockTransferDialog(page);
      await openDialogFromVienna(page, "Wiper");

      const results = page
        .getByRole("dialog")
        .getByRole("option", { name: /WB-|OF-/ });
      await expect(results).toHaveCount(3);
      await expect(results.nth(0)).toContainText("OF-1007-MAH");
      await expect(results.nth(1)).toContainText("WB-1034-BOS");
      await expect(
        page.getByTestId("part-source-stock-WB-1034-BOS"),
      ).toHaveText("Quelle: 4 Stk.");
      await expect(
        page.getByTestId("part-source-stock-WB-1022-MAN"),
      ).toHaveText("Quelle: 0 Stk.");
      await expect(results.nth(2)).toContainText("WB-1022-MAN");
      await expect(
        page.getByRole("dialog").getByText("Ziel: 2 Stk.").first(),
      ).toBeVisible();
      expect(mocks.stockRequests).toContain(VIE.id);
      expect(mocks.stockRequests).toContain(GRZ.id);

      if (size.width === 375) {
        expect(await controlsShorterThan44(page.getByRole('dialog'))).toEqual([]);
        await expectNoPageScroll(page);
      }
      await testInfo.attach(
        `transfer-part-search-source-stock-de-${size.width}`,
        {
          body: await page.screenshot(),
          contentType: "image/png",
        },
      );
    });

    test(`WHEN the quantity exceeds the source stock THEN the line warns and the request can still be sent (${size.width}px)`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize(size);
      const mocks = await mockTransferDialog(page);
      await openDialogFromVienna(page, "OF-1007");
      await page.getByRole("option", { name: /OF-1007-MAH/ }).click();

      const qty = page.getByLabel(/Angefragte Menge für OF-1007-MAH/);
      await qty.fill("100");
      const warning = page.getByTestId("qty-warning-OF-1007-MAH");
      await expect(warning).toHaveText("Nur 5 Stk. verfügbar");
      await warning.scrollIntoViewIfNeeded();
      await testInfo.attach(`transfer-quantity-warning-de-${size.width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });

      await qty.fill("5");
      await expect(warning).toHaveCount(0);
      await qty.fill("100");
      await page
        .getByRole("button", { name: DE_INVENTORY.actions.submitRequest })
        .click();
      await expect.poll(() => mocks.created.length).toBe(1);
      expect(mocks.created[0]).toMatchObject({
        fromSiteId: VIE.id,
        lines: [{ catalogItemId: "part-mah", requestedQty: 100 }],
      });
    });
  }

  test("WHEN no part matches THEN the empty state shows and no stock is requested", async ({
    page,
  }, testInfo) => {
    const mocks = await mockTransferDialog(page, { parts: [] });
    await openDialogFromVienna(page, "ZZZ");
    await expect(page.getByText(create.noMatchingParts)).toBeVisible();
    expect(mocks.stockRequests).toEqual([]);
    await testInfo.attach("transfer-part-search-empty-de-1280", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });

  test("WHEN the stock lookup fails THEN parts stay selectable without a stock hint or warning", async ({
    page,
  }, testInfo) => {
    await mockTransferDialog(page, { stockStatus: 500 });
    await openDialogFromVienna(page, "Wiper");
    await expect(
      page.getByRole("option", { name: /WB-1034-BOS/ }),
    ).toBeVisible();
    await expect(page.getByTestId("part-source-stock-WB-1034-BOS")).toHaveCount(
      0,
    );
    await page.getByRole("option", { name: /WB-1034-BOS/ }).click();
    await page.getByLabel(/Angefragte Menge für WB-1034-BOS/).fill("100");
    await expect(page.getByTestId("qty-warning-WB-1034-BOS")).toHaveCount(0);
    await testInfo.attach("transfer-stock-lookup-failed-de-1280", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });

  for (const size of sizes) {
    test(`WHEN a part number is typed and Enter pressed THEN the single hit becomes line 1 and focus is in its quantity (${size.width}px)`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize(size);
      const errors = trackErrors(page);
      await mockTransferDialog(page, { parts: [PARTS[1]] });
      await openDialogFromVienna(page, "OF-1007");
      const search = page.locator("#transfer-part-search");
      await expect(search).toHaveAttribute("role", "combobox");
      await expect(page.getByRole("listbox")).toBeVisible();
      await search.press("Enter");

      const qty = page.getByLabel(/Angefragte Menge für OF-1007-MAH/);
      await expect(qty).toBeFocused();
      await expect(page.getByLabel(/Angefragte Menge für/)).toHaveCount(1);
      await expect(search).toHaveValue("");
      await testInfo.attach(`transfer-part-enter-single-hit-de-${size.width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });

      await qty.fill("3");
      await qty.press("Enter");
      await expect(search).toBeFocused();
      expect(errors).toEqual([]);
    });
  }

  test("WHEN arrow keys move through several hits and Enter is pressed THEN the highlighted part is taken", async ({
    page,
  }, testInfo) => {
    await mockTransferDialog(page);
    await openDialogFromVienna(page, "Wischer");
    const search = page.locator("#transfer-part-search");
    const options = page.getByRole("option", { name: /WB-|OF-/ });
    await expect(options).toHaveCount(3);
    await search.press("Enter");
    await expect(page.getByLabel(/Angefragte Menge für/)).toHaveCount(0);

    await search.press("ArrowDown");
    await search.press("ArrowDown");
    await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
    await expect(options.nth(0)).toHaveAttribute("aria-selected", "false");
    await testInfo.attach("transfer-part-arrow-highlight-de-1280", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    await search.press("Enter");
    await expect(page.getByLabel(/Angefragte Menge für WB-1034-BOS/)).toBeFocused();
  });

  test("WHEN the exact part number is typed among several hits and Enter is pressed THEN that part is taken", async ({
    page,
  }, testInfo) => {
    await mockTransferDialog(page);
    await openDialogFromVienna(page, "wb-1022-man");
    await page.locator("#transfer-part-search").press("Enter");
    await expect(page.getByLabel(/Angefragte Menge für WB-1022-MAN/)).toBeFocused();
    await testInfo.attach("transfer-part-enter-exact-sku-de-1280", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });

  test("WHEN Enter is pressed and nothing matches THEN no line is added", async ({
    page,
  }, testInfo) => {
    await mockTransferDialog(page, { parts: [] });
    await openDialogFromVienna(page, "ZZZ");
    await page.locator("#transfer-part-search").press("Enter");
    await expect(page.getByText(create.noMatchingParts)).toBeVisible();
    await expect(page.getByLabel(/Angefragte Menge für/)).toHaveCount(0);
    await testInfo.attach("transfer-part-enter-no-match-de-1280", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });

  test("WHEN Enter is pressed while results still load THEN the part is taken once they arrive", async ({
    page,
  }, testInfo) => {
    await mockTransferDialog(page, { parts: [PARTS[1]], inventoryDelayMs: 800 });
    await openDialogFromVienna(page, "OF-1007");
    const search = page.locator("#transfer-part-search");
    await expect(page.getByText(DE_INVENTORY.shared.searching)).toBeVisible();
    await search.press("Enter");
    await expect(page.getByLabel(/Angefragte Menge für/)).toHaveCount(0);
    await expect(page.getByLabel(/Angefragte Menge für OF-1007-MAH/)).toBeFocused();
    await testInfo.attach("transfer-part-enter-while-loading-de-1280", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });

  test("WHEN Enter is pressed while loading and the query changes THEN the old Enter is dropped", async ({
    page,
  }, testInfo) => {
    await mockTransferDialog(page, { parts: [PARTS[1]], inventoryDelayMs: 500 });
    await openDialogFromVienna(page, "OF-1007");
    const search = page.locator("#transfer-part-search");
    await search.press("Enter");
    await search.pressSequentially("X");
    await expect(page.getByRole("option")).toHaveCount(1);
    await expect(page.getByLabel(/Angefragte Menge für/)).toHaveCount(0);
    await testInfo.attach("transfer-part-stale-enter-dropped-de-1280", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });

  test("WHEN a part already in the request is taken again THEN an error shows and the search is cleared", async ({
    page,
  }, testInfo) => {
    await mockTransferDialog(page, { parts: [PARTS[1]] });
    await openDialogFromVienna(page, "OF-1007");
    const search = page.locator("#transfer-part-search");
    await search.press("Enter");
    await search.focus();
    await search.fill("OF-1007");
    await search.press("Enter");
    await expect(page.getByText(create.partAlreadyAdded)).toBeVisible();
    await expect(search).toHaveValue("");
    await expect(page.getByLabel(/Angefragte Menge für/)).toHaveCount(1);
    await testInfo.attach("transfer-part-duplicate-de-1280", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });
});
