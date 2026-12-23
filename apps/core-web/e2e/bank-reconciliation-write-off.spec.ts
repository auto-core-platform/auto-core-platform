import { expect, test, type Page, type TestInfo } from "@playwright/test";
import deFinance from "../../../locales/de/finance.json" with { type: "json" };
import enFinance from "../../../locales/en/finance.json" with { type: "json" };
import { UI_LANGUAGE_STORAGE_KEY } from "../src/lib/i18n/constants";
import { AutoCorePage } from "./pom/AutoCorePage";
import { createMockFinanceSettings } from "./utils/mock-factories";

/** AUT-2915: a customer deducts 2 % cash discount; the 51,30 rest is written off with the confirmation. */
const TX_ID = "tx-write-off-1";

const tx = {
  id: TX_ID,
  legal_entity_id: "le-1",
  import_id: "imp-1",
  receiving_iban: "AT611904300234573201",
  booking_date: "2026-11-10",
  value_date: "2026-11-10",
  amount: "2513.82",
  currency: "EUR",
  is_credit: true,
  non_eur: false,
  remitter_name: "Max Mustermann",
  remitter_iban_last4: "4321",
  reference_text: "RE-2026-0020 abzgl. 2% Skonto",
  bank_ref: "REF-SKONTO-1",
  createdAt: "2026-11-10T10:00:00.000Z",
  status: "UNMATCHED",
  version: 1,
  allocated_amount: "0.00",
  unallocated_amount: "2513.82",
  latest_allocation_amount: null,
  latest_allocation_invoice_number: null,
  allocations: [],
};

const suggestion = {
  invoiceId: "inv-20",
  invoiceNumber: "RE-2026-0020",
  outstandingAmount: "2565.12",
  suggestedAmount: "2513.82",
  remainingInvoiceAmount: "51.30",
  unallocatedTransferAmount: "0.00",
  writeOffLimits: { smallAmount: "5.00", skontoAmount: "76.95" },
  score: 90,
  reasons: [{ code: "INVOICE_NO_IN_REFERENCE", value: "RE-2026-0020" }],
};

const json = (body: unknown, status = 200) => ({
  status,
  contentType: "application/json",
  body: JSON.stringify(body),
});

async function mockApis(
  page: Page,
  options: { rest?: string; confirmStatus?: number } = {},
) {
  const bodies: unknown[] = [];
  let confirmed = false;
  await page.addInitScript(() => {
    window.localStorage.setItem("e2e-bank-reconciliation-enabled", "true");
  });
  const route = (path: string, body: () => unknown) =>
    page.route(AutoCorePage.apiRouteMatcher(path), (r) =>
      r.fulfill(json(body())),
    );
  await route("/api/bank-reconciliation/transactions/summary", () => ({
    unmatchedCount: confirmed ? 0 : 1,
    unmatchedOpenAmount: confirmed ? "0.00" : "2513.82",
    matchedCount: confirmed ? 1 : 0,
    ignoredCount: 0,
  }));
  await route("/api/bank-reconciliation/imports/accounts", () => ({
    data: [],
  }));
  await route("/api/bank-reconciliation/transactions", () => ({
    data: confirmed ? [] : [tx],
    meta: { nextCursor: null, hasNextPage: false },
  }));
  await route(
    `/api/bank-reconciliation/transactions/${TX_ID}/suggestions`,
    () => ({
      data: confirmed
        ? []
        : [
            {
              ...suggestion,
              remainingInvoiceAmount: options.rest ?? "51.30",
            },
          ],
    }),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(
      `/api/bank-reconciliation/transactions/${TX_ID}/confirm`,
    ),
    async (r) => {
      bodies.push(r.request().postDataJSON());
      if (options.confirmStatus) {
        await r.fulfill(
          json(
            { code: "BANK_WRITE_OFF_LIMIT_EXCEEDED", message: "limit" },
            options.confirmStatus,
          ),
        );
        return;
      }
      confirmed = true;
      await r.fulfill(
        json({
          id: TX_ID,
          status: "MATCHED",
          version: 2,
          unallocatedAmount: "0.00",
          allocations: [
            { id: "pay-20", invoiceId: "inv-20", amount: "2513.82" },
          ],
        }),
      );
    },
  );
  return bodies;
}

function watchErrors(page: Page) {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  page.on("console", (msg) => {
    if (
      msg.type() === "error" &&
      !msg.text().startsWith("Failed to load resource")
    ) {
      problems.push(`console: ${msg.text()}`);
    }
  });
  page.on("response", (res) => {
    if (
      res.url().includes("/api/bank-reconciliation") &&
      res.status() >= 400
    ) {
      problems.push(`${res.status()}: ${res.url()}`);
    }
  });
  return problems;
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });
}

const copy = deFinance.bankReconciliation;
const choice = (page: Page) => page.getByTestId("bank-write-off");
const confirmButton = (page: Page, name = copy.actions.confirm) =>
  page.getByRole("button", { name });

test.describe("Bank reconciliation write-off (AUT-2915)", () => {
  test("keeps the rest open by default and writes nothing off", async ({
    page,
  }, testInfo) => {
    const problems = watchErrors(page);
    const bodies = await mockApis(page);
    await page.goto("/finance/bank-reconciliation");

    await expect(choice(page)).toContainText("RE-2026-0020");
    await expect(choice(page)).toContainText(/51,30/);
    await expect(
      choice(page).getByRole("radio", { name: copy.writeOff.keepOpen }),
    ).toBeChecked();
    await expect(
      choice(page).getByRole("radio", { name: copy.writeOff.skonto }),
    ).toBeVisible();
    // 51,30 is above the 5,00 small-amount limit.
    await expect(
      choice(page).getByRole("radio", { name: copy.writeOff.smallAmount }),
    ).toHaveCount(0);
    await attach(page, testInfo, "bank-write-off-default-open-de-1280");

    await confirmButton(page).click();
    await expect(page.getByText(copy.emptyTitle)).toBeVisible();
    expect(bodies).toEqual([
      { expectedVersion: 1, invoiceId: "inv-20", source: "MANUAL" },
    ]);
    expect(problems).toEqual([]);
  });

  test("writes the rest off as cash discount in the same step, also on a phone", async ({
    page,
  }, testInfo) => {
    const problems = watchErrors(page);
    const bodies = await mockApis(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/finance/bank-reconciliation");
    await page.getByRole("option", { name: /Max Mustermann/i }).click();

    const skonto = choice(page).getByText(copy.writeOff.skonto);
    await skonto.click();
    await expect(
      choice(page).getByRole("radio", { name: copy.writeOff.skonto }),
    ).toBeChecked();
    const label = choice(page).locator("label", {
      hasText: copy.writeOff.skonto,
    });
    await expect
      .poll(async () => Math.round((await label.boundingBox())?.height ?? 0))
      .toBeGreaterThanOrEqual(44);
    await choice(page).scrollIntoViewIfNeeded();
    await testInfo.attach("bank-write-off-skonto-chosen-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });

    await confirmButton(page).click();
    await expect(page.getByText(copy.emptyTitle)).toBeVisible();
    expect(bodies).toEqual([
      {
        expectedVersion: 1,
        invoiceId: "inv-20",
        writeOff: "SKONTO",
        source: "MANUAL",
      },
    ]);
    expect(problems).toEqual([]);
  });

  test("offers no write-off for a rest above the limits", async ({
    page,
  }, testInfo) => {
    await mockApis(page, { rest: "200.00" });
    await page.goto("/finance/bank-reconciliation");
    await expect(page.locator('[data-suggestion-index="0"]')).toContainText(
      /200,00/,
    );
    await expect(choice(page)).toHaveCount(0);
    await attach(page, testInfo, "bank-write-off-above-limit-de-1280");
  });

  test("shows the refusal and keeps the transfer open", async ({
    page,
  }, testInfo) => {
    await mockApis(page, { confirmStatus: 409 });
    await page.goto("/finance/bank-reconciliation");
    await choice(page).getByText(copy.writeOff.skonto).click();
    await confirmButton(page).click();
    await expect(
      page.getByText(/Rest liegt über der Ausbuchungsgrenze/),
    ).toBeVisible();
    await expect(
      page.getByRole("option", { name: /Max Mustermann/i }),
    ).toBeVisible();
    await attach(page, testInfo, "bank-write-off-refused-de-1280");
  });

  test("names the choices in English", async ({ page }, testInfo) => {
    await page.addInitScript(
      (key) => window.localStorage.setItem(key, "en"),
      UI_LANGUAGE_STORAGE_KEY,
    );
    await mockApis(page);
    await page.goto("/finance/bank-reconciliation");
    const english = enFinance.bankReconciliation.writeOff;
    await expect(
      choice(page).getByRole("radio", { name: english.keepOpen }),
    ).toBeChecked();
    await expect(
      choice(page).getByRole("radio", { name: english.skonto }),
    ).toBeVisible();
    await attach(page, testInfo, "bank-write-off-choice-en-1280");
  });
});

test.describe("Write-off limits in the finance settings (AUT-2915)", () => {
  test("shows the defaults and saves a new limit", async ({
    page,
  }, testInfo) => {
    const saved: unknown[] = [];
    for (const path of [
      "/api/me/sites",
      "/api/saved-views",
      "/api/finance/revenue-groups",
    ]) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (r) =>
        r.fulfill(json([])),
      );
    }
    await page.route(
      AutoCorePage.apiRouteMatcher("/api/finance/settings"),
      (r) => {
        if (r.request().method() === "PATCH") {
          saved.push(r.request().postDataJSON());
        }
        return r.fulfill(
          json(
            createMockFinanceSettings({
              write_off_small_amount_limit: "5",
              write_off_skonto_percent_limit: "3",
            }),
          ),
        );
      },
    );
    await page.goto("/settings/finance");
    const card = page.getByTestId("write-off-limit-settings");
    const small = card.getByRole("combobox", { name: "Kleinbetrag bis" });
    await expect(small).toContainText(/5,00/);
    await expect(
      card.getByRole("combobox", { name: "Skonto bis (vom Brutto)" }),
    ).toContainText("3 %");
    await card.scrollIntoViewIfNeeded();
    await testInfo.attach("finance-settings-write-off-limits-de-1280", {
      body: await card.screenshot(),
      contentType: "image/png",
    });
    await small.click();
    await page.getByRole("option", { name: /10,00/ }).click();
    await expect.poll(() => saved).toEqual([
      { write_off_small_amount_limit: 10 },
    ]);
  });
});
