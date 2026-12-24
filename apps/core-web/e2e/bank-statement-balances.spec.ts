import { expect, test, type Page, type TestInfo } from "./fixtures/test";
import deFinance from "../../../locales/de/finance.json" with { type: "json" };
import { AutoCorePage } from "./pom/AutoCorePage";
import {
  bankTransaction,
  mockBankReconciliationApis,
  watchErrors,
} from "./pom/bank-reconciliation-mocks";

const IBAN = "AT611904300234573201";

const statement = (balances: boolean) => ({
  id: "imp-2",
  legal_entity_id: "le-1",
  receiving_iban: IBAN,
  file_name: "auszug.xml",
  statement_id: "STMT-2",
  uploaded_by: "Anna Buchhalterin",
  imported_count: 1,
  duplicate_count: 0,
  skipped_zero_count: 0,
  rejected_future_count: 0,
  warnings: [],
  total_entries: 1,
  booking_from: "2026-12-01",
  booking_to: "2026-12-01",
  opening_balance: balances ? "1000.00" : null,
  closing_balance: balances ? "5000.00" : null,
  balance_difference: balances ? "3900.00" : null,
  balance_break: balances ? "200.00" : null,
  createdAt: "2026-12-02T09:30:00.000Z",
});

const issue = (kind: string, amount: string) => ({
  import_id: "imp-2",
  kind,
  booking_from: "2026-12-01",
  booking_to: "2026-12-01",
  amount,
});

const json = (body: unknown, status = 200) => ({
  status,
  contentType: "application/json",
  body: JSON.stringify(body),
});

async function open(page: Page, balances: boolean, width: number) {
  await page.addInitScript(() => {
    window.localStorage.setItem("e2e-bank-reconciliation-enabled", "true");
  });
  await page.setViewportSize({ width, height: 900 });
  await mockBankReconciliationApis(page, {
    transaction: bankTransaction({ id: "tx-bal-1", bank_ref: "REF-BAL-1" }),
    suggestions: [],
  });
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/bank-reconciliation/imports/accounts"),
    (route) =>
      route.fulfill(
        json({
          data: [
            {
              legal_entity_id: "le-1",
              receiving_iban: IBAN,
              last_import: statement(balances),
              booked_until: "2026-12-01",
              gaps: [],
              balance_issues: balances
                ? [issue("DIFFERENCE", "3900.00"), issue("MISSING_STATEMENT", "200.00")]
                : [],
            },
          ],
        }),
      ),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/bank-reconciliation/imports"),
    (route) => {
      if (route.request().method() === "POST") {
        return route.fulfill(
          json(
            {
              importId: "imp-2",
              importedCount: 1,
              importedCreditCount: 1,
              importedDebitCount: 0,
              importedReturnDebitCount: 0,
              duplicateCount: 0,
              skippedZeroCount: 0,
              rejectedFutureCount: 0,
              warnings: [],
              balanceDifference: balances ? "3900.00" : null,
              deduplicated: false,
            },
            201,
          ),
        );
      }
      return route.fulfill(
        json({ data: [statement(balances)], meta: { nextCursor: null, hasNextPage: false, limit: 20 } }),
      );
    },
  );
  await page.goto("/finance/bank-reconciliation");
}

async function upload(page: Page) {
  await page.getByLabel(deFinance.bankReconciliation.aria.uploadInput).setInputFiles({
    name: "auszug.xml",
    mimeType: "application/xml",
    buffer: Buffer.from("<Document/>"),
  });
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: "image/png" });
}

/** Below the inline-detail width the account rows sit behind one summary line. */
async function showAccounts(page: Page, width: number) {
  if (width >= 1024) return;
  const summary = page.getByTestId("bank-import-summary");
  await expect(summary).toContainText(deFinance.bankReconciliation.imports.balanceShort);
  await summary.click();
}

async function openHistory(page: Page) {
  await page.getByRole("button", { name: deFinance.bankReconciliation.imports.history }).click();
  const item = page.getByRole("dialog").getByTestId("bank-import-history-item");
  await expect(item).toBeVisible();
  return item;
}

test.describe("Bank statement balances (AUT-2926)", () => {
  for (const width of [375, 1280]) {
    test(`difference warns with the amount, history shows balances and the missing statement (${width})`, async ({
      page,
    }, testInfo) => {
      const problems = watchErrors(page);
      await open(page, true, width);
      await upload(page);
      const toast = page.locator("[data-sonner-toast]").filter({ hasText: "Differenz im Auszug" });
      await expect(toast).toContainText("3.900,00");
      await expect(toast).toHaveAttribute("data-type", "warning");
      await expect(toast).toHaveCSS("opacity", "1");
      await attach(page, testInfo, `statement-balance-upload-warning-de-${width}`);
      await toast.waitFor({ state: "hidden", timeout: 15_000 });

      await showAccounts(page, width);
      const issues = page.getByTestId("bank-import-balance-issue");
      await expect(issues).toContainText("Differenz");
      await expect(issues).toContainText("Auszug fehlt");
      await issues.scrollIntoViewIfNeeded();
      await attach(page, testInfo, `statement-balance-missing-statement-de-${width}`);

      const item = await openHistory(page);
      await expect(item).toContainText("Anfangssaldo");
      await expect(item).toContainText("1.000,00");
      await expect(item).toContainText("Endsaldo");
      await expect(item).toContainText("5.000,00");
      await expect(item).toContainText("Auszug fehlt");
      await attach(page, testInfo, `statement-balance-history-de-${width}`);
      expect(problems).toEqual([]);
    });
  }

  test("a statement without balances imports and lists as before", async ({ page }, testInfo) => {
    const problems = watchErrors(page);
    await open(page, false, 375);
    await upload(page);
    const toast = page.locator("[data-sonner-toast]").filter({ hasText: "1 Zahlungseingang zum Abgleich" });
    await expect(toast).toHaveAttribute("data-type", "success");
    await expect(page.getByTestId("bank-import-balance-issue")).toHaveCount(0);
    await page.getByTestId("bank-import-summary").click();
    const item = await openHistory(page);
    await expect(item).not.toContainText("Anfangssaldo");
    await expect(item).not.toContainText("Differenz");
    await attach(page, testInfo, "statement-without-balances-history-de-375");
    expect(problems).toEqual([]);
  });
});
