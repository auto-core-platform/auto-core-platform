import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import { trackErrors } from "./utils/track-errors";
import { ensureDefaultScopeContextHandshake } from "./utils/scope-context-handshake";
import { expectNoPageScroll } from "./utils/phone-layout";

/** AUT-2503: change history shows translated field names for workshop orders and hides pdf_* columns. */
const ORDER_ID = "af23ae35-acae-4fa3-ae1c-2114503d25ec";
const json = (body: unknown) => ({
  status: 200,
  contentType: "application/json",
  body: JSON.stringify(body),
});

const rows = [
  {
    id: "w1",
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
    entityType: "WorkshopOrder",
    entityId: ORDER_ID,
    entityLabel: "WO-2026-0071",
    entityDeleted: false,
    redactedFields: [],
    occurredAt: "2026-11-20T12:00:00.000Z",
    changedFields: [
      "mechanic_id",
      "staging_location_id",
      "pdf_generated_at",
      "pdf_render_input",
      "pdf_storage_bucket",
    ],
  },
];
rows.push({
  ...rows[0],
  id: "w3",
  entityLabel: "WO-2026-0073",
  changedFields: ["pdf_generated_at", "pdf_render_input", "pdf_storage_bucket"],
});
rows.push({
  ...rows[0],
  id: "w2",
  entityLabel: "WO-2026-0072",
  changedFields: ["brand_new_column"],
});

async function installApi(page: Page, language: "de" | "en") {
  await page.addInitScript(
    (lng) => window.localStorage.setItem("acp:ui-language", lng),
    language,
  );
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
        data: ["WorkshopOrder"],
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

const EXPECTED = {
  de: ["Mechaniker", "Bereitstellungsplatz"],
  en: ["Mechanic", "Staging location"],
} as const;

async function openRow(page: Page, width: number, label: string) {
  if (width >= 768) {
    await page
      .getByRole("row")
      .filter({ hasText: label })
      .locator("button:has(svg.lucide-eye)")
      .click();
  } else {
    await page
      .getByRole("button", { name: new RegExp(`^${label}`) })
      .first()
      .click();
  }
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  return dialog;
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await expectNoPageScroll(page);
  await testInfo.attach(name, {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });
}

for (const language of ["de", "en"] as const) {
  for (const width of [375, 1280] as const) {
    test.describe(`Workshop order change history ${language} at ${width}px (AUT-2503)`, () => {
      test.use({ viewport: { width, height: 900 } });

      test("WHEN the mechanic changes THEN translated names show", async ({
        page,
      }, testInfo) => {
        const errors = trackErrors(page);
        await installApi(page, language);
        await page.goto("/settings/audit-logs");
        await expect(page.getByTestId("audit-entity-cell")).toHaveCount(3);
        const scope = await openRow(page, width, "WO-2026-0071");
        for (const label of EXPECTED[language]) {
          await expect(
            scope.getByText(label, { exact: true }).first(),
          ).toBeVisible();
        }
        await shot(
          page,
          testInfo,
          `workshop-order-history-fields-${language}-${width}`,
        );
        expect(errors).toEqual([]);
      });

      test("WHEN a PDF is generated THEN no pdf_* or snake_case name shows", async ({
        page,
      }, testInfo) => {
        await installApi(page, language);
        await page.goto("/settings/audit-logs");
        await expect(page.getByTestId("audit-entity-cell")).toHaveCount(3);
        const scope = await openRow(page, width, "WO-2026-0071");
        await expect(
          scope.getByText(EXPECTED[language][0]).first(),
        ).toBeVisible();
        await scope
          .locator("details")
          .evaluateAll((all) => all.forEach((d) => d.setAttribute("open", "")));
        const text =
          ((await scope.textContent()) ?? "") +
          (await page.locator("main").textContent());
        expect(text).not.toMatch(/pdf|storage_bucket|render input/i);
        expect(text).not.toMatch(/\b[a-z]+_[a-z_]+\b/);
        await shot(
          page,
          testInfo,
          `workshop-order-history-no-pdf-${language}-${width}`,
        );
      });

      test("WHEN an unknown field changes THEN a readable fallback shows", async ({
        page,
      }, testInfo) => {
        await installApi(page, language);
        await page.goto("/settings/audit-logs");
        await expect(page.getByTestId("audit-entity-cell")).toHaveCount(3);
        const scope = await openRow(page, width, "WO-2026-0072");
        await expect(scope.getByText("Brand new column").first()).toBeVisible();
        expect((await scope.innerText()).includes("brand_new_column")).toBe(
          false,
        );
        await shot(
          page,
          testInfo,
          `workshop-order-history-fallback-${language}-${width}`,
        );
      });
    });
  }
}
