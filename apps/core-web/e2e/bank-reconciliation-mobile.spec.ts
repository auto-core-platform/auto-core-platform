import { expect, test, type Page } from "@playwright/test";
import deFinance from "../../../locales/de/finance.json" with { type: "json" };
import { AutoCorePage } from "./pom/AutoCorePage";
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

test.describe("Bank reconciliation phone invoice facts (AUT-2918)", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test("390px: card and search hit with dates fit, the number opens a new tab and keeps the selection", async ({
    page,
    context,
  }, testInfo) => {
    const problems = await open(page);
    await page.route(AutoCorePage.apiRouteMatcher("/api/bank-reconciliation/transactions/tx-m-1/candidates"), (route) =>
      route.fulfill({
        json: {
          data: [
            {
              invoiceId: "inv-2",
              invoiceNumber: "RE-2026-0004",
              customerName: "Johanna Huber-Obermayer Karosseriebau",
              invoiceDate: "2026-11-01",
              dueDate: "2026-11-15",
              outstandingAmount: "300.00",
              suggestedAmount: "251.40",
            },
          ],
        },
      }),
    );
    await page.getByRole("option", { name: /Moser Karosserie/i }).tap();

    const checkbox = page.locator('[data-suggestion-check="0"]');
    await checkbox.check();
    const link = page.getByRole("link", {
      name: deFinance.bankReconciliation.facts.openInNewTab.replace("{{number}}", "RE-2026-0010"),
    });
    await expect.poll(async () => Math.round((await link.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44);
    const popupPromise = context.waitForEvent("page");
    await link.tap();
    const popup = await popupPromise;
    await expect(popup).toHaveURL(/\/sales\/invoices\/inv-1$/);
    await popup.close();
    await expect(checkbox).toBeChecked();

    await page.getByRole("searchbox", { name: deFinance.bankReconciliation.manual.searchLabel }).fill("Huber");
    const row = page.getByRole("button", { name: /RE-2026-0004/ });
    await expect(row).toContainText("Johanna Huber-Obermayer Karosseriebau");
    // At the end of the sheet the pinned actions sit below the hit, not on top of it.
    const sheet = page.getByTestId("bank-detail-sheet");
    await sheet.locator("[data-detail-scroll]").evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await expect(row).toBeInViewport({ ratio: 1 });
    await expect(async () => {
      const hit = await row.boundingBox();
      const actions = await sheet.locator("[data-detail-actions]").boundingBox();
      expect((hit?.y ?? 999) + (hit?.height ?? 0)).toBeLessThanOrEqual(actions?.y ?? 0);
    }).toPass();
    await expect(row).toContainText("01.11.2026");
    await expect(row).toContainText("15.11.2026");
    await expect(row).toContainText("300,00");
    const fits = () =>
      page.evaluate(() =>
        [
          document.documentElement,
          ...document.querySelectorAll<HTMLElement>(
            "[data-detail-scroll], [data-suggestion-card], [data-candidate-row], [data-invoice-facts]",
          ),
        ].every((node) => node.scrollWidth <= node.clientWidth),
      );
    await expect.poll(fits).toBe(true);
    await testInfo.attach("bank-invoice-facts-phone-de-390", {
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
