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

const settledDebit = {
  ...returnDebit,
  status: "MATCHED",
  version: 2,
  returns_transaction_id: CREDIT_ID,
};

const takenBackCredit = bankTransaction({
  id: CREDIT_ID,
  bank_ref: "REF-CREDIT-1",
  amount: "2734.08",
  remitter_name: "Muster Fuhrpark GmbH",
  reference_text: "RE-2026-0017",
  status: "IGNORED",
  version: 3,
  allocated_amount: "0.00",
  unallocated_amount: "2734.08",
  latest_allocation_amount: null,
  latest_allocation_invoice_number: null,
  allocations: [],
  is_return_debit: false,
  ignored_reason: null,
  ignored_return_debit_id: DEBIT_ID,
  ignored_by: "Anna Buchhaltung",
  ignored_at: "2026-11-11T08:00:00.000Z",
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
    onIgnore?: (body: unknown) => void;
  } = {},
) {
  let settled = false;
  await page.addInitScript(() => {
    window.localStorage.setItem("e2e-bank-reconciliation-enabled", "true");
  });
  await mockBankReconciliationApis(page, {
    transaction: returnDebit,
    suggestions: [],
    transactionsFor: (status) => {
      if (!settled) return status === "UNMATCHED" ? [returnDebit] : [];
      if (status === "MATCHED") return [settledDebit];
      return status === "IGNORED" ? [takenBackCredit] : [];
    },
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
      settled = status === 200;
      return route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify(
          status === 200
            ? {
                id: DEBIT_ID,
                status: "MATCHED",
                version: 2,
                unallocatedAmount: "0.00",
                allocations: [],
              }
            : { code: "BANK_RECONCILIATION_CONFLICT", message: "Conflict" },
        ),
      });
    },
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(`${BASE}/${DEBIT_ID}/ignore`),
    (route) => {
      options.onIgnore?.(route.request().postDataJSON());
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: DEBIT_ID,
          status: "IGNORED",
          version: 2,
          unallocatedAmount: "0.00",
          allocations: [],
        }),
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

  test("confirming settles the debit and the taken-back payment, history visible (1280px)", async ({
    page,
  }, testInfo) => {
    const problems = watchBankErrors(page);
    let sent: unknown;
    await page.setViewportSize({ width: 1280, height: 900 });
    await openReturnDebit(page, { onConfirm: (body) => (sent = body) });

    await page.getByRole("button", { name: copy.confirm }).click();
    const toast = page
      .locator("[data-sonner-toast]")
      .filter({ hasText: copy.confirmed });
    await expect(toast).toBeVisible();
    expect(sent).toEqual({ expectedVersion: 1, originalTransactionId: CREDIT_ID });

    await page.getByRole("tab", { name: /^Zugeordnet/ }).click();
    await page.locator(`[data-row-id="${DEBIT_ID}"]`).click();
    await expect(page.getByTestId("bank-return-linked")).toHaveText(copy.linked);
    await testInfo.attach("return-debit-settled-matched-de-1280", {
      body: await page.screenshot(),
      contentType: "image/png",
    });

    await page.getByRole("tab", { name: /^Ignoriert/ }).click();
    await page.locator(`[data-row-id="${CREDIT_ID}"]`).click();
    await expect(page.getByTestId("bank-ignored-detail")).toContainText(
      copy.takenBack,
    );
    await expect(page.getByRole("button", { name: "Rückgängig" })).toHaveCount(0);
    await testInfo.attach("return-debit-payment-taken-back-de-1280", {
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
    const errorToast = page.locator("[data-sonner-toast][data-type='error']");
    await expect(errorToast).toBeVisible();
    await expect(errorToast).toHaveAttribute("data-mounted", "true");
    await expect(errorToast).toHaveCSS("opacity", "1");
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
    await expect(page.getByTestId("disabled-reason")).toHaveText(copy.noPayment);
    await testInfo.attach("return-debit-no-match-de-1280", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });

  test("a return debit without a payment can be ignored with a reason (1280px)", async ({
    page,
  }, testInfo) => {
    const problems = watchBankErrors(page);
    let sent: { reason?: string } | undefined;
    await page.setViewportSize({ width: 1280, height: 900 });
    await openReturnDebit(page, {
      suggestions: [],
      onIgnore: (body) => (sent = body as { reason?: string }),
    });

    await page.getByRole("button", { name: "Ignorieren" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("textbox").fill("Bankkorrektur");
    await testInfo.attach("return-debit-ignore-dialog-de-1280", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    await dialog.getByRole("button", { name: "Ignorieren" }).click();
    await expect.poll(() => sent?.reason).toBe("Bankkorrektur");
    expect(problems).toEqual([]);
  });

  test("the import message names the returned direct debits (375px)", async ({
    page,
  }, testInfo) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("e2e-bank-reconciliation-enabled", "true");
    });
    await page.setViewportSize({ width: 375, height: 812 });
    await mockBankReconciliationApis(page, {
      transaction: returnDebit,
      suggestions: [],
    });
    await page.route(
      AutoCorePage.apiRouteMatcher("/api/bank-reconciliation/imports"),
      (route) => {
        if (route.request().method() !== "POST") return route.fallback();
        return route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify({
            importId: "11111111-1111-4111-8111-111111111111",
            legalEntityId: "22222222-2222-4222-8222-222222222222",
            receivingIban: "AT611904300234573201",
            statementId: null,
            format: "camt.053",
            totalEntries: 2,
            creditEntries: 0,
            debitEntries: 2,
            importedCount: 2,
            importedCreditCount: 0,
            importedDebitCount: 0,
            importedReturnDebitCount: 2,
            duplicateCount: 0,
            skippedZeroCount: 0,
            rejectedFutureCount: 0,
            deduplicated: false,
          }),
        });
      },
    );
    await page.goto("/finance/bank-reconciliation");
    await page
      .getByLabel(deFinance.bankReconciliation.aria.uploadInput)
      .setInputFiles({
        name: "statement.xml",
        mimeType: "application/octet-stream",
        buffer: Buffer.from("x"),
      });
    const toast = page
      .locator("[data-sonner-toast]")
      .filter({ hasText: "2 Rücklastschriften zu prüfen." });
    await expect(toast).toBeVisible();
    await expect(toast).toHaveAttribute("data-mounted", "true");
    await expect(toast).toHaveCSS("opacity", "1");
    await testInfo.attach("return-debit-import-message-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });
});
