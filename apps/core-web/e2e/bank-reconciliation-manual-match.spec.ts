import { expect, test, type Page, type TestInfo } from "@playwright/test";
import deFinance from "../../../locales/de/finance.json" with { type: "json" };
import { AutoCorePage } from "./pom/AutoCorePage";

const TX = {
  id: "tx-manual-1",
  legal_entity_id: "le-1",
  import_id: "imp-1",
  receiving_iban: "AT611904300234573201",
  booking_date: "2026-11-10",
  value_date: "2026-11-10",
  amount: "358.80",
  currency: "EUR",
  is_credit: true,
  non_eur: false,
  remitter_name: "Markus Gruber",
  remitter_iban_last4: "4321",
  reference_text: "Re.Nr. 2026/0009 Service",
  bank_ref: "REF-MANUAL-1",
  status: "UNMATCHED",
  version: 1,
  createdAt: "2026-11-10T10:00:00.000Z",
};

const CANDIDATE = {
  invoiceId: "inv-0004",
  invoiceNumber: "RE-2026-0004",
  customerName: "Markus Gruber",
  outstandingAmount: "300.00",
  suggestedAmount: "300.00",
};

const m = deFinance.bankReconciliation.manual;

async function mockApis(
  page: Page,
  candidates: { status: number; body: unknown },
) {
  await page.addInitScript(() => {
    window.localStorage.setItem("e2e-bank-reconciliation-enabled", "true");
  });
  const fulfill = (body: unknown, status = 200) => ({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/bank-reconciliation/transactions"),
    (route) =>
      route.fulfill(
        fulfill({ data: [TX], meta: { nextCursor: null, hasNextPage: false } }),
      ),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(
      `/api/bank-reconciliation/transactions/${TX.id}/suggestions`,
    ),
    (route) => route.fulfill(fulfill({ data: [] })),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(
      `/api/bank-reconciliation/transactions/${TX.id}/candidates`,
    ),
    (route) => route.fulfill(fulfill(candidates.body, candidates.status)),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(
      `/api/bank-reconciliation/transactions/${TX.id}/confirm`,
    ),
    (route) =>
      route.fulfill(
        fulfill({
          id: TX.id,
          status: "MATCHED",
          version: 2,
          unallocatedAmount: "0.00",
          allocations: [],
        }),
      ),
  );
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, {
    body: await page.screenshot(),
    contentType: "image/png",
  });
}

test.describe("Bank reconciliation manual invoice search (AUT-1314)", () => {
  test("assigns a transfer without suggestion to a searched invoice via keyboard", async ({
    page,
  }, testInfo) => {
    await mockApis(page, { status: 200, body: { data: [CANDIDATE] } });
    await page.goto("/finance/bank-reconciliation");
    await expect(
      page.getByText(deFinance.bankReconciliation.noSuggestions),
    ).toBeVisible();
    await expect(
      page.getByRole("button", {
        name: deFinance.bankReconciliation.actions.confirm,
      }),
    ).toBeDisabled();

    await page.keyboard.press("/");
    const search = page.getByRole("searchbox", { name: m.searchLabel });
    await expect(search).toBeFocused();
    await search.fill("0004");
    await page.getByRole("button", { name: /RE-2026-0004/ }).click();
    const amount = page.getByLabel(m.amountLabel);
    await expect(amount).toHaveValue("300.00");
    await shot(page, testInfo, "bank-manual-match-picked-de-1280");

    const confirmRequest = page.waitForRequest((request) =>
      request.url().endsWith("/confirm"),
    );
    await amount.fill("120,50");
    await amount.press("Enter");
    expect((await confirmRequest).postDataJSON()).toEqual({
      transactionVersion: 1,
      allocations: [{ invoiceId: "inv-0004", amount: "120.50" }],
      source: "MANUAL",
    });
    await shot(page, testInfo, "bank-manual-match-confirmed-de-1280");
  });

  test("blocks an amount above the open amount with plain text at 375px", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await mockApis(page, { status: 200, body: { data: [CANDIDATE] } });
    await page.goto("/finance/bank-reconciliation");
    await page.getByRole("searchbox", { name: m.searchLabel }).fill("Gruber");
    await page.getByRole("button", { name: /RE-2026-0004/ }).click();
    await page.getByLabel(m.amountLabel).fill("300,01");
    await expect(page.getByRole("alert")).toContainText("300,00");
    await expect(
      page.getByRole("button", {
        name: deFinance.bankReconciliation.actions.confirm,
      }),
    ).toBeDisabled();
    await shot(page, testInfo, "bank-manual-match-amount-too-high-de-375");
  });

  test("shows empty and error states of the search", async ({
    page,
  }, testInfo) => {
    await mockApis(page, { status: 200, body: { data: [] } });
    await page.goto("/finance/bank-reconciliation");
    await page.getByRole("searchbox", { name: m.searchLabel }).fill("zzz");
    await expect(page.getByText(m.noResults)).toBeVisible();
    await shot(page, testInfo, "bank-manual-match-no-results-de-1280");

    await page.unroute(
      AutoCorePage.apiRouteMatcher(
        `/api/bank-reconciliation/transactions/${TX.id}/candidates`,
      ),
    );
    await page.route(
      AutoCorePage.apiRouteMatcher(
        `/api/bank-reconciliation/transactions/${TX.id}/candidates`,
      ),
      (route) =>
        route.fulfill({
          status: 500,
          contentType: "application/json",
          body: '{"message":"boom"}',
        }),
    );
    await page.getByRole("searchbox", { name: m.searchLabel }).fill("yyy");
    await expect(page.getByText(m.searchFailed)).toBeVisible();
    await shot(page, testInfo, "bank-manual-match-search-error-de-1280");
  });
});
