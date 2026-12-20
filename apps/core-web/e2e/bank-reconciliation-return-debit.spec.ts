import { expect, test, type Page } from "@playwright/test";
import deFinance from "../../../locales/de/finance.json" with { type: "json" };
import { AutoCorePage } from "./pom/AutoCorePage";
import {
  bankTransaction,
  mockBankReconciliationApis,
  watchBankErrors,
} from "./pom/bank-reconciliation-mocks";

const DEBIT_ID = "tx-return-1";
const CREDIT_ID = "tx-credit-1";
const BASE = "/api/bank-reconciliation/transactions";

const returnDebit = bankTransaction({
  id: DEBIT_ID,
  bank_ref: "REF-RETURN-1",
  is_credit: false,
  is_return_debit: true,
  returns_transaction_id: null,
  amount: "2734.08",
  remitter_name: "Muster Fuhrpark GmbH",
  reference_text: "RUECKLASTSCHRIFT RE-2026-0017 mangels Deckung",
  allocated_amount: "0.00",
  unallocated_amount: "0.00",
  latest_allocation_amount: null,
  latest_allocation_invoice_number: null,
  allocations: [],
});

const suggestion = {
  transactionId: CREDIT_ID,
  bookingDate: "2026-11-09",
  amount: "2734.08",
  remitterName: "Muster Fuhrpark GmbH",
  invoiceNumbers: ["RE-2026-0017"],
  score: 7,
  reasons: ["INVOICE_REFERENCE", "SAME_IBAN", "SAME_AMOUNT"],
};

async function openReturnDebit(
  page: Page,
  options: {
    suggestions?: unknown[];
    confirmStatus?: number;
    onConfirm?: (body: unknown) => void;
  } = {},
) {
  await page.addInitScript(() => {
    window.localStorage.setItem("e2e-bank-reconciliation-enabled", "true");
  });
  await mockBankReconciliationApis(page, {
    transaction: returnDebit,
    suggestions: [],
  });
  await page.route(
    AutoCorePage.apiRouteMatcher(`${BASE}/${DEBIT_ID}/return-suggestions`),
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: options.suggestions ?? [suggestion] }),
      }),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(`${BASE}/${DEBIT_ID}/confirm-return`),
    (route) => {
      options.onConfirm?.(route.request().postDataJSON());
      const status = options.confirmStatus ?? 200;
      return route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify(
          status === 200
            ? {
                id: DEBIT_ID,
                status: "MATCHED",
                version: 2,
                unallocatedAmount: "2734.08",
                allocations: [],
              }
            : { code: "BANK_RECONCILIATION_CONFLICT", message: "Conflict" },
        ),
      });
    },
  );
  await page.goto("/finance/bank-reconciliation");
  await page.locator(`[data-row-id="${DEBIT_ID}"]`).click();
}

const copy = deFinance.bankReconciliation.returnDebit;

test.describe("Bank return debit (AUT-2912)", () => {
  test("shows the return debit under Offen with the suggested original payment (375px)", async ({
    page,
  }, testInfo) => {
    const problems = watchBankErrors(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await openReturnDebit(page);

    const panel = page.getByTestId("bank-return-panel");
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId("bank-return-suggestion")).toContainText(
      "RE-2026-0017",
    );
    await expect(
      page.getByTestId("bank-detail-sheet").getByTestId("bank-return-badge"),
    ).toHaveText(copy.badge);
    const confirm = page.getByRole("button", { name: copy.confirm });
    await expect(confirm).toBeEnabled();
    expect((await confirm.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await testInfo.attach("return-debit-suggestion-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    expect(problems).toEqual([]);
  });

  test("confirming sends the original payment and settles the row (1280px)", async ({
    page,
  }, testInfo) => {
    const problems = watchBankErrors(page);
    let sent: unknown;
    await page.setViewportSize({ width: 1280, height: 900 });
    await openReturnDebit(page, { onConfirm: (body) => (sent = body) });

    await page.getByRole("button", { name: copy.confirm }).click();
    await expect(
      page.locator("[data-sonner-toast]").filter({ hasText: copy.confirmed }),
    ).toBeVisible();
    expect(sent).toEqual({ expectedVersion: 1, originalTransactionId: CREDIT_ID });
    await testInfo.attach("return-debit-confirmed-de-1280", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    expect(problems).toEqual([]);
  });

  test("a conflict on confirm shows an error and keeps the row open", async ({
    page,
  }, testInfo) => {
    const problems = watchBankErrors(page, (_url, status) => status === 409);
    await page.setViewportSize({ width: 1280, height: 900 });
    await openReturnDebit(page, { confirmStatus: 409 });

    await page.getByRole("button", { name: copy.confirm }).click();
    await expect(page.locator("[data-sonner-toast][data-type='error']")).toBeVisible();
    await expect(page.getByTestId("bank-return-panel")).toBeVisible();
    await testInfo.attach("return-debit-conflict-de-1280", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    expect(problems).toEqual([]);
  });

  test("without a matching payment the empty state names the reason (1280px)", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openReturnDebit(page, { suggestions: [] });

    await expect(page.getByText(copy.noMatch)).toBeVisible();
    await expect(page.getByRole("button", { name: copy.confirm })).toBeDisabled();
    await expect(page.getByTestId("disabled-reason")).toHaveText(copy.pickPayment);
    await testInfo.attach("return-debit-no-match-de-1280", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });
});
