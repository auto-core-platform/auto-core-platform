import { expect, test } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";

const tx = {
  id: "tx-tablet-1",
  legal_entity_id: "le-1",
  import_id: "imp-1",
  receiving_iban: "AT611904300234573201",
  booking_date: "2026-11-10",
  value_date: "2026-11-10",
  amount: "251.40",
  currency: "EUR",
  is_credit: true,
  non_eur: false,
  remitter_name: "Andrea Leitner-Mustermann GmbH",
  remitter_iban_last4: "4321",
  reference_text: "RE-2026-0006 Rechnung Reparatur Fahrzeug Oktober 2026",
  bank_ref: "REF-TABLET-0000000000000001",
  createdAt: "2026-11-10T10:00:00.000Z",
  status: "UNMATCHED",
  version: 1,
  allocated_amount: "0.00",
  unallocated_amount: "251.40",
  latest_allocation_amount: null,
  latest_allocation_invoice_number: null,
};

test.use({ viewport: { width: 768, height: 1024 }, hasTouch: true });

test.describe("Bank reconciliation tablet layout (AUT-1329)", () => {
  test("768px: no horizontal overflow, readable reference, confirm inside card, names not clipped", async ({
    page,
  }, testInfo) => {
    const problems: string[] = [];
    page.on("pageerror", (e) => problems.push(e.message));
    await page.addInitScript(() => {
      window.localStorage.setItem("e2e-bank-reconciliation-enabled", "true");
    });
    await page.route(
      AutoCorePage.apiRouteMatcher("/api/bank-reconciliation/transactions"),
      async (route) => {
        const url = new URL(route.request().url());
        const data = url.searchParams.get("status") === "UNMATCHED" ? [tx] : [];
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
        `/api/bank-reconciliation/transactions/${tx.id}/suggestions`,
      ),
      (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ data: [] }),
        }),
    );

    await page.goto("/finance/bank-reconciliation");
    const row = page.getByRole("option", { name: /Andrea Leitner/i });
    await expect(row).toBeVisible();

    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);

    // The name in the list shows at least 20 characters (not truncated to "Andrea…").
    const nameClipped = await row.locator("span.truncate").first().evaluate(
      (el) => el.scrollWidth - el.clientWidth,
    );
    expect(nameClipped).toBe(0);

    // The reference box is wide enough for words, not single characters.
    const refBox = page
      .locator("p", { hasText: "Rechnung Reparatur Fahrzeug" })
      .first();
    const refBoxWidth = (await refBox.boundingBox())?.width ?? 0;
    expect(refBoxWidth).toBeGreaterThan(300);

    // Confirm stays inside the viewport.
    const confirm = page.locator('[data-action-id="bankTransaction.confirm"]').first();
    const box = await confirm.boundingBox();
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(768);
    expect(problems).toEqual([]);

    await testInfo.attach("bank-reconciliation-tablet-detail-de-768", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });
});
