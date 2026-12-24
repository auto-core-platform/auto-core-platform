import { expect, test, type Page } from "@playwright/test";
import deFinance from "../../../locales/de/finance.json" with { type: "json" };
import { AutoCorePage } from "./pom/AutoCorePage";
import { mockBankTransactionSummary } from "./pom/bank-reconciliation-mocks";

const IBAN = "AT611904300234573201";

const lastImport = (id: string, from: string, to: string) => ({
  id,
  legal_entity_id: "le-1",
  receiving_iban: IBAN,
  file_name: `${id}.xml`,
  statement_id: id,
  uploaded_by: "Anna Buchhalterin",
  imported_count: 3,
  duplicate_count: 1,
  skipped_zero_count: id === "imp-2" ? 1 : 0,
  rejected_future_count: id === "imp-2" ? 1 : 0,
  skipped_pending_count: id === "imp-2" ? 1 : 0,
  warnings:
    id === "imp-2"
      ? [{ code: "future_date", entry: 4, bankRef: "REF-FUTURE", bookingDate: "2027-01-15" }]
      : [],
  total_entries: 4,
  booking_from: from,
  booking_to: to,
  createdAt: "2026-12-07T09:30:00.000Z",
});

// Only bank API failures, uncaught page errors and app console errors count: the UI smoke has no backend,
// so unmocked app-shell endpoints answer 502.
function watchErrors(page: Page) {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error" && !msg.text().startsWith("Failed to load resource")) {
      problems.push(`console: ${msg.text()}`);
    }
  });
  page.on("requestfailed", (req) => {
    if (req.url().includes("/api/bank-reconciliation")) problems.push(`failed: ${req.url()}`);
  });
  page.on("response", (res) => {
    if (res.url().includes("/api/bank-reconciliation") && res.status() >= 400) {
      problems.push(`${res.status()}: ${res.url()}`);
    }
  });
  return problems;
}

async function mockApis(page: Page, state: { uploaded: boolean; fail?: boolean }) {
  await page.addInitScript(() => {
    window.localStorage.setItem("e2e-bank-reconciliation-enabled", "true");
  });
  await mockBankTransactionSummary(page, 0);
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/bank-reconciliation/transactions"),
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: [], meta: { nextCursor: null, hasNextPage: false } }),
      }),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/bank-reconciliation/imports/accounts"),
    (route) => {
      if (state.fail) {
        return route.fulfill({ status: 500, contentType: "application/json", body: "{}" });
      }
      const data = state.uploaded
        ? [
            {
              legal_entity_id: "le-1",
              receiving_iban: IBAN,
              last_import: lastImport("imp-2", "2026-12-01", "2026-12-05"),
              booked_until: "2026-12-05",
              gaps: [{ from: "2026-11-05", to: "2026-11-30" }],
              balance_issues: [],
            },
          ]
        : [];
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data }),
      });
    },
  );
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/bank-reconciliation/imports"),
    (route) => {
      if (route.request().method() === "POST") {
        state.uploaded = true;
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ importId: "imp-2", importedCount: 3, duplicateCount: 1, deduplicated: false }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: [
            lastImport("imp-2", "2026-12-01", "2026-12-05"),
            lastImport("imp-1", "2026-11-02", "2026-11-04"),
          ],
          meta: { nextCursor: null, hasNextPage: false, limit: 20 },
        }),
      });
    },
  );
}

test.describe("Bank import history (AUT-1326)", () => {
  test("empty state, upload updates the header with gap warning, drawer lists imports", async ({
    page,
  }, testInfo) => {
    const state = { uploaded: false };
    const problems = watchErrors(page);
    await mockApis(page, state);
    await test.step("empty state, upload updates the header with gap warning, drawer lists imports", async () => {
      await page.goto("/finance/bank-reconciliation");
      await expect(page.getByText(deFinance.bankReconciliation.imports.empty)).toBeVisible();
      await testInfo.attach("bank-import-empty-de-1280", {
        body: await page.screenshot(),
        contentType: "image/png",
      });

      await page.getByLabel(deFinance.bankReconciliation.aria.uploadInput).setInputFiles({
        name: "auszug.xml",
        mimeType: "application/xml",
        buffer: Buffer.from("<Document/>"),
      });
      const row = page.getByTestId("bank-import-account");
      await expect(row).toContainText("AT61…3201");
      await expect(row).toContainText("05.12.2026");
      await expect(page.getByTestId("bank-import-gap")).toContainText("05.11.2026");
      await testInfo.attach("bank-import-header-gap-de-1280", {
        body: await page.screenshot(),
        contentType: "image/png",
      });

      await page
        .getByRole("button", { name: deFinance.bankReconciliation.imports.history })
        .click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByTestId("bank-import-history-item")).toHaveCount(2);
      await testInfo.attach("bank-import-history-drawer-de-1280", {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      await expect(dialog).toContainText("Übersprungen: 1 mit 0 €, 1 mit Zukunftsdatum");
      await expect(dialog).toContainText("1 Vormerkung nicht übernommen");
      await expect(dialog).toContainText("Eintrag 4 (REF-FUTURE): Datum 15.01.2027 liegt in der Zukunft");
      expect(problems).toEqual([]);
    });

    await test.step("375px: header and drawer are usable with 44px targets", async () => {
      // The upload in the step above left state.uploaded = true, as mockApis(page, { uploaded: true }) did.
      await page.setViewportSize({ width: 375, height: 812 });
      await page.reload();
      await page.getByTestId("bank-import-summary").click();
      const historyButton = page.getByRole("button", {
        name: deFinance.bankReconciliation.imports.history,
      });
      await expect(historyButton).toBeVisible();
      const box = await historyButton.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      await testInfo.attach("bank-import-header-de-375", {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      await historyButton.click();
      await expect(page.getByTestId("bank-import-history-item").first()).toBeVisible();
      await expect(page.getByRole("dialog")).toContainText("REF-FUTURE");
      await testInfo.attach("bank-import-history-drawer-de-375", {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });
  });

  test("load error shows retry", async ({ page }, testInfo) => {
    await mockApis(page, { uploaded: true, fail: true });
    await page.goto("/finance/bank-reconciliation");
    await expect(
      page.getByText(deFinance.bankReconciliation.imports.loadFailed),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: deFinance.bankReconciliation.imports.retry }),
    ).toBeVisible();
    await testInfo.attach("bank-import-error-de-1280", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });
});
