import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";

type Row = {
  id: string;
  remitter_name: string;
  amount: string;
  booking_date: string;
  reference_text: string;
  bank_ref: string;
};

const ROWS: Row[] = [
  {
    id: "tx-huber",
    remitter_name: "Johanna Huber",
    amount: "250.00",
    booking_date: "2026-11-03",
    reference_text: "Anzahlung Auftrag",
    bank_ref: "REF-S-1",
  },
  {
    id: "tx-muster",
    remitter_name: "Muster GmbH",
    amount: "1250.50",
    booking_date: "2026-11-10",
    reference_text: "RE-2026-0001",
    bank_ref: "REF-S-2",
  },
  {
    id: "tx-bau",
    remitter_name: "Huber Bau KG",
    amount: "826.30",
    booking_date: "2026-10-20",
    reference_text: "Sammelzahlung",
    bank_ref: "REF-S-3",
  },
];

const toItem = (row: Row) => ({
  ...row,
  legal_entity_id: "le-1",
  import_id: "imp-1",
  receiving_iban: "AT611904300234573201",
  value_date: row.booking_date,
  currency: "EUR",
  is_credit: true,
  non_eur: false,
  remitter_iban_last4: null,
  status: "UNMATCHED",
  version: 1,
  allocated_amount: "0.00",
  unallocated_amount: row.amount,
  latest_allocation_amount: null,
  latest_allocation_invoice_number: null,
  createdAt: "2026-11-10T10:00:00.000Z",
});

function matches(row: Row, q: string): boolean {
  const term = q.trim().toLowerCase();
  if (!term) return true;
  const amount = term.replace(",", ".");
  return (
    row.remitter_name.toLowerCase().includes(term) ||
    row.reference_text.toLowerCase().includes(term) ||
    row.bank_ref.toLowerCase().includes(term) ||
    Number(row.amount) === Number(amount)
  );
}

async function mockApis(page: Page, summaryStatus = 200) {
  const seenQueries: string[] = [];
  await page.addInitScript(() => {
    window.localStorage.setItem("e2e-bank-reconciliation-enabled", "true");
  });
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/bank-reconciliation/transactions"),
    async (route) => {
      const url = new URL(route.request().url());
      const q = url.searchParams.get("q") ?? "";
      seenQueries.push(q);
      const status = url.searchParams.get("status") ?? "UNMATCHED";
      const data =
        status === "UNMATCHED"
          ? ROWS.filter((r) => matches(r, q)).map(toItem)
          : [];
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
      "/api/bank-reconciliation/transactions/summary",
    ),
    async (route) => {
      const q = new URL(route.request().url()).searchParams.get("q") ?? "";
      const hits = ROWS.filter((r) => matches(r, q));
      const sum = hits.reduce((acc, r) => acc + Number(r.amount), 0);
      await route.fulfill({
        status: summaryStatus,
        contentType: "application/json",
        body: JSON.stringify({
          unmatchedCount: hits.length,
          unmatchedOpenAmount: sum.toFixed(2),
          matchedCount: 4,
          ignoredCount: 1,
        }),
      });
    },
  );
  await page.route(
    /\/api\/bank-reconciliation\/transactions\/[^/]+\/suggestions$/,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: [] }),
      }),
  );
  return seenQueries;
}

function watchErrors(page: Page) {
  const problems: string[] = [];
  const isBank = (url: string) => url.includes("/api/bank-reconciliation");
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  page.on("response", (res) => {
    if (isBank(res.url()) && res.status() >= 400)
      problems.push(`${res.status()}: ${res.url()}`);
  });
  return problems;
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, {
    body: await page.screenshot(),
    contentType: "image/png",
  });
}

const row = (page: Page, name: string) =>
  page.getByRole("option", { name: new RegExp(name) });
const search = (page: Page) =>
  page.getByRole("searchbox", { name: "Umsätze durchsuchen" });

test.describe("Bank reconciliation search, filter and summary (AUT-1327)", () => {
  test("searching 'huber' and '250' finds Johanna Huber, the search survives a reload", async ({
    page,
  }, testInfo) => {
    const problems = watchErrors(page);
    await mockApis(page);
    await page.goto("/finance/bank-reconciliation");

    await expect(page.getByTestId("bank-open-summary")).toContainText(
      /Offen: 3 Umsätze/,
    );
    await expect(page.getByTestId("bank-open-summary")).toContainText(
      /2\.326,80/,
    );
    await expect(page.getByRole("tab", { name: /Offen\s*3/ })).toBeVisible();
    await expect(
      page.getByRole("tab", { name: /Zugeordnet\s*4/ }),
    ).toBeVisible();

    await search(page).fill("huber");
    await expect(page).toHaveURL(/q=huber/);
    await expect(row(page, "Johanna Huber")).toBeVisible();
    await expect(row(page, "Muster GmbH")).toHaveCount(0);
    await expect(page.getByTestId("bank-open-summary")).toContainText(
      /Offen: 2 Umsätze/,
    );

    await search(page).fill("250");
    await expect(page).toHaveURL(/q=250/);
    await expect(row(page, "Johanna Huber")).toBeVisible();
    await expect(row(page, "Huber Bau KG")).toHaveCount(0);
    await attach(page, testInfo, "bank-search-amount-250-de");

    await page.reload();
    await expect(search(page)).toHaveValue("250");
    await expect(row(page, "Johanna Huber")).toBeVisible();
    await expect(row(page, "Muster GmbH")).toHaveCount(0);
    await attach(page, testInfo, "bank-search-reload-keeps-search-de");
    expect(problems).toEqual([]);
  });

  test("quick period sets from/to in the URL and clearing resets everything", async ({
    page,
  }, testInfo) => {
    const problems = watchErrors(page);
    await mockApis(page);
    await page.goto("/finance/bank-reconciliation");

    await page.getByRole("button", { name: "Vormonat" }).click();
    await expect(page).toHaveURL(/from=\d{4}-\d{2}-01/);
    await expect(page).toHaveURL(/to=\d{4}-\d{2}-\d{2}/);
    await expect(
      page.getByRole("button", { name: "Vormonat" }),
    ).toHaveAttribute("aria-pressed", "true");
    await attach(page, testInfo, "bank-period-previous-month-de");

    await page.getByRole("button", { name: "Filter zurücksetzen" }).click();
    await expect(page).not.toHaveURL(/from=|q=/);
    expect(problems).toEqual([]);
  });

  test("a search without hits shows the empty state, not the upload prompt", async ({
    page,
  }, testInfo) => {
    await mockApis(page);
    await page.goto("/finance/bank-reconciliation?q=nobody");
    await expect(page.getByText("Keine Treffer")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Kontoauszug hochladen" }),
    ).toHaveCount(1); // header action only, none inside the empty state
    await attach(page, testInfo, "bank-search-empty-de");
  });

  test("a failing summary keeps the list usable, just without counts", async ({
    page,
  }, testInfo) => {
    await mockApis(page, 500);
    await page.goto("/finance/bank-reconciliation");
    await expect(row(page, "Johanna Huber")).toBeVisible();
    await expect(page.getByTestId("bank-open-summary")).toHaveCount(0);
    await attach(page, testInfo, "bank-summary-error-list-usable-de");
  });

  test("filters and summary fit a 375px viewport with 44px targets", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await mockApis(page);
    await page.goto("/finance/bank-reconciliation?q=huber");
    await expect(row(page, "Johanna Huber")).toBeVisible();
    for (const target of [
      search(page),
      page.getByRole("button", { name: "Vormonat" }),
      page.getByRole("button", { name: "Filter zurücksetzen" }),
    ]) {
      const box = await target.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await attach(page, testInfo, "bank-search-filters-de-375");
  });
});
