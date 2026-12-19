import { expect, test } from "@playwright/test";
import deFinance from "../../../locales/de/finance.json" with { type: "json" };
import {
  bankTransaction,
  mockBankReconciliationApis,
  watchErrors,
} from "./pom/bank-reconciliation-mocks";

const tx = bankTransaction({ id: "tx-kbd-1", bank_ref: "REF-KBD-1" });

async function openPage(page: import("@playwright/test").Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem("e2e-bank-reconciliation-enabled", "true");
  });
  await mockBankReconciliationApis(page, { transaction: tx, suggestions: [] });
  await page.goto("/finance/bank-reconciliation");
}

test.describe("Bank reconciliation keyboard (AUT-2696)", () => {
  test("375px: Enter on a focused row opens the detail", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const problems = watchErrors(page);
    await openPage(page);
    const row = page.locator('[role="option"][data-row-id="tx-kbd-1"]');
    await expect(row).toBeVisible();
    await expect(page.getByTestId("bank-detail-sheet")).toHaveCount(0);
    await row.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("bank-detail-sheet")).toBeVisible();
    expect(problems).toEqual([]);
    await testInfo.attach("enter-opens-detail-compact-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });

  test("375px: no Enter-confirm hint is shown while the detail is closed", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await openPage(page);
    await expect(page.locator('[role="option"][data-row-id="tx-kbd-1"]')).toBeVisible();
    await expect(page.getByText(deFinance.bankReconciliation.shortcuts.confirm)).toBeHidden();
    await testInfo.attach("no-enter-confirm-hint-compact-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });

  for (const width of [375, 1280]) {
    test(`${width}px: upload has a single tab stop and a plain format label`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 800 });
      await openPage(page);
      const input = page.getByLabel(deFinance.bankReconciliation.aria.uploadInput);
      await expect(input).toHaveAttribute("tabindex", "-1");
      const button = page.getByRole("button", { name: deFinance.bankReconciliation.uploadStatement });
      await button.focus();
      await page.keyboard.press("Tab");
      await expect(input).not.toBeFocused();
      await page.getByTestId("bank-statement-format-hint").click();
      const hint = page.getByText(deFinance.bankReconciliation.uploadFormatHint);
      await expect(hint).toBeVisible();
      await expect(hint).not.toContainText("camt");
      await testInfo.attach(`upload-single-tab-stop-de-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });
  }
});
