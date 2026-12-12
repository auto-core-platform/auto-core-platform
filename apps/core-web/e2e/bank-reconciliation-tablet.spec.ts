import { expect, test } from "@playwright/test";
import {
  bankTransaction,
  mockBankReconciliationApis,
  watchErrors,
} from "./pom/bank-reconciliation-mocks";

const tx = bankTransaction({
  id: "tx-tablet-1",
  amount: "251.40",
  remitter_name: "Andrea Leitner-Mustermann GmbH",
  reference_text: "RE-2026-0006 Rechnung Reparatur Fahrzeug Oktober 2026",
  bank_ref: "REF-TABLET-0000000000000001",
  allocated_amount: "0.00",
  unallocated_amount: "251.40",
  latest_allocation_amount: null,
  latest_allocation_invoice_number: null,
});

test.use({ viewport: { width: 768, height: 1024 }, hasTouch: true });

test.describe("Bank reconciliation tablet layout (AUT-1329)", () => {
  test("768px: no horizontal overflow, readable reference, confirm inside card, names not clipped", async ({
    page,
  }, testInfo) => {
    const problems = watchErrors(page);
    await page.addInitScript(() => {
      window.localStorage.setItem("e2e-bank-reconciliation-enabled", "true");
    });
    await mockBankReconciliationApis(page, {
      transaction: tx,
      suggestions: [],
    });

    await page.goto("/finance/bank-reconciliation");
    const row = page.locator('[role="option"]', { hasText: /Andrea Leitner/i });
    await expect(row).toBeVisible();
    await expect(page.locator('[data-action-id="bankTransaction.confirm"]')).toHaveCount(0);
    await row.click();
    await expect(page.getByTestId("bank-detail-sheet")).toBeVisible();

    await testInfo.attach("bank-reconciliation-tablet-detail-de-768", {
      body: await page.screenshot(),
      contentType: "image/png",
    });

    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);

    // The name in the list shows at least 20 characters (not truncated to "Andrea…").
    const nameClipped = await row
      .locator("span.truncate")
      .first()
      .evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(nameClipped).toBe(0);

    // The reference box is wide enough for words, not single characters.
    const refBox = page
      .locator("p", { hasText: "Rechnung Reparatur Fahrzeug" })
      .first();
    const refBoxWidth = (await refBox.boundingBox())?.width ?? 0;
    expect(refBoxWidth).toBeGreaterThan(300);

    // Confirm stays inside the detail card.
    const confirm = page
      .locator('[data-action-id="bankTransaction.confirm"]')
      .first();
    const box = await confirm.boundingBox();
    const card = await page
      .locator('[data-action-id="bankTransaction.confirm"]')
      .first()
      .locator("xpath=ancestor::div[contains(@class,'rounded')][1]")
      .boundingBox();
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(
      (card?.x ?? 0) + (card?.width ?? 0),
    );
    expect(problems).toEqual([]);
  });
});
