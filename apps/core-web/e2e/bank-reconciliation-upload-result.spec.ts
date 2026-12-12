import { expect, test } from "@playwright/test";
import deFinance from "../../../locales/de/finance.json" with { type: "json" };
import { AutoCorePage } from "./pom/AutoCorePage";
import {
  bankTransaction,
  mockBankReconciliationApis,
} from "./pom/bank-reconciliation-mocks";

const RESULTS = [
  {
    importId: "11111111-1111-4111-8111-111111111111",
    creditEntries: 7,
    debitEntries: 1,
    importedCount: 8,
    importedCreditCount: 7,
    importedDebitCount: 1,
    duplicateCount: 0,
    deduplicated: false,
  },
  {
    importId: "11111111-1111-4111-8111-111111111111",
    creditEntries: 7,
    debitEntries: 1,
    importedCount: 0,
    importedCreditCount: 0,
    importedDebitCount: 0,
    duplicateCount: 8,
    deduplicated: true,
  },
];

test.describe("Bank statement upload result (AUT-1325)", () => {
  test("first upload separates credits and debits, re-upload is a hint", async ({
    page,
  }, testInfo) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("e2e-bank-reconciliation-enabled", "true");
    });
    await page.setViewportSize({ width: 375, height: 812 });
    await mockBankReconciliationApis(page, {
      transaction: bankTransaction({ id: "tx-res-1", bank_ref: "REF-RES-1" }),
      suggestions: [],
    });
    let call = 0;
    await page.route(
      AutoCorePage.apiRouteMatcher("/api/bank-reconciliation/imports"),
      (route) => {
        if (route.request().method() !== "POST") return route.fallback();
        const body = RESULTS[Math.min(call++, RESULTS.length - 1)];
        return route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify({
            ...body,
            legalEntityId: "22222222-2222-4222-8222-222222222222",
            receivingIban: "AT611904300234573201",
            statementId: null,
            format: "camt.053",
            totalEntries: 8,
          }),
        });
      },
    );
    await page.goto("/finance/bank-reconciliation");
    const input = page.getByLabel(deFinance.bankReconciliation.aria.uploadInput);
    const file = {
      name: "statement.xml",
      mimeType: "application/octet-stream",
      buffer: Buffer.from("x"),
    };

    await input.setInputFiles(file);
    const success = page
      .locator("[data-sonner-toast]")
      .filter({ hasText: "7 Gutschriften zum Abgleich, 1 Abbuchung übersprungen." });
    await expect(success).toBeVisible();
    await expect(
      success.getByRole("button", {
        name: deFinance.bankReconciliation.showFirstOpen,
      }),
    ).toBeVisible();
    await expect(success).toHaveAttribute("data-mounted", "true");
    await expect(success).toHaveCSS("opacity", "1");
    await testInfo.attach("upload-result-credits-debits-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });

    await success.getByRole("button", { name: deFinance.bankReconciliation.showFirstOpen }).click();
    await expect(page).toHaveURL(/finance\/bank-reconciliation(\?(?!.*status=).*)?$/);
    await expect(success).toBeHidden();

    await input.setInputFiles(file);
    const info = page
      .locator("[data-sonner-toast]")
      .filter({ hasText: deFinance.bankReconciliation.uploadAlreadyImported });
    await expect(info).toBeVisible();
    await expect(info).toHaveAttribute("data-type", "info");
    await expect(info).toHaveAttribute("data-mounted", "true");
    await expect(info).toHaveCSS("opacity", "1");
    await testInfo.attach("upload-result-already-imported-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });
});
