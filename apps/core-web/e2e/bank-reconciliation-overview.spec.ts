import { expect, test, type Page, type TestInfo } from "@playwright/test";
import {
  bankTransaction,
  mockBankReconciliationApis,
  mockFilterableBankList,
  watchBankErrors,
} from "./pom/bank-reconciliation-mocks";
import { AutoCorePage } from "./pom/AutoCorePage";

const IBANS = ["AT611904300234573201", "AT022050302101023600"];

const ROWS = Array.from({ length: 8 }, (_, i) =>
  bankTransaction({
    id: `tx-o-${i + 1}`,
    receiving_iban: IBANS[i % 2],
    amount: "251.40",
    remitter_name: `Zahler ${i + 1}`,
    reference_text: `RE-2026-00${10 + i}`,
    bank_ref: `REF-OVERVIEW-${i + 1}`,
    allocated_amount: "0.00",
    unallocated_amount: "251.40",
    latest_allocation_amount: null,
    latest_allocation_invoice_number: null,
  }),
);

/** Two accounts, as in the audit; the second one has a gap between its statements. */
const ACCOUNTS = IBANS.map((iban, i) => ({
  legal_entity_id: "le-1",
  receiving_iban: iban,
  booked_until: i === 0 ? "2026-11-30" : "2026-11-20",
  gaps: i === 0 ? [] : [{ from: "2026-11-05", to: "2026-11-09" }],
  balance_issues: [],
  last_import: {
    id: `imp-${i}`,
    uploaded_by: "Anna Buchhalterin",
    createdAt: "2026-12-01T09:30:00.000Z",
  },
}));

const json = (body: unknown, status = 200) => ({
  status,
  contentType: "application/json",
  body: JSON.stringify(body),
});

async function enable(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem("e2e-bank-reconciliation-enabled", "true");
  });
}

async function mockAccounts(page: Page, status = 200) {
  await page.route(AutoCorePage.apiRouteMatcher("/api/bank-reconciliation/imports/accounts"), (route) =>
    route.fulfill(json({ data: ACCOUNTS }, status)),
  );
}

async function open(page: Page) {
  const problems = watchBankErrors(page);
  await enable(page);
  await mockBankReconciliationApis(page, {
    transaction: ROWS[0],
    suggestions: [],
    transactionsFor: () => ROWS,
    summaryFor: () => ({ unmatchedCount: 8, unmatchedOpenAmount: "2011.20" }),
  });
  await mockAccounts(page);
  await page.goto("/finance/bank-reconciliation");
  await expect(page.getByRole("option", { name: /Zahler 1\b/ })).toBeVisible();
  return problems;
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: "image/png" });
}

const toggle = (page: Page) => page.getByRole("button", { name: /^Filter( \(\d\))?$/ });

test.describe("Bank reconciliation overview on phone and tablet (AUT-2933)", () => {
  test("390x844: tabs, open sum and the first transaction are visible without scrolling", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const problems = await open(page);
    for (const target of [
      page.getByRole("tab", { name: /Offen\s*8/ }),
      page.getByTestId("bank-open-summary"),
      page.getByRole("option", { name: /Zahler 1\b/ }),
    ]) {
      await expect(target).toBeInViewport({ ratio: 1 });
    }
    await expect(page.getByTestId("bank-open-summary")).toContainText("2.011,20");
    await expect(page.locator("#bank-date-from")).toBeHidden();
    await expect(page.getByTestId("bank-import-summary")).toContainText("Stand 20.11.2026 · 2 Konten");
    await expect(page.getByTestId("bank-import-summary")).toContainText("Lücke");
    for (const target of [toggle(page), page.getByTestId("bank-import-summary")]) {
      expect((await target.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await attach(page, testInfo, "bank-overview-de-390");

    await page.getByTestId("bank-import-summary").click();
    await expect(page.getByTestId("bank-import-account")).toHaveCount(2);
    await expect(page.getByTestId("bank-import-gap")).toBeVisible();
    await attach(page, testInfo, "bank-overview-imports-open-de-390");
    expect(problems).toEqual([]);
  });

  test("768x1024 touch: at least four transactions are visible, controls are 44px", async ({
    browser,
  }, testInfo) => {
    const context = await browser.newContext({ viewport: { width: 768, height: 1024 }, hasTouch: true });
    const page = await context.newPage();
    const problems = await open(page);
    for (const index of [1, 2, 3, 4]) {
      await expect(page.getByRole("option", { name: new RegExp(`Zahler ${index}\\b`) })).toBeInViewport({ ratio: 1 });
    }
    for (const target of [
      toggle(page),
      page.getByTestId("bank-import-summary"),
      page.getByRole("searchbox"),
      page.getByRole("tab", { name: /Offen/ }),
      page.getByRole("button", { name: "Kontoauszug hochladen" }),
      page.getByRole("button", { name: /^Abgleich-Export/ }),
    ]) {
      expect((await target.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    await attach(page, testInfo, "bank-overview-de-768");
    expect(problems).toEqual([]);
    await context.close();
  });

  test("390px: an active period and account stay readable with the filter closed", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const problems = await open(page);
    await toggle(page).click();
    const quickPick = page.getByRole("button", { name: "Vormonat" });
    for (const target of [quickPick, page.getByRole("combobox", { name: "Konto" })]) {
      expect((await target.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    await quickPick.click();
    await page.getByRole("combobox", { name: "Konto" }).click();
    await page.getByRole("option", { name: "AT61…3201" }).click();
    await attach(page, testInfo, "bank-overview-filter-open-de-390");

    await toggle(page).click();
    await expect(page.getByTestId("bank-active-filters")).toHaveText("Vormonat · AT61…3201");
    await expect(toggle(page)).toHaveText("Filter(2)");
    await attach(page, testInfo, "bank-overview-filter-active-de-390");

    await page.getByRole("button", { name: "Filter zurücksetzen" }).click();
    await expect(page.getByTestId("bank-active-filters")).toHaveCount(0);
    expect(problems).toEqual([]);
  });

  test("390px: without a hit the list shows the empty state, filters stay recognisable", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const problems = watchBankErrors(page);
    await enable(page);
    await mockFilterableBankList(page, []);
    await page.goto("/finance/bank-reconciliation?from=2026-01-01&to=2026-01-31");
    await expect(page.getByText("Keine Treffer")).toBeInViewport();
    await expect(page.getByTestId("bank-active-filters")).toHaveText("Von 01.01.2026 · Bis 31.01.2026");
    await attach(page, testInfo, "bank-overview-empty-de-390");
    expect(problems).toEqual([]);
  });

  test("390px: a failing import status shows retry and keeps the list", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await enable(page);
    await mockBankReconciliationApis(page, { transaction: ROWS[0], suggestions: [] });
    await mockAccounts(page, 500);
    await page.goto("/finance/bank-reconciliation");
    await expect(page.getByText("Importverlauf konnte nicht geladen werden.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Erneut versuchen" })).toBeVisible();
    await expect(page.getByRole("option", { name: /Zahler 1\b/ })).toBeInViewport();
    await attach(page, testInfo, "bank-overview-import-error-de-390");
  });
});
