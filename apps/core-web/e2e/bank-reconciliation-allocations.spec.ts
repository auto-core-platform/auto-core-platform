import { expect, test, type Page, type TestInfo } from "@playwright/test";
import deFinance from "../../../locales/de/finance.json" with { type: "json" };
import { AutoCorePage } from "./pom/AutoCorePage";

const TX_ID = "tx-alloc-1";

const allocations = [
  {
    id: "pay-6",
    invoice_id: "inv-6",
    invoice_number: "RE-2026-0006",
    customer_name: "Gerhard Moser",
    amount: "204.00",
    confirmed_by_name: "Anna Buchhaltung",
    confirmed_at: "2026-11-10T10:15:00.000Z",
  },
  {
    id: "pay-8",
    invoice_id: "inv-8",
    invoice_number: "RE-2026-0008",
    customer_name: "Gerhard Moser",
    amount: "47.40",
    confirmed_by_name: "Anna Buchhaltung",
    confirmed_at: "2026-11-11T08:30:00.000Z",
  },
];

const matchedTx = {
  id: TX_ID,
  legal_entity_id: "le-1",
  import_id: "imp-1",
  receiving_iban: "AT611904300234573201",
  booking_date: "2026-11-10",
  value_date: "2026-11-10",
  amount: "251.40",
  currency: "EUR",
  is_credit: true,
  non_eur: false,
  remitter_name: "Gerhard Moser",
  remitter_iban_last4: "4321",
  reference_text: "RE-2026-0006 und RE-2026-0008",
  bank_ref: "REF-ALLOC-1",
  createdAt: "2026-11-10T10:00:00.000Z",
  status: "MATCHED",
  version: 3,
  allocated_amount: "251.40",
  unallocated_amount: "0.00",
  latest_allocation_amount: "47.40",
  latest_allocation_invoice_number: "RE-2026-0008",
  allocations,
};

async function mockList(page: Page, data: unknown[]) {
  await page.addInitScript(() => {
    window.localStorage.setItem("e2e-bank-reconciliation-enabled", "true");
  });
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/bank-reconciliation/transactions"),
    async (route) => {
      const status =
        new URL(route.request().url()).searchParams.get("status") ??
        "UNMATCHED";
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: status === "MATCHED" ? data : [],
          meta: { nextCursor: null, hasNextPage: false },
        }),
      });
    },
  );
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, {
    body: await page.screenshot(),
    contentType: "image/png",
  });
}

test.describe("Bank reconciliation allocations (AUT-1319)", () => {
  test("matched transfer lists each invoice with link, amount, user and time", async ({
    page,
  }, testInfo) => {
    await mockList(page, [matchedTx]);
    await page.goto("/finance/bank-reconciliation?status=MATCHED");

    const list = page.getByTestId("bank-allocation-list");
    await expect(list).toContainText("RE-2026-0006");
    await expect(list).toContainText("RE-2026-0008");
    await expect(list).toContainText(/204,00/);
    await expect(list).toContainText(/47,40/);
    await expect(list).toContainText("Anna Buchhaltung");
    await expect(list).toContainText("Gerhard Moser");
    await expect(
      list.getByRole("link", { name: "RE-2026-0006" }),
    ).toHaveAttribute("href", "/sales/invoices/inv-6");
    await attach(page, testInfo, "bank-allocations-list-de-1280");

    await page.setViewportSize({ width: 375, height: 812 });
    await expect(list).toBeVisible();
    await attach(page, testInfo, "bank-allocations-list-de-375");
  });

  test("undo on a row names invoice and amount and sends the allocation id", async ({
    page,
  }, testInfo) => {
    await mockList(page, [matchedTx]);
    let undoBody: Record<string, unknown> | null = null;
    await page.route(
      AutoCorePage.apiRouteMatcher(
        `/api/bank-reconciliation/transactions/${TX_ID}/undo`,
      ),
      async (route) => {
        undoBody = route.request().postDataJSON() as Record<string, unknown>;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            id: TX_ID,
            status: "MATCHED",
            version: 4,
            unallocatedAmount: "204.00",
            allocations: [],
          }),
        });
      },
    );
    await page.goto("/finance/bank-reconciliation?status=MATCHED");
    await page
      .locator('[data-allocation-id="pay-6"]')
      .getByRole("button", {
        name: deFinance.bankReconciliation.allocations.undo,
      })
      .click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("RE-2026-0006");
    await expect(dialog).toContainText(/204,00/);
    await expect(dialog).not.toContainText(/251,40/);
    await attach(page, testInfo, "bank-allocations-undo-dialog-de-1280");
    await dialog
      .getByRole("button", {
        name: deFinance.bankReconciliation.undoDialog.confirm,
      })
      .click();
    await expect(
      page.getByText(deFinance.bankReconciliation.toast.undone),
    ).toBeVisible();
    expect(undoBody).toEqual({ expectedVersion: 3, allocationId: "pay-6" });
  });

  test("failed row undo shows the error and keeps the allocation listed", async ({
    page,
  }, testInfo) => {
    await mockList(page, [matchedTx]);
    await page.route(
      AutoCorePage.apiRouteMatcher(
        `/api/bank-reconciliation/transactions/${TX_ID}/undo`,
      ),
      (route) =>
        route.fulfill({
          status: 500,
          contentType: "application/json",
          body: "{}",
        }),
    );
    await page.goto("/finance/bank-reconciliation?status=MATCHED");
    await page
      .locator('[data-allocation-id="pay-8"]')
      .getByRole("button", {
        name: deFinance.bankReconciliation.allocations.undo,
      })
      .click();
    await page
      .getByRole("button", {
        name: deFinance.bankReconciliation.undoDialog.confirm,
      })
      .click();
    await expect(
      page.getByText(deFinance.bankReconciliation.toast.undoFailed).first(),
    ).toBeVisible();
    await expect(page.locator('[data-allocation-id="pay-8"]')).toBeVisible();
    await attach(page, testInfo, "bank-allocations-undo-error-de-1280");
  });

  test("empty Zugeordnet tab shows the empty state without an allocation list", async ({
    page,
  }, testInfo) => {
    await mockList(page, []);
    await page.goto("/finance/bank-reconciliation?status=MATCHED");
    await expect(
      page.getByText(deFinance.bankReconciliation.emptyMatchedTitle),
    ).toBeVisible();
    await expect(page.getByTestId("bank-allocation-list")).toHaveCount(0);
    await attach(page, testInfo, "bank-allocations-empty-de-1280");
  });
});
