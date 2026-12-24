import { expect, test, type Page, type TestInfo } from "@playwright/test";
import deFinance from "../../../locales/de/finance.json" with { type: "json" };
import { AutoCorePage } from "./pom/AutoCorePage";

const TX_ID = "tx-partial-1";

const baseTx = {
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
  remitter_name: "Max Mustermann",
  remitter_iban_last4: "4321",
  reference_text: "RE-2026-0006 und RE-2026-0008",
  bank_ref: "REF-PARTIAL-1",
  createdAt: "2026-11-10T10:00:00.000Z",
};

const alloc6 = {
  id: "pay-6",
  invoice_id: "inv-6",
  invoice_number: "RE-2026-0006",
  customer_name: "Gerhard Moser",
  amount: "204.00",
  confirmed_by_name: "Anna Buchhaltung",
  confirmed_at: "2026-11-10T10:15:00.000Z",
};
const alloc8 = {
  id: "pay-8",
  invoice_id: "inv-8",
  invoice_number: "RE-2026-0008",
  customer_name: "Gerhard Moser",
  amount: "47.40",
  confirmed_by_name: "Anna Buchhaltung",
  confirmed_at: "2026-11-11T08:30:00.000Z",
};

const noLatest = {
  latest_allocation_amount: null,
  latest_allocation_invoice_number: null,
};
const openTx = {
  ...baseTx,
  status: "UNMATCHED",
  version: 1,
  allocated_amount: "0.00",
  unallocated_amount: "251.40",
  ...noLatest,
  allocations: [],
};
const partialTx = {
  ...baseTx,
  status: "MATCHED",
  version: 2,
  allocated_amount: "204.00",
  unallocated_amount: "47.40",
  latest_allocation_amount: "204.00",
  latest_allocation_invoice_number: "RE-2026-0006",
  allocations: [alloc6],
};
const doneTx = {
  ...baseTx,
  status: "MATCHED",
  version: 3,
  allocated_amount: "251.40",
  unallocated_amount: "0.00",
  latest_allocation_amount: "47.40",
  latest_allocation_invoice_number: "RE-2026-0008",
  allocations: [alloc6, alloc8],
};

const firstSuggestion = {
  invoiceId: "inv-6",
  invoiceNumber: "RE-2026-0006",
  outstandingAmount: "204.00",
  suggestedAmount: "204.00",
  remainingInvoiceAmount: "0.00",
  unallocatedTransferAmount: "47.40",
  score: 90,
  reasons: [{ code: "INVOICE_NO_IN_REFERENCE", value: "RE-2026-0006" }],
};
const restSuggestion = {
  invoiceId: "inv-8",
  invoiceNumber: "RE-2026-0008",
  outstandingAmount: "47.40",
  suggestedAmount: "47.40",
  remainingInvoiceAmount: "0.00",
  unallocatedTransferAmount: "0.00",
  score: 80,
  reasons: [
    { code: "AMOUNT_EXACT", value: "47.40" },
    { code: "INVOICE_NO_IN_REFERENCE", value: "RE-2026-0008" },
  ],
};

type Stage = "open" | "partial" | "done";

async function mockApis(
  page: Page,
  stageRef: { stage: Stage },
  suggestionsStatus = 200,
) {
  await page.addInitScript(() => {
    window.localStorage.setItem("e2e-bank-reconciliation-enabled", "true");
  });
  // The open sum follows the stage: untouched 251,40, partially allocated rest 47,40, nothing left when done.
  await page.route(
    AutoCorePage.apiRouteMatcher(
      "/api/bank-reconciliation/transactions/summary",
    ),
    (route) => {
      const open = {
        open: ["1", "251.40"],
        partial: ["1", "47.40"],
        done: ["0", "0.00"],
      }[stageRef.stage];
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          unmatchedCount: Number(open[0]),
          unmatchedOpenAmount: open[1],
          matchedCount: stageRef.stage === "open" ? 0 : 1,
          ignoredCount: 0,
        }),
      });
    },
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(
      "/api/bank-reconciliation/transactions/match-overview",
    ),
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: [] }),
      }),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/bank-reconciliation/imports/accounts"),
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: [] }),
      }),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/bank-reconciliation/transactions"),
    async (route) => {
      const url = new URL(route.request().url());
      const status = url.searchParams.get("status") ?? "UNMATCHED";
      const { stage } = stageRef;
      let data: unknown[] = [];
      if (
        status === "UNMATCHED" &&
        url.searchParams.get("includePartial") === "true"
      ) {
        data =
          stage === "open" ? [openTx] : stage === "partial" ? [partialTx] : [];
      } else if (status === "MATCHED") {
        data =
          stage === "open" ? [] : stage === "partial" ? [partialTx] : [doneTx];
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data,
          meta: { nextCursor: null, hasNextPage: false },
        }),
      });
    },
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(
      `/api/bank-reconciliation/transactions/${TX_ID}/suggestions`,
    ),
    async (route) => {
      if (suggestionsStatus !== 200) {
        await route.fulfill({
          status: suggestionsStatus,
          contentType: "application/json",
          body: "{}",
        });
        return;
      }
      const data =
        stageRef.stage === "open"
          ? [firstSuggestion]
          : stageRef.stage === "partial"
            ? [restSuggestion]
            : [];
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data }),
      });
    },
  );
}

// Unmocked shell endpoints (sites, saved views) answer 502 in this harness, so only the bank flow's own
// requests, page errors and non-network console errors count. Failed bank requests are caught by URL below.
function watchErrors(page: Page) {
  const problems: string[] = [];
  const isBank = (url: string) => url.includes("/api/bank-reconciliation");
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  page.on("console", (msg) => {
    if (
      msg.type() === "error" &&
      !msg.text().startsWith("Failed to load resource")
    ) {
      problems.push(`console: ${msg.text()}`);
    }
  });
  page.on("requestfailed", (req) => {
    if (isBank(req.url())) problems.push(`failed: ${req.url()}`);
  });
  page.on("response", (res) => {
    if (isBank(res.url()) && res.status() >= 400)
      problems.push(`${res.status()}: ${res.url()}`);
  });
  return problems;
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, {
    body: await page.screenshot(),
    contentType: "image/png",
  });
}

// The currency symbol position depends on the browser locale, so match the amounts only.
const summaryDe = /^Zugeordnet\s+\D*204,00\D*· Rest\s+\D*47,40\D*$/;

test.describe("Bank reconciliation partial allocation (AUT-1313)", () => {
  test("confirming part of a transfer keeps it in Offen with allocated amount and remainder, rest can be confirmed", async ({
    page,
  }, testInfo) => {
    const stageRef = { stage: "open" as Stage };
    const problems = watchErrors(page);
    await mockApis(page, stageRef);
    await page.route(
      AutoCorePage.apiRouteMatcher(
        `/api/bank-reconciliation/transactions/${TX_ID}/confirm`,
      ),
      async (route) => {
        const body = route.request().postDataJSON() as { invoiceId: string };
        const first = body.invoiceId === "inv-6";
        stageRef.stage = first ? "partial" : "done";
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            id: TX_ID,
            status: "MATCHED",
            version: first ? 2 : 3,
            unallocatedAmount: first ? "47.40" : "0.00",
            allocations: [
              {
                id: first ? "pay-6" : "pay-8",
                invoiceId: body.invoiceId,
                amount: first ? "204.00" : "47.40",
              },
            ],
          }),
        });
      },
    );

    await page.goto("/finance/bank-reconciliation");
    const suggestionCard = page.locator('[data-suggestion-index="0"]');
    await expect(suggestionCard).toContainText("RE-2026-0006");
    await expect(suggestionCard.locator("[data-remaining]")).toContainText(
      /Rest Rechnung:\s+\D*0,00/,
    );
    await expect(suggestionCard.locator("[data-remaining]")).toContainText(
      /Rest Überweisung:\s+\D*47,40/,
    );
    await attach(page, testInfo, "bank-partial-suggestion-remaining-de-1280");

    await page
      .getByRole("button", {
        name: deFinance.bankReconciliation.actions.confirm,
      })
      .click();

    const row = page.getByRole("option", { name: /Max Mustermann/i });
    await expect(row).toBeVisible();
    await expect(row.locator("[data-partial-summary]")).toHaveText(summaryDe);
    await expect(page.locator('[data-suggestion-index="0"]')).toContainText(
      "RE-2026-0008",
    );
    await expect(
      page.getByRole("button", {
        name: deFinance.bankReconciliation.actions.ignore,
      }),
    ).toHaveCount(0);
    await attach(page, testInfo, "bank-partial-remainder-offen-de-1280");

    await page.setViewportSize({ width: 375, height: 812 });
    await expect(row).toBeVisible();
    await row.click();
    await attach(page, testInfo, "bank-partial-remainder-offen-de-375");

    await page
      .getByRole("button", {
        name: deFinance.bankReconciliation.actions.confirm,
      })
      .click();
    await expect(
      page.getByRole("option", { name: /Max Mustermann/i }),
    ).toHaveCount(0);
    await expect(
      page.getByText(deFinance.bankReconciliation.emptyTitle),
    ).toBeVisible();
    await expect(
      page.getByText(
        deFinance.bankReconciliation.toast.confirmed.replace(
          "{{invoiceNumber}}",
          "RE-2026-0008",
        ),
      ),
    ).toBeVisible();
    await attach(page, testInfo, "bank-partial-fully-allocated-de-375");
    expect(problems).toEqual([]);
  });

  test("undo on a partially allocated transfer reverts the latest allocation and keeps the transfer open", async ({
    page,
  }, testInfo) => {
    const stageRef = { stage: "partial" as Stage };
    await mockApis(page, stageRef);
    let undoBody: Record<string, unknown> | null = null;
    await page.route(
      AutoCorePage.apiRouteMatcher(
        `/api/bank-reconciliation/transactions/${TX_ID}/undo`,
      ),
      async (route) => {
        undoBody = route.request().postDataJSON() as Record<string, unknown>;
        stageRef.stage = "open";
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            id: TX_ID,
            status: "UNMATCHED",
            version: 3,
            unallocatedAmount: "251.40",
            allocations: [],
          }),
        });
      },
    );

    await page.goto("/finance/bank-reconciliation");
    await expect(
      page
        .getByRole("option", { name: /Max Mustermann/i })
        .locator("[data-partial-summary]"),
    ).toHaveText(summaryDe);
    await page
      .getByRole("button", { name: deFinance.bankReconciliation.actions.undo })
      .click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("RE-2026-0006");
    await expect(dialog).toContainText(/204,00/);
    await expect(dialog).not.toContainText(/251,40/);
    await attach(page, testInfo, "bank-partial-undo-dialog-de-1280");
    await page
      .getByRole("button", {
        name: deFinance.bankReconciliation.undoDialog.confirm,
      })
      .click();

    await expect(
      page.getByText(deFinance.bankReconciliation.toast.undone),
    ).toBeVisible();
    expect(undoBody).toEqual({ expectedVersion: 2 });
    await expect(page.locator("[data-partial-summary]")).toHaveCount(0);
    await expect(page.locator('[data-suggestion-index="0"]')).toContainText(
      "RE-2026-0006",
    );
    await attach(page, testInfo, "bank-partial-undone-de-1280");
  });

  test("undo of a fully allocated transfer with two allocations reverts only the latest and keeps the first", async ({
    page,
  }, testInfo) => {
    const stageRef = { stage: "done" as Stage };
    await mockApis(page, stageRef);
    let undoBody: Record<string, unknown> | null = null;
    await page.route(
      AutoCorePage.apiRouteMatcher(
        `/api/bank-reconciliation/transactions/${TX_ID}/undo`,
      ),
      async (route) => {
        undoBody = route.request().postDataJSON() as Record<string, unknown>;
        stageRef.stage = "partial";
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            id: TX_ID,
            status: "MATCHED",
            version: 4,
            unallocatedAmount: "47.40",
            allocations: [
              { id: "pay-6", invoiceId: "inv-6", amount: "204.00" },
            ],
          }),
        });
      },
    );

    await page.goto("/finance/bank-reconciliation?status=MATCHED");
    await page
      .getByRole("button", { name: deFinance.bankReconciliation.actions.undo })
      .click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("RE-2026-0008");
    await expect(dialog).toContainText(/47,40/);
    await attach(
      page,
      testInfo,
      "bank-partial-two-allocations-undo-dialog-de-1280",
    );
    await page
      .getByRole("button", {
        name: deFinance.bankReconciliation.undoDialog.confirm,
      })
      .click();
    await expect(
      page.getByText(deFinance.bankReconciliation.toast.undone),
    ).toBeVisible();
    expect(undoBody).toEqual({ expectedVersion: 3 });

    await page
      .getByRole("tab", {
        name: deFinance.bankReconciliation.filters.unmatched,
      })
      .click();
    await expect(
      page
        .getByRole("option", { name: /Max Mustermann/i })
        .locator("[data-partial-summary]"),
    ).toHaveText(summaryDe);
    await expect(page.locator('[data-suggestion-index="0"]')).toContainText(
      "RE-2026-0008",
    );
    await attach(
      page,
      testInfo,
      "bank-partial-two-allocations-kept-first-de-1280",
    );
  });

  test("shows the retry error when suggestions for the remainder fail to load", async ({
    page,
  }, testInfo) => {
    const stageRef = { stage: "partial" as Stage };
    await mockApis(page, stageRef, 500);
    await page.goto("/finance/bank-reconciliation");
    await expect(
      page
        .getByRole("option", { name: /Max Mustermann/i })
        .locator("[data-partial-summary]"),
    ).toHaveText(summaryDe);
    await expect(
      page.getByText(deFinance.bankReconciliation.suggestionsLoadFailed),
    ).toBeVisible();
    await attach(page, testInfo, "bank-partial-suggestions-error-de-1280");
  });
});

test.describe("Bank reconciliation allocation list (AUT-1319)", () => {
  const rowUndo = (page: Page, allocationId: string) =>
    page.locator(`[data-allocation-id="${allocationId}"]`).getByRole("button", {
      name: deFinance.bankReconciliation.allocations.undo,
    });

  test("undo on the first row names its invoice and amount and sends the allocation id", async ({
    page,
  }, testInfo) => {
    const problems = watchErrors(page);
    const stageRef = { stage: "done" as Stage };
    await mockApis(page, stageRef);
    let undoBody: Record<string, unknown> | null = null;
    await page.route(
      AutoCorePage.apiRouteMatcher(
        `/api/bank-reconciliation/transactions/${TX_ID}/undo`,
      ),
      async (route) => {
        undoBody = route.request().postDataJSON() as Record<string, unknown>;
        stageRef.stage = "open";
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
    await test.step("matched transfer lists each invoice with link, amount, user and time", async () => {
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
      await page.getByRole("option").first().click();
      await expect(list).toBeVisible();
      await attach(page, testInfo, "bank-allocations-list-de-375");
      expect(problems).toEqual([]);
      // Back to the Desktop Chrome viewport of the chromium project for the undo step.
      await page.setViewportSize({ width: 1280, height: 720 });
    });

    await test.step("undo on the first row names its invoice and amount and sends the allocation id", async () => {
      await page.goto("/finance/bank-reconciliation?status=MATCHED");
      await rowUndo(page, "pay-6").click();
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
      expect(problems).toEqual([]);
    });
  });

  test("Cmd+K lists one undo action per allocation and undoes the chosen one", async ({
    page,
  }, testInfo) => {
    const problems = watchErrors(page);
    await mockApis(page, { stage: "done" });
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
    await expect(page.getByTestId("bank-allocation-list")).toBeVisible();
    await page.keyboard.press("Control+k");
    await expect(
      page.getByRole("option", { name: "RE-2026-0008 aufheben" }),
    ).toBeVisible();
    await expect(
      page.getByRole("option", { name: "RE-2026-0006 aufheben" }),
    ).toBeVisible();
    await attach(page, testInfo, "bank-allocations-cmdk-undo-de-1280");
    await page.getByRole("option", { name: "RE-2026-0006 aufheben" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("RE-2026-0006");
    await expect(dialog).toContainText(/204,00/);
    await dialog
      .getByRole("button", {
        name: deFinance.bankReconciliation.undoDialog.confirm,
      })
      .click();
    await expect(
      page.getByText(deFinance.bankReconciliation.toast.undone),
    ).toBeVisible();
    expect(undoBody).toEqual({ expectedVersion: 3, allocationId: "pay-6" });
    expect(problems).toEqual([]);
  });

  test("failed row undo shows the error and keeps the allocation listed", async ({
    page,
  }, testInfo) => {
    const problems = watchErrors(page);
    await mockApis(page, { stage: "done" });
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
    await rowUndo(page, "pay-8").click();
    await page
      .getByRole("button", {
        name: deFinance.bankReconciliation.undoDialog.confirm,
      })
      .click();
    const toast = page
      .getByText(deFinance.bankReconciliation.toast.undoFailed)
      .first();
    await expect(toast).toBeVisible();
    await expect(toast).toBeInViewport();
    await expect(page.locator('[data-allocation-id="pay-8"]')).toBeVisible();
    await attach(page, testInfo, "bank-allocations-undo-error-de-1280");
    expect(problems.filter((p) => !p.startsWith("500:"))).toEqual([]);
  });
});
