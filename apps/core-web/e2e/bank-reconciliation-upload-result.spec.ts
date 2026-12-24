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
    importedReturnDebitCount: 0,
    duplicateCount: 0,
    skippedZeroCount: 0,
    rejectedFutureCount: 0,
    deduplicated: false,
  },
  {
    importId: "11111111-1111-4111-8111-111111111111",
    creditEntries: 7,
    debitEntries: 1,
    importedCount: 0,
    importedCreditCount: 0,
    importedDebitCount: 0,
    importedReturnDebitCount: 0,
    duplicateCount: 8,
    skippedZeroCount: 0,
    rejectedFutureCount: 0,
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
      .filter({ hasText: "7 Zahlungseingänge zum Abgleich, 1 Zahlungsausgang übersprungen." });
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

  for (const viewport of [
    { name: "375", width: 375, height: 812 },
    { name: "1280", width: 1280, height: 800 },
  ]) {
    test(`skipped 0 € and future-dated entries share one summary line (AUT-2544, ${viewport.name})`, async ({
      page,
    }, testInfo) => {
      await page.addInitScript(() => {
        window.localStorage.setItem("e2e-bank-reconciliation-enabled", "true");
      });
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await mockBankReconciliationApis(page, {
        transaction: bankTransaction({ id: "tx-res-2", bank_ref: "REF-RES-2" }),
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
              totalEntries: 5,
              creditEntries: 5,
              debitEntries: 0,
              importedCount: 3,
              importedCreditCount: 3,
              importedDebitCount: 0,
              duplicateCount: 0,
              skippedZeroCount: 1,
              rejectedFutureCount: 1,
              warnings: [
                { code: "future_date", entry: 4, bankRef: "REF-FUTURE", bookingDate: "2027-01-15" },
              ],
              deduplicated: false,
            }),
          });
        },
      );
      await page.goto("/finance/bank-reconciliation");
      await page.getByLabel(deFinance.bankReconciliation.aria.uploadInput).setInputFiles({
        name: "statement.xml",
        mimeType: "application/octet-stream",
        buffer: Buffer.from("x"),
      });
      const toast = page.locator("[data-sonner-toast]").filter({
        hasText:
          "3 Zahlungseingänge zum Abgleich, 1 0-€-Buchung übersprungen, 1 Buchung mit Zukunftsdatum abgelehnt.",
      });
      await expect(toast).toBeVisible();
      await expect(toast).toHaveAttribute("data-mounted", "true");
      await expect(toast).toHaveCSS("opacity", "1");
      await testInfo.attach(`upload-result-skipped-future-zero-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });
  }

  for (const viewport of [
    { name: "375", width: 375, height: 812 },
    { name: "1280", width: 1280, height: 800 },
  ]) {
    test(`pending entries are counted and a re-upload reports the recovered booking (AUT-2927, ${viewport.name})`, async ({
      page,
    }, testInfo) => {
      await page.addInitScript(() => {
        window.localStorage.setItem("e2e-bank-reconciliation-enabled", "true");
      });
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await mockBankReconciliationApis(page, {
        transaction: bankTransaction({ id: "tx-res-3", bank_ref: "REF-RES-3" }),
        suggestions: [],
      });
      const counts = [
        { importedCount: 1, importedCreditCount: 1, rejectedFutureCount: 1 },
        { importedCount: 1, importedCreditCount: 1, rejectedFutureCount: 0 },
      ];
      let call = 0;
      await page.route(
        AutoCorePage.apiRouteMatcher("/api/bank-reconciliation/imports"),
        (route) => {
          if (route.request().method() !== "POST") return route.fallback();
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              ...RESULTS[0],
              ...counts[Math.min(call++, counts.length - 1)],
              importedDebitCount: 0,
              skippedPendingCount: 1,
              warnings: [],
            }),
          });
        },
      );
      await page.goto("/finance/bank-reconciliation");
      const input = page.getByLabel(deFinance.bankReconciliation.aria.uploadInput);
      const file = { name: "statement.xml", mimeType: "application/xml", buffer: Buffer.from("x") };
      const toast = (text: string) => page.locator("[data-sonner-toast]").filter({ hasText: text });

      await input.setInputFiles(file);
      const first = toast(
        "1 Zahlungseingang zum Abgleich, 1 Buchung mit Zukunftsdatum abgelehnt, 1 Vormerkung nicht übernommen.",
      );
      await expect(first).toHaveAttribute("data-mounted", "true");
      await expect(first).toHaveCSS("opacity", "1");
      await testInfo.attach(`upload-result-pending-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });

      await page.reload();
      await input.setInputFiles(file);
      const recovered = toast("1 Zahlungseingang zum Abgleich, 1 Vormerkung nicht übernommen.");
      await expect(recovered).toHaveAttribute("data-mounted", "true");
      await expect(recovered).toHaveCSS("opacity", "1");
      await testInfo.attach(`upload-result-recovered-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });
  }
});
