import { expect, test, type Page } from "@playwright/test";
import {
  bankSuggestion,
  bankTransaction,
  mockBankReconciliationApis,
  watchErrors,
} from "./pom/bank-reconciliation-mocks";

const txs = Array.from({ length: 12 }, (_, i) =>
  bankTransaction({
    id: `tx-m-${i + 1}`,
    amount: "251.40",
    remitter_name: i === 0 ? "Moser Karosserie" : `Zahler ${i + 1}`,
    reference_text: `RE-2026-00${10 + i}`,
    bank_ref: `REF-MOBILE-${String(i + 1).padStart(16, "0")}`,
    allocated_amount: "0.00",
    unallocated_amount: "251.40",
    latest_allocation_amount: null,
    latest_allocation_invoice_number: null,
  }),
);

async function open(page: Page) {
  const problems = watchErrors(page);
  await page.addInitScript(() => {
    window.localStorage.setItem("e2e-bank-reconciliation-enabled", "true");
  });
  await mockBankReconciliationApis(page, {
    transaction: txs[0],
    suggestions: [bankSuggestion("inv-1", "RE-2026-0010", "251.40")],
    transactionsFor: () => txs,
  });
  await page.goto("/finance/bank-reconciliation");
  return problems;
}

test.describe("Bank reconciliation phone detail (AUT-1330)", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test("390px: tapping a transaction opens the detail with Confirm in view, Back returns to the list", async ({
    page,
  }, testInfo) => {
    const problems = await open(page);
    await expect(page.getByRole("option", { name: /Moser Karosserie/i })).toBeVisible();
    const confirm = page.locator('[data-action-id="bankTransaction.confirm"]');
    await expect(confirm).toHaveCount(0);
    await testInfo.attach("bank-reconciliation-mobile-list-de-390", {
      body: await page.screenshot(),
      contentType: "image/png",
    });

    await page.getByRole("option", { name: /Moser Karosserie/i }).tap();
    await expect(page.getByTestId("bank-detail-sheet")).toBeVisible();
    await expect(confirm).toBeInViewport({ ratio: 1 });
    const box = await confirm.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await expect(page.getByText(/Umsatz wählen/)).toBeHidden();
    await testInfo.attach("bank-reconciliation-mobile-detail-de-390", {
      body: await page.screenshot(),
      contentType: "image/png",
    });

    await page.getByTestId("bank-detail-back").tap();
    await expect(page.getByTestId("bank-detail-sheet")).toBeHidden();
    await expect(page.getByRole("option", { name: /Moser Karosserie/i })).toBeVisible();
    await expect(confirm).toHaveCount(0);
    await testInfo.attach("bank-reconciliation-mobile-back-de-390", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    expect(problems).toEqual([]);
  });

  test("390px: Enter on a focused row opens the detail and sends no confirm request", async ({
    page,
  }, testInfo) => {
    const problems = await open(page);
    const confirms: string[] = [];
    page.on("request", (req) => {
      if (req.method() === "POST" && req.url().includes("/confirm")) confirms.push(req.url());
    });
    const row = page.getByRole("option", { name: /Moser Karosserie/i });
    await expect(row).toBeVisible();
    await row.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("bank-detail-sheet")).toBeVisible();
    await expect(page.locator('[data-action-id="bankTransaction.confirm"]')).toBeVisible();
    expect(confirms).toEqual([]);
    await testInfo.attach("bank-reconciliation-mobile-enter-opens-de-390", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    expect(problems).toEqual([]);
  });
});

test.describe("Bank reconciliation desktop keeps shortcut hints and inline detail", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("1280px: detail is inline and shortcut hints sit behind an info icon", async ({ page }, testInfo) => {
    const problems = await open(page);
    await expect(page.locator('[data-action-id="bankTransaction.confirm"]')).toBeVisible();
    await expect(page.getByText(/Umsatz wählen/)).toHaveCount(0);
    await page.getByRole('button', { name: 'Tastenkürzel anzeigen' }).click();
    await expect(page.getByText(/Umsatz wählen/)).toBeVisible();
    await expect(page.getByTestId("bank-detail-sheet")).toHaveCount(0);
    await testInfo.attach("bank-reconciliation-desktop-inline-de-1280", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    expect(problems).toEqual([]);
  });
});

test.describe("Bank reconciliation bulk review (AUT-2924)", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("375px: the review dialog shows payment and invoice before anything is booked", async ({
    page,
  }, testInfo) => {
    const problems = await open(page);
    await page.route("**/api/bank-reconciliation/transactions/match-overview*", (route) =>
      route.fulfill({
        json: {
          data: txs.slice(0, 2).map((tx, i) => ({
            transactionId: tx.id,
            version: 1,
            quality: "UNAMBIGUOUS",
            bookingDate: "2026-11-10",
            remitterName: tx.remitter_name,
            referenceText: tx.reference_text,
            isCredit: true,
            amount: "251.40",
            match: {
              invoiceId: `inv-${i + 1}`,
              invoiceNumber: tx.reference_text,
              customerName: tx.remitter_name,
              outstandingAmount: "251.40",
            },
          })),
        },
      }),
    );
    await page.reload();

    await page.locator('[data-action-id="bankTransaction.reviewMatches"]').click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("checkbox")).toHaveCount(2);
    await expect(page.locator('[data-action-id="bankTransaction.bookMatches"]')).toBeInViewport();
    await testInfo.attach("bank-bulk-review-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    expect(problems).toEqual([]);
  });
});
