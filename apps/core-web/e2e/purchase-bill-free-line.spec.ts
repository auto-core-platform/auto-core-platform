import {
  expect,
  test,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";
import { UI_LANGUAGE_STORAGE_KEY } from "../src/lib/i18n/constants";
import { AutoCorePage } from "./pom/AutoCorePage";
import {
  createMockListResponse,
  createMockPurchaseBill,
  createMockVendor,
} from "./utils/mock-factories";
import { trackFlowErrors } from "./helpers/flow-errors";
import { DE_FINANCE } from "./helpers/de-finance";
import { DE_STATUS } from "./helpers/de-enums";
import deFinance from "../../../locales/de/finance.json" with { type: "json" };
import enFinance from "../../../locales/en/finance.json" with { type: "json" };
import { pageOverflow } from "./utils/phone-layout";

/** AUT-1527: free text lines (freight, deposit, third-party services) on a purchase bill (synthetic data). */
const BILL_ID = "bill-free-line-1527";
const VENDOR_ID = "vendor-free-line-1527";

type SentItem = Record<string, unknown>;

/** Stateful draft: PATCH stores the sent items, `/post` flips the status (like the real API). */
async function openDraft(page: Page) {
  const vendor = createMockVendor({
    id: VENDOR_ID,
    name: "Teile Beispiel GmbH",
  });
  const state = { items: [] as SentItem[], status: "DRAFT", posted: 0 };
  const current = () =>
    createMockPurchaseBill({
      id: BILL_ID,
      vendor_invoice_number: "RE-1527",
      vendor,
      status: state.status,
      total_amount: state.items
        .reduce(
          (sum, item) =>
            sum +
            Number(item.quantity) *
              Number(item.unitPrice) *
              (1 + Number(item.taxRate) / 100),
          0,
        )
        .toFixed(2),
      lines: state.items.map((item, index) => ({
        id: `line-${index}`,
        purchase_invoice_id: BILL_ID,
        purchase_order_item_id: null,
        description: String(item.description),
        quantity: String(item.quantity),
        unit_price: String(item.unitPrice),
        tax_rate: String(item.taxRate),
        line_total: String(Number(item.quantity) * Number(item.unitPrice)),
      })),
    });
  const json = (body: unknown) => ({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}/post`),
    (route) => {
      state.status = "POSTED";
      state.posted += 1;
      return route.fulfill(json(current()));
    },
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}`),
    (route) => {
      if (route.request().method() === "PATCH") {
        state.items = (
          route.request().postDataJSON() as { items: SentItem[] }
        ).items;
      }
      return route.fulfill(json(current()));
    },
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`),
    (route) => route.fulfill(json(vendor)),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/vendors"), (route) =>
    route.fulfill(json(createMockListResponse([vendor]))),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`),
    (route) => route.fulfill(json([])),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/inventory"), (route) =>
    route.fulfill(json(createMockListResponse([]))),
  );
  await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate(
    `/purchase-bills/${BILL_ID}`,
  );
  return state;
}

/** True when the element's centre is not covered by anything else (e.g. the fixed bottom nav). */
async function expectUncovered(locator: Locator) {
  await expect
    .poll(() =>
      locator.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const top = document.elementFromPoint(
          box.left + box.width / 2,
          box.top + box.height / 2,
        );
        return top !== null && el.contains(top);
      }),
    )
    .toBe(true);
}

async function shot(
  page: Page,
  testInfo: TestInfo,
  name: string,
  fullPage = false,
) {
  await testInfo.attach(name, {
    body: await page.screenshot({ fullPage }),
    contentType: "image/png",
  });
}

test.describe("Free text line on purchase bill (AUT-1527)", () => {
  for (const width of [375, 1280]) {
    test(`${width}px DE: Enter adds a free line, it is saved and booked`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 812 });
      const errors = trackFlowErrors(page);
      const state = await openDraft(page);
      const search = page.getByPlaceholder(
        deFinance.purchaseBills.form.searchPartsPlaceholder,
      );
      await search.fill("Fracht");

      const offer = page.getByText(
        "„Fracht“ als freie Position hinzufügen (Enter)",
      );
      await expect(offer).toBeVisible();
      await expectUncovered(offer);
      await shot(page, testInfo, `free-line-offer-de-${width}`);
      await search.press("Enter");

      const row = page
        .getByRole("row")
        .filter({ has: page.locator('input[value="Fracht"]') });
      await expect(row).toBeVisible();
      await row.getByRole("textbox", { name: DE_FINANCE.columns.unitCost }).fill("9.9");
      await expect.poll(() => state.items[0]?.unitPrice).toBe(9.9);
      expect(state.items[0]).toMatchObject({
        description: "Fracht",
        quantity: 1,
        taxRate: 20,
      });
      expect(state.items[0]?.purchaseOrderItemId).toBeUndefined();
      await expect(page.getByText(/9,90/).first()).toBeVisible();
      await expect(page.getByText(/1,98/).first()).toBeVisible();
      await expect(page.getByText(/11,88/).first()).toBeVisible();
      if (width < 600) expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
      await row.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await row.getByRole("textbox", { name: DE_FINANCE.columns.unitCost }).scrollIntoViewIfNeeded();
      await expectUncovered(row.getByRole("textbox", { name: DE_FINANCE.columns.unitCost }));
      await shot(page, testInfo, `free-line-added-de-${width}`);

      await page
        .getByRole("button", { name: DE_FINANCE.actions.postBill })
        .click();
      await page
        .getByRole("alertdialog")
        .getByRole("button", { name: DE_FINANCE.actions.postBill })
        .click();
      await expect(page.getByText(DE_STATUS.POSTED).first()).toBeVisible();
      expect(state.posted).toBe(1);
      await expect(page.getByText(/11,88/).first()).toBeVisible();
      await shot(page, testInfo, `free-line-booked-de-${width}`, width < 600);
      expect(errors.failedResponses).toEqual([]);
      expect(errors.consoleErrors).toEqual([]);
    });
  }

  test("EN quick button adds a free line; empty Enter adds nothing", async ({
    page,
  }, testInfo) => {
    await page.addInitScript(
      ([key, value]) => window.localStorage.setItem(key, value),
      [UI_LANGUAGE_STORAGE_KEY, "en"] as const,
    );
    const errors = trackFlowErrors(page);
    const state = await openDraft(page);
    const search = page.getByPlaceholder(
      enFinance.purchaseBills.form.searchPartsPlaceholder,
    );
    await search.press("Enter");
    await expect(page.locator("tbody tr")).toHaveCount(0);
    await shot(page, testInfo, "free-line-empty-enter-en-1280");
    await page
      .getByRole("button", {
        name: enFinance.purchaseBills.form.quickCost.freight,
      })
      .click();
    await expect(
      page.locator(
        `input[value="${enFinance.purchaseBills.form.quickCost.freight}"]`,
      ),
    ).toBeVisible();
    await expect
      .poll(() => state.items[0]?.description)
      .toBe(enFinance.purchaseBills.form.quickCost.freight);
    await shot(page, testInfo, "free-line-quick-button-en-1280");
    expect(errors.failedResponses).toEqual([]);
    expect(errors.consoleErrors).toEqual([]);
  });

  /** AUT-2345: with a no-match search text the list must not swallow the first click on the quick buttons. */
  const quickButtons = [
    { key: "freight", label: enFinance.purchaseBills.form.quickCost.freight },
    {
      key: "packaging",
      label: enFinance.purchaseBills.form.quickCost.packaging,
    },
    { key: "deposit", label: enFinance.purchaseBills.form.quickCost.deposit },
  ] as const;
  for (const [width, height] of [
    [1440, 900],
    [768, 1024],
  ]) {
    for (const { key, label } of quickButtons) {
      test(`AUT-2345 ${width}px: one real click on ${key} with open no-match list adds the line`, async ({
        page,
      }, testInfo) => {
        await page.addInitScript(
          ([k, v]) => window.localStorage.setItem(k, v),
          [UI_LANGUAGE_STORAGE_KEY, "en"] as const,
        );
        await page.setViewportSize({ width, height });
        const errors = trackFlowErrors(page);
        const state = await openDraft(page);
        await page
          .getByPlaceholder(enFinance.purchaseBills.form.searchPartsPlaceholder)
          .fill("zzz-no-hit");
        await expect(
          page.getByText(enFinance.purchaseBills.form.noMatchingItems),
        ).toBeVisible();
        const button = page.getByRole("button", { name: label, exact: true });
        const box = (await button.boundingBox())!;
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        await expect.poll(() => state.items[0]?.description).toBe(label);
        await expect(page.locator(`input[value="${label}"]`)).toBeVisible();
        await testInfo.attach(`quick-cost-${key}-after-no-match-en-${width}`, {
          body: await page.screenshot(),
          contentType: "image/png",
        });
        expect(errors.failedResponses).toEqual([]);
        expect(errors.consoleErrors).toEqual([]);
      });
    }
  }
});

test("AUT-3263 375px DE: 100,00 with 5 % discount and 20 % VAT is saved as 114,00", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const errors = trackFlowErrors(page);
  const state = await openDraft(page);
  const form = deFinance.purchaseBills.form;
  await page.getByRole("button", { name: form.quickCost.freight }).click();
  await page.getByRole("textbox", { name: DE_FINANCE.columns.unitCost }).fill("100");
  await expect.poll(() => state.items[0]?.unitPrice).toBe(100);

  await page.getByRole("button", { name: form.quickCost.discount }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(form.discount.percentValue, { exact: true }).fill("5");
  await expect(dialog.getByRole("status")).toBeVisible();
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  await shot(page, testInfo, "bill-discount-dialog-de-375");
  await dialog.getByRole("button", { name: form.discount.submit }).click();

  await expect.poll(() => state.items[1]).toMatchObject({ quantity: -1, unitPrice: 5, taxRate: 20 });
  await expect(page.getByText(/114,00/).first()).toBeVisible();
  const quantity = page.locator("tbody").getByRole("textbox", { name: DE_FINANCE.columns.qty }).nth(1);
  await expect(quantity).toHaveValue("-1");
  await quantity.scrollIntoViewIfNeeded();
  await shot(page, testInfo, "bill-discount-line-de-375");
  expect(errors.failedResponses).toEqual([]);
  expect(errors.consoleErrors).toEqual([]);
});
