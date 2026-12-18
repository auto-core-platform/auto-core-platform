import { test, expect, type Page } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import {
  e2eCappedCountBody,
  e2eCursorPageBody,
} from "./utils/cursor-list-mock";
import { expectNoPageScroll } from "./utils/phone-layout";

/** AUT-1933: draft rows of the estimates list show the preview total and the creation date, and mark empty drafts. */
const json = (body: unknown) => ({
  status: 200,
  contentType: "application/json",
  body: JSON.stringify(body),
});
const draft = (n: number, overrides: Record<string, unknown> = {}) => ({
  version_id: `ver-${n}`,
  estimate_number: `KV-2026-000${n}`,
  version: 1,
  status: "DRAFT",
  order_id: `order-${n}`,
  order_number: `WO-2026-000${n}`,
  customer_id: "cust-1",
  customer_name: "Muster Karosserie GmbH",
  vehicle_plate: "W-123AB",
  created_at: "2026-09-30T08:00:00.000Z",
  sent_at: null,
  valid_until: null,
  decided_at: null,
  total_gross: null,
  current_total_gross: null,
  deviation_pct: null,
  deviates: false,
  draft_preview_total_gross: "247.32",
  draft_line_count: 3,
  customer_phone: null,
  phone_contact: "UNKNOWN",
  phone_consent_allowed: false,
  follow_up: null,
  ...overrides,
});
const withLines = draft(4);
const empty = draft(6, {
  draft_preview_total_gross: "0.00",
  draft_line_count: 0,
});

function collectErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console: ${message.text()}`);
  });
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("response", (response) => {
    if (response.status() >= 400)
      errors.push(`${response.status()} ${response.url()}`);
  });
  return errors;
}

async function mockDrafts(page: Page, rows: unknown[]) {
  await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) =>
    route.fulfill(json([])),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), (route) =>
    route.fulfill(json({ data: [] })),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/workshop/estimates/capped-count"),
    (route) => route.fulfill(json(e2eCappedCountBody(rows.length))),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/workshop/estimates"),
    (route) => route.fulfill(json(e2eCursorPageBody(rows, { limit: 50 }))),
  );
}

test.describe("Estimates list drafts (AUT-1933)", () => {
  for (const width of [1600, 375]) {
    test(`drafts show the preview total and empty drafts are marked at ${width}px`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const errors = collectErrors(page);
      await mockDrafts(page, [withLines, empty]);
      await new AutoCorePage(page, "").navigate(
        "/workshop/estimates?status=DRAFT",
      );

      const preview = page.getByTestId("estimate-draft-preview");
      await expect(preview).toHaveCount(1);
      await expect(preview).toContainText("247,32");
      await expect(preview).toContainText("Vorschau");
      await expect(page.getByTestId("estimate-draft-empty")).toHaveText(
        "Ohne Positionen",
      );
      if (width === 1600) {
        const created = page.getByTestId("estimate-draft-created").first();
        await expect(created).toContainText("30.09.2026");
        await created.scrollIntoViewIfNeeded();
        await expect(created).toBeInViewport();
        await testInfo.attach("estimate-list-drafts-created-de-1600", {
          body: await page.screenshot(),
          contentType: "image/png",
        });
        const empty = page.getByTestId("estimate-draft-empty");
        await preview.scrollIntoViewIfNeeded();
        await expect(preview).toBeInViewport();
        await expect(empty).toBeInViewport();
      } else {
        await expectNoPageScroll(page);
        await expect(preview).toBeInViewport();
      }
      expect(errors).toEqual([]);
      await testInfo.attach(`estimate-list-drafts-preview-de-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });
  }

  for (const width of [1280, 375]) {
    test(`drafts carry no follow-up stand, no "Nachfassen" and no do-not-call badge at ${width}px (AUT-2534)`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const errors = collectErrors(page);
      await mockDrafts(page, [withLines, empty]);
      await new AutoCorePage(page, "").navigate(
        "/workshop/estimates?status=DRAFT",
      );

      await expect(page.getByTestId("estimate-draft-preview")).toBeVisible();
      await expect(page.getByRole("button", { name: "Nachfassen" })).toHaveCount(0);
      // Rows only: at desktop width the column header itself is called "Nachfassen".
      const rows = page.locator('[data-table-row="true"]');
      await expect(rows).toHaveCount(2);
      await expect(rows.getByText("Nachfassen", { exact: true })).toHaveCount(0);
      await expect(rows.getByText("Offen", { exact: true })).toHaveCount(0);
      await expect(page.getByTestId("customer-no-call-badge")).toHaveCount(0);
      if (width < 768) await expectNoPageScroll(page);
      expect(errors).toEqual([]);
      await testInfo.attach(`estimate-list-drafts-no-follow-up-de-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });
  }
});
