import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import {
  bankTransaction,
  mockFilterableBankList,
  watchBankErrors,
} from "./pom/bank-reconciliation-mocks";

const IBAN_MAIN = "AT611904300234573201";
const IBAN_SECOND = "AT022050302101023600";

const credit = (id: string, name: string, amount: string, iban: string) =>
  bankTransaction({
    id,
    receiving_iban: iban,
    remitter_name: name,
    amount,
    booking_date: "2026-11-10",
    value_date: "2026-11-10",
    reference_text: `Zahlung ${name}`,
    bank_ref: `REF-${id}`,
    allocated_amount: "0.00",
    unallocated_amount: amount,
    latest_allocation_amount: null,
    latest_allocation_invoice_number: null,
  });

const ROWS = [
  credit("tx-main", "Johanna Huber", "250.00", IBAN_MAIN),
  credit("tx-second", "Muster GmbH", "1250.50", IBAN_SECOND),
];

const importOf = (iban: string, id: string) => ({
  id,
  legal_entity_id: "le-1",
  receiving_iban: iban,
  file_name: `${id}.xml`,
  statement_id: id,
  uploaded_by: "Anna Buchhalterin",
  imported_count: 1,
  duplicate_count: 0,
  total_entries: 1,
  booking_from: "2026-11-01",
  booking_to: "2026-11-30",
  createdAt: "2026-12-01T09:30:00.000Z",
});

async function mockApis(page: Page, ibans: string[]) {
  await page.addInitScript(() => {
    window.localStorage.setItem("e2e-bank-reconciliation-enabled", "true");
  });
  await mockFilterableBankList(page, ROWS);
  const json = (body: unknown) => ({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
  const visible = (params: URLSearchParams) => {
    const iban = params.get("receiving_iban");
    return ROWS.filter(
      (row) =>
        (ibans.length > 1 || row.receiving_iban === ibans[0]) &&
        (!iban || row.receiving_iban === iban),
    );
  };
  // Registered after the shared mock, so these handlers win: they know the account filter.
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/bank-reconciliation/transactions"),
    (route) => {
      const params = new URL(route.request().url()).searchParams;
      const data =
        (params.get("status") ?? "UNMATCHED") === "UNMATCHED"
          ? visible(params)
          : [];
      return route.fulfill(
        json({ data, meta: { nextCursor: null, hasNextPage: false } }),
      );
    },
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(
      "/api/bank-reconciliation/transactions/summary",
    ),
    (route) => {
      const hits = visible(new URL(route.request().url()).searchParams);
      const sum = hits.reduce((total, row) => total + Number(row.amount), 0);
      return route.fulfill(
        json({
          unmatchedCount: hits.length,
          unmatchedOpenAmount: sum.toFixed(2),
          matchedCount: 0,
          ignoredCount: 0,
        }),
      );
    },
  );
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/bank-reconciliation/imports/accounts"),
    (route) =>
      route.fulfill(
        json({
          data: ibans.map((iban, index) => ({
            legal_entity_id: "le-1",
            receiving_iban: iban,
            last_import: importOf(iban, `imp-${index}`),
            booked_until: "2026-11-30",
            gaps: [],
            balance_issues: [],
          })),
        }),
      ),
  );
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, {
    body: await page.screenshot(),
    contentType: "image/png",
  });
}

const row = (page: Page, name: string) =>
  page.getByRole("option", { name: new RegExp(name) });

test.describe("Bank reconciliation with two accounts (AUT-2922)", () => {
  test("two accounts: every row names its account and the filter narrows the list", async ({
    page,
  }, testInfo) => {
    const problems = watchBankErrors(page);
    await mockApis(page, [IBAN_MAIN, IBAN_SECOND]);
    // Tall enough that both rows and their accounts are in the screenshot.
    await page.setViewportSize({ width: 1280, height: 1400 });
    await page.goto("/finance/bank-reconciliation");

    await expect(row(page, "Johanna Huber")).toBeVisible();
    await expect(row(page, "Muster GmbH")).toBeVisible();
    await expect(page.getByTestId("bank-row-account")).toHaveText([
      "AT61…3201",
      "AT02…3600",
    ]);
    await attach(page, testInfo, "bank-two-accounts-all-de-1280");

    await page.getByRole("combobox", { name: "Konto" }).click();
    await page.getByRole("option", { name: "AT02…3600" }).click();
    await expect(page).toHaveURL(/iban=AT022050302101023600/);
    await expect(row(page, "Muster GmbH")).toBeVisible();
    await expect(row(page, "Johanna Huber")).toHaveCount(0);
    await expect(page.getByTestId("bank-open-summary")).toContainText(
      /Offen: 1 Umsatz/,
    );
    await attach(page, testInfo, "bank-two-accounts-filtered-de-1280");
    expect(problems).toEqual([]);
  });

  test("two accounts fit 375px with a 44px account filter", async ({
    page,
  }, testInfo) => {
    await mockApis(page, [IBAN_MAIN, IBAN_SECOND]);
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto("/finance/bank-reconciliation");
    await page.getByRole("button", { name: "Filter", exact: true }).click();
    const filter = page.getByRole("combobox", { name: "Konto" });
    await expect(filter).toBeVisible();
    expect((await filter.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(
      44,
    );
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    // Centre it: at the bottom edge the fixed mobile nav would cover the select.
    await filter.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await expect(filter).toBeInViewport({ ratio: 1 });
    const covered = await filter.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const top = document.elementFromPoint(
        box.left + box.width / 2,
        box.top + box.height / 2,
      );
      return !el.contains(top);
    });
    expect(covered).toBe(false);
    await attach(page, testInfo, "bank-two-accounts-de-375");
  });

  test("one account: no account filter and no account in the rows", async ({
    page,
  }, testInfo) => {
    await mockApis(page, [IBAN_MAIN]);
    await page.goto("/finance/bank-reconciliation");
    await expect(row(page, "Johanna Huber")).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Konto" })).toHaveCount(0);
    await expect(page.getByTestId("bank-row-account")).toHaveCount(0);
    await attach(page, testInfo, "bank-one-account-no-filter-de-1280");
  });
});
