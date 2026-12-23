import { expect, test, type Page, type TestInfo } from "@playwright/test";
import {
  bankTransaction,
  mockFilterableBankList,
  watchBankErrors,
} from "./pom/bank-reconciliation-mocks";

const monthDay = (monthOffset: number, day: number) => {
  const date = new Date(
    new Date().getFullYear(),
    new Date().getMonth() + monthOffset,
    day,
  );
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

const open = (
  id: string,
  name: string,
  amount: string,
  day: string,
  ref: string,
  bankRef: string,
) =>
  bankTransaction({
    id,
    remitter_name: name,
    amount,
    booking_date: day,
    value_date: day,
    reference_text: ref,
    bank_ref: bankRef,
    allocated_amount: "0.00",
    unallocated_amount: amount,
    latest_allocation_amount: null,
    latest_allocation_invoice_number: null,
  });

// Booking days are relative to today so the "Vormonat" quick pick stays valid in every month.
const ROWS = [
  open(
    "tx-huber",
    "Johanna Huber",
    "250.00",
    monthDay(-1, 15),
    "Anzahlung Auftrag",
    "REF-S-1",
  ),
  open(
    "tx-muster",
    "Muster GmbH",
    "1250.50",
    monthDay(-1, 20),
    "RE-2026-0001",
    "REF-S-2",
  ),
  open(
    "tx-bau",
    "Huber Bau KG",
    "826.30",
    monthDay(-2, 20),
    "Sammelzahlung",
    "REF-S-3",
  ),
];

async function mockApis(page: Page, summaryStatus = 200) {
  await page.addInitScript(() => {
    window.localStorage.setItem("e2e-bank-reconciliation-enabled", "true");
  });
  await mockFilterableBankList(page, ROWS, { summaryStatus });
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  // Let the button colour transitions finish so the screenshot shows the settled state.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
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
    const problems = watchBankErrors(page);
    await mockApis(page);
    await test.step("searching 'huber' and '250' finds Johanna Huber, the search survives a reload", async () => {
      await page.goto("/finance/bank-reconciliation");

      await expect(page.getByText("Noch kein Auszug hochgeladen.")).toHaveCount(
        0,
      );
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
      await expect(page.getByTestId("bank-open-summary")).toHaveText(
        /Offen: 1 Umsatz ·\s*\D*250,00/,
      );
      await attach(page, testInfo, "bank-search-amount-250-de");

      await page.reload();
      await expect(search(page)).toHaveValue("250");
      await expect(row(page, "Johanna Huber")).toBeVisible();
      await expect(row(page, "Muster GmbH")).toHaveCount(0);
      await attach(page, testInfo, "bank-search-reload-keeps-search-de");
      expect(problems).toEqual([]);
    });

    await test.step("filters and summary fit a 375px viewport with 44px targets", async () => {
      await page.setViewportSize({ width: 375, height: 800 });
      await page.goto("/finance/bank-reconciliation?q=huber");
      await expect(row(page, "Johanna Huber")).toBeVisible();
      await page.getByRole("button", { name: "Filter", exact: true }).click();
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

  test("quick period sets from/to in the URL and clearing resets everything", async ({
    page,
  }, testInfo) => {
    const problems = watchBankErrors(page);
    await mockApis(page);
    await page.goto("/finance/bank-reconciliation");

    await page.getByRole("button", { name: "Vormonat" }).click();
    await expect(page).toHaveURL(/from=\d{4}-\d{2}-01/);
    await expect(page).toHaveURL(/to=\d{4}-\d{2}-\d{2}/);
    await expect(
      page.getByRole("button", { name: "Vormonat" }),
    ).toHaveAttribute("aria-pressed", "true");
    // Only the two previous-month rows remain; the older row, the count and the sum follow the range.
    await expect(row(page, "Johanna Huber")).toBeVisible();
    await expect(row(page, "Muster GmbH")).toBeVisible();
    await expect(row(page, "Huber Bau KG")).toHaveCount(0);
    await expect(page.getByTestId("bank-open-summary")).toHaveText(
      /Offen: 2 Umsätze ·\s*\D*1\.500,50/,
    );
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
    const problems = watchBankErrors(
      page,
      (url, status) => status === 500 && url.includes("/transactions/summary"),
    );
    await mockApis(page, 500);
    await page.goto("/finance/bank-reconciliation");
    await expect(row(page, "Johanna Huber")).toBeVisible();
    await expect(page.getByTestId("bank-open-summary")).toHaveCount(0);
    await attach(page, testInfo, "bank-summary-error-list-usable-de");
    expect(problems).toEqual([]);
  });
});
