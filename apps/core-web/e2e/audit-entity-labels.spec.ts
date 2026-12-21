import { expect, test, type Page } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import { trackErrors } from "./utils/track-errors";
import { ensureDefaultScopeContextHandshake } from "./utils/scope-context-handshake";
import { expectNoPageScroll } from "./utils/phone-layout";

/** AUT-2656: the object column names task, line, labor entry and finance settings; never a raw UUID as main text. */
const TASK_ID = "46f9e196-f14a-4c1e-9b0d-1a2b3c4d5e6f";
const LINE_ID = "7a1c9d02-5b3e-4f10-8a6d-2b3c4d5e6f70";
const GONE_ID = "9c2d0e13-6c4f-4021-9b7e-3c4d5e6f7081";
const SETTINGS_ID = "b3e1f024-7d50-4132-8c8f-4d5e6f708192";
const json = (body: unknown) => ({
  status: 200,
  contentType: "application/json",
  body: JSON.stringify(body),
});

const entry = (overrides: Record<string, unknown>) => ({
  tenantId: "tenant-1",
  action: "UPDATE",
  actorUserId: "user-anna",
  actorName: "Anna Huber",
  actorRole: "ADMIN",
  actorType: "USER",
  requestId: "req-1",
  source: "API",
  ipAddress: null,
  userAgent: null,
  before: null,
  after: null,
  diff: null,
  changedFields: ["status"],
  redactedFields: [],
  entityDeleted: false,
  occurredAt: "2026-11-20T12:00:00.000Z",
  ...overrides,
});

const rows = [
  entry({
    id: "r1",
    entityType: "WorkshopTask",
    entityId: TASK_ID,
    entityLabel: "Bremsen prüfen · WO-2026-0101",
  }),
  entry({
    id: "r2",
    entityType: "WorkshopTaskLineItem",
    entityId: LINE_ID,
    entityLabel: null,
  }),
  entry({
    id: "r3",
    entityType: "WorkshopTaskLineItem",
    entityId: GONE_ID,
    entityLabel: null,
    entityDeleted: true,
  }),
  entry({
    id: "r4",
    entityType: "FinanceSettings",
    entityId: SETTINGS_ID,
    entityLabel: null,
    changedFields: [
      "pdf_archive_key",
      "pdf_render_input",
      "dunning_enabled",
      "lock_date",
      "next_invoice_number",
      "invoice_prefix",
    ],
  }),
];

async function installApi(page: Page) {
  await page.addInitScript(() =>
    window.localStorage.setItem("e2e-active-role", "ADMIN"),
  );
  await ensureDefaultScopeContextHandshake(page);
  await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), (route) =>
    route.fulfill(json([])),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/workshop/settings"),
    (route) =>
      route.fulfill(
        json({
          timezone: "Europe/Vienna",
          slotMinutes: 60,
          holidayCountryIso: "AT",
          holidaySubdivisionCode: null,
          openingHours: [],
        }),
      ),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) =>
    route.fulfill(json([])),
  );
  await page.route(/\/api\/audit-logs\/integrity$/, (route) =>
    route.fulfill(
      json({
        status: "OK",
        checkedEntries: 4,
        checkedAt: new Date().toISOString(),
        firstBrokenIndex: null,
        retentionYears: 7,
      }),
    ),
  );
  await page.route(/\/api\/audit-logs\/entity-types$/, (route) =>
    route.fulfill(
      json({
        data: ["FinanceSettings", "WorkshopTask", "WorkshopTaskLineItem"],
      }),
    ),
  );
  await page.route(/\/api\/audit-logs(\?.*)?$/, (route) =>
    route.fulfill(
      json({
        data: rows,
        meta: { total: rows.length, page: 1, limit: 20, totalPages: 1 },
      }),
    ),
  );
  await page.route(/\/api\/tenant-members(\?.*)?$/, (route) =>
    route.fulfill(
      json({
        data: [],
        meta: { total: 0, page: 1, limit: 100, totalPages: 1 },
      }),
    ),
  );
}

for (const width of [375, 1280] as const) {
  test.describe(`Audit object labels at ${width}px (AUT-2656)`, () => {
    test.use({ viewport: { width, height: 900 } });

    test("WHEN tasks, lines and settings are audited THEN no raw UUID is main text and field names are readable", async ({
      page,
    }, testInfo) => {
      const errors = trackErrors(page);
      await installApi(page);
      await page.goto("/settings/audit-logs");

      const cells = page.getByTestId("audit-entity-cell");
      await expect(
        cells.filter({ hasText: "Bremsen prüfen · WO-2026-0101" }),
      ).toHaveCount(1);
      await expect(
        cells.filter({ hasText: "Aufgabenposition (unbekannt)" }),
      ).toHaveCount(1);
      await expect(
        cells.filter({ hasText: "Aufgabenposition (gelöscht)" }),
      ).toHaveCount(1);
      await expect(
        cells.filter({ hasText: "Finanzeinstellungen" }),
      ).toHaveCount(1);
      // The UUID is never the bold main text of a cell.
      for (const id of [TASK_ID, LINE_ID, GONE_ID, SETTINGS_ID]) {
        await expect(
          page
            .locator(
              '[data-testid="audit-entity-cell"] a, [data-testid="audit-entity-cell"] > span:first-child',
            )
            .filter({ hasText: id }),
        ).toHaveCount(0);
      }
      await expectNoPageScroll(page);
      await testInfo.attach(`audit-entity-labels-object-labels-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
      expect(errors).toEqual([]);
    });

    test('WHEN a settings change has technical fields THEN no raw field name shows and the rest reads "+N weitere"', async ({
      page,
    }, testInfo) => {
      const errors = trackErrors(page);
      await installApi(page);
      await page.goto("/settings/audit-logs");

      // Wait for the loaded list first, so the negative checks below are not vacuous.
      await expect(page.getByTestId("audit-entity-cell")).toHaveCount(4);
      const rawName = /^[a-z]+(_[a-z0-9]+)+$/;
      if (width >= 768) {
        // Technical fields are hidden, the rest is labelled, the overflow reads "+N weitere".
        await expect(page.getByText("+1 weitere")).toBeVisible();
        await expect(page.getByText("Sperrdatum")).toBeVisible();
        const badges = await page
          .locator("td span:visible, td div:visible")
          .allTextContents();
        expect(badges.filter((text) => rawName.test(text.trim()))).toEqual([]);
      } else {
        // The phone layout is a card list: the fields show in the detail sheet.
        await page
          .getByRole("button", { name: /^Finanzeinstellungen/ })
          .first()
          .click();
        const sheet = page.getByRole("dialog");
        await expect(sheet.getByText("Sperrdatum")).toBeVisible();
        const texts = await sheet
          .locator("td:visible, span:visible")
          .allTextContents();
        expect(texts.filter((text) => rawName.test(text.trim()))).toEqual([]);
      }
      await expectNoPageScroll(page);
      await testInfo.attach(`audit-entity-labels-field-names-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
      expect(errors).toEqual([]);
    });
  });
}
