import { expect, test, type Page } from "@playwright/test";
import deErrors from "../../../locales/de/errors.json" with { type: "json" };
import deFinance from "../../../locales/de/finance.json" with { type: "json" };
import { AutoCorePage } from "./pom/AutoCorePage";
import {
  bankTransaction,
  mockBankReconciliationApis,
} from "./pom/bank-reconciliation-mocks";

const MESSAGES: Record<string, string> = deErrors.codes;

const CASES = [
  {
    code: "BANK_STATEMENT_UNKNOWN_ACCOUNT",
    file: "foreign-account.xml",
    shot: "upload-unknown-account",
  },
  {
    code: "BANK_STATEMENT_UNSUPPORTED_FORMAT",
    file: "bank-export.csv",
    shot: "upload-unsupported-format",
  },
  {
    code: "BANK_STATEMENT_EMPTY",
    file: "empty.xml",
    shot: "upload-empty-file",
  },
  {
    code: "BANK_STATEMENT_INVALID_ENTRY",
    file: "no-reference.xml",
    shot: "upload-invalid-entry",
  },
] as const;

/** Console/page errors and failing responses from the bank API other than the expected 400 on the import endpoint. */
function trackUnexpectedErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      !message.text().startsWith("Failed to load resource")
    )
      errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", (response) => {
    const expected400 =
      response.status() === 400 &&
      response.url().endsWith("/api/bank-reconciliation/imports");
    if (
      response.url().includes("/api/bank-reconciliation/") &&
      response.status() >= 400 &&
      !expected400
    ) {
      errors.push(`${response.status()} ${response.url()}`);
    }
  });
  return errors;
}

test.describe("Bank statement upload errors (AUT-1323)", () => {
  for (const { code, file, shot } of CASES) {
    for (const viewport of [
      { width: 1280, height: 800 },
      { width: 375, height: 812 },
    ]) {
      test(`${code} shows cause and next step at ${viewport.width}px`, async ({
        page,
      }, testInfo) => {
        await page.addInitScript(() => {
          window.localStorage.setItem(
            "e2e-bank-reconciliation-enabled",
            "true",
          );
        });
        await page.setViewportSize(viewport);
        const unexpectedErrors = trackUnexpectedErrors(page);
        await mockBankReconciliationApis(page, {
          transaction: bankTransaction({ id: "tx-up-1", bank_ref: "REF-UP-1" }),
          suggestions: [],
        });
        await page.route(
          AutoCorePage.apiRouteMatcher("/api/bank-reconciliation/imports"),
          (route) =>
            route.fulfill({
              status: 400,
              contentType: "application/json",
              body: JSON.stringify({ statusCode: 400, code, entry: "2" }),
            }),
        );
        await page.goto("/finance/bank-reconciliation");

        await page
          .getByLabel(deFinance.bankReconciliation.aria.uploadInput)
          .setInputFiles({
            name: file,
            mimeType: "application/octet-stream",
            buffer: Buffer.from("x"),
          });

        const toastItem = page
          .locator("[data-sonner-toast]")
          .filter({ hasText: MESSAGES[code].replace("{{entry}}", "2") });
        await expect(toastItem).toBeVisible();
        if (code === "BANK_STATEMENT_UNKNOWN_ACCOUNT") {
          await expect(
            toastItem.getByRole("button", {
              name: deFinance.bankReconciliation.openLegalEntitySettings,
            }),
          ).toBeVisible();
        }
        // Let the toast finish its enter animation so the screenshot shows the settled state.
        await expect(toastItem).toHaveAttribute("data-mounted", "true");
        await expect(toastItem).toHaveCSS("opacity", "1");
        const box = await toastItem.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
        expect(unexpectedErrors).toEqual([]);
        await testInfo.attach(`${shot}-de-${viewport.width}`, {
          body: await page.screenshot(),
          contentType: "image/png",
        });
      });
    }
  }
});
