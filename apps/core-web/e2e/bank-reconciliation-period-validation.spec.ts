import { expect, test, type Page, type TestInfo } from "@playwright/test";
import {
  bankTransaction,
  mockFilterableBankList,
  watchBankErrors,
} from "./pom/bank-reconciliation-mocks";

const ROWS = [
  bankTransaction({
    id: "tx-huber",
    remitter_name: "Johanna Huber",
    amount: "250.00",
    booking_date: "2026-11-15",
    value_date: "2026-11-15",
    reference_text: "Anzahlung Auftrag",
    bank_ref: "REF-P-1",
    allocated_amount: "0.00",
    unallocated_amount: "250.00",
    latest_allocation_amount: null,
    latest_allocation_invoice_number: null,
  }),
];

async function open(page: Page, query: string) {
  const dateRequests: string[] = [];
  page.on("request", (request) => {
    const url = request.url();
    if (
      url.includes("/api/bank-reconciliation/transactions") &&
      /date(From|To)=/.test(url)
    ) {
      dateRequests.push(url);
    }
  });
  await page.addInitScript(() => {
    window.localStorage.setItem("e2e-bank-reconciliation-enabled", "true");
  });
  await mockFilterableBankList(page, ROWS);
  await page.goto(`/finance/bank-reconciliation${query}`);
  return dateRequests;
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, {
    body: await page.screenshot(),
    contentType: "image/png",
  });
}

test.describe("Bank period fields (AUT-2594)", () => {
  for (const viewport of [
    { width: 375, height: 812 },
    { width: 1280, height: 800 },
  ]) {
    test(`reversed period: labelled fields, hint at "Bis", no request, no empty state (${viewport.width})`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      const problems = watchBankErrors(page);
      const dateRequests = await open(page, "?from=2026-12-31&to=2026-01-01");

      await expect(page.getByText("Von", { exact: true })).toBeVisible();
      await expect(page.getByText("Bis", { exact: true })).toBeVisible();
      await expect(page.locator("#bank-date-to-error")).toHaveText(
        "Bis liegt vor Von.",
      );
      await expect(page.locator("#bank-date-to")).toHaveAttribute(
        "aria-describedby",
        "bank-date-to-error",
      );
      await expect(page.getByText("Keine Treffer")).toHaveCount(0);
      expect(dateRequests).toEqual([]);
      await attach(
        page,
        testInfo,
        `aut-2594-bank-reversed-de-${viewport.width}`,
      );
      expect(problems).toEqual([]);
    });
  }

  test("an impossible day in the URL (30.02.) is never sent to the API", async ({
    page,
  }, testInfo) => {
    const dateRequests = await open(page, "?from=2026-02-30");
    await expect(
      page.getByRole("option", { name: /Johanna Huber/ }),
    ).toBeVisible();
    await expect(page.locator("#bank-date-from")).toHaveValue("");
    expect(dateRequests).toEqual([]);
    await attach(page, testInfo, "aut-2594-bank-impossible-day-de-1280");
  });

  test("a valid period still filters and shows no hint", async ({ page }) => {
    const dateRequests = await open(page, "?from=2026-11-01&to=2026-11-30");
    await expect(
      page.getByRole("option", { name: /Johanna Huber/ }),
    ).toBeVisible();
    await expect(page.locator("#bank-date-to-error")).toHaveCount(0);
    expect(dateRequests.length).toBeGreaterThan(0);
  });
});
