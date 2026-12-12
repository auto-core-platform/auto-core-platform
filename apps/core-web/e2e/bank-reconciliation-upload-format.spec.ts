import { expect, test } from "@playwright/test";
import deFinance from "../../../locales/de/finance.json" with { type: "json" };
import {
  bankTransaction,
  mockBankReconciliationApis,
  watchBankErrors,
} from "./pom/bank-reconciliation-mocks";

test.describe("Bank statement upload format hint (AUT-1324)", () => {
  for (const viewport of [
    { width: 375, height: 812 },
    { width: 1280, height: 800 },
  ]) {
    test(`file picker accepts only XML and shows the camt.053 hint at ${viewport.width}px`, async ({
      page,
    }, testInfo) => {
      await page.addInitScript(() => {
        window.localStorage.setItem("e2e-bank-reconciliation-enabled", "true");
      });
      await page.setViewportSize(viewport);
      const errors = watchBankErrors(page);
      await mockBankReconciliationApis(page, {
        transaction: bankTransaction({ id: "tx-fmt-1", bank_ref: "REF-FMT-1" }),
        suggestions: [],
      });
      await page.goto("/finance/bank-reconciliation");

      const hint = page.getByTestId("bank-statement-format-hint");
      await expect(hint).toHaveText(deFinance.bankReconciliation.uploadFormatHint);
      const accept = await page
        .getByLabel(deFinance.bankReconciliation.aria.uploadInput)
        .getAttribute("accept");
      expect(accept).not.toContain(".csv");
      expect(accept).toContain(".xml");
      expect(errors).toEqual([]);
      await testInfo.attach(`upload-format-hint-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });
  }
});
