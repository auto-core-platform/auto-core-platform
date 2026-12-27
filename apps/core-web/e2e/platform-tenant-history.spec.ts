import { test, expect, type Locator, type Page, type TestInfo } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import { ensureDefaultScopeContextHandshake } from "./utils/scope-context-handshake";
import { mockPlatformTenantHistory, type MockHistoryEntry } from "./utils/platform-tenant-history-mock";
import { mockOnboarding } from "./helpers/platform-onboarding";
import dePlatform from "../../../locales/de/platform.json" with { type: "json" };

/** AUT-1511: the platform history of a tenant shows who changed what and when; the list shows "Zuletzt geändert". */

const T = dePlatform.tenants;
const ACTOR = "betreiber@example.com";

type MockTenant = {
  id: string;
  name: string;
  slug: string;
  isActive: boolean;
  memberCount: number;
  hasOwner: boolean;
  onboarding: ReturnType<typeof mockOnboarding>;
  createdAt: string;
  updatedAt: string;
};

function newTenant(): MockTenant {
  return {
    id: "t1",
    name: "Default Workshop",
    slug: "default-workshop",
    isActive: true,
    memberCount: 5,
    hasOwner: true,
    onboarding: mockOnboarding(),
    createdAt: "2026-04-23T10:00:00.000Z",
    updatedAt: "2026-04-23T10:00:00.000Z",
  };
}

/** Console errors, page errors and failed or 4xx/5xx responses of the flow. */
function watchForErrors(page: Page, ignoreStatus?: number) {
  const problems: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && !(ignoreStatus && message.text().includes(String(ignoreStatus)))) {
      problems.push(`console: ${message.text()}`);
    }
  });
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  page.on("requestfailed", (request) => problems.push(`requestfailed: ${request.url()}`));
  page.on("response", (response) => {
    if (response.status() >= 400 && response.status() !== ignoreStatus) problems.push(`${response.status()}: ${response.url()}`);
  });
  return problems;
}

/** A PATCH changes the tenant and appends the history entry the server would write. */
async function mockPlatform(page: Page, tenant: MockTenant, history: MockHistoryEntry[], historyStatus?: number) {
  await ensureDefaultScopeContextHandshake(page);
  await page.addInitScript(() => window.localStorage.setItem("e2e-platform-role", "SUPER_ADMIN"));
  for (const path of ["/api/me/sites", "/api/saved-views"]) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: "[]" }),
    );
  }
  await mockPlatformTenantHistory(page, () => [...history].reverse(), { status: historyStatus });
  await page.route(/\/api\/platform\/tenants\/[^/?]+\/members$/, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: "[]" }),
  );
  await page.route(/\/api\/platform\/tenants\/[^/?]+$/, async (route) => {
    const body = route.request().postDataJSON() as { isActive?: boolean };
    const occurredAt = `2026-12-08T0${history.length + 1}:00:00.000Z`;
    history.push({
      id: `log-${history.length + 1}`,
      action: "UPDATE",
      actorUserId: "root",
      actorEmail: ACTOR,
      occurredAt,
      changes: [{ field: "isActive", before: JSON.stringify(tenant.isActive), after: JSON.stringify(body.isActive) }],
    });
    Object.assign(tenant, body, { updatedAt: occurredAt });
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(tenant) });
  });
  await page.route(AutoCorePage.apiRouteMatcher("/api/platform/tenants"), (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: [tenant], meta: { total: 1, page: 1, limit: 100, totalPages: 1 } }),
    }),
  );
}

async function openDetail(page: Page, name: string) {
  await page.goto("/platform/tenants");
  await page.locator('[data-table-row="true"]').filter({ hasText: name }).first().click();
  return page.getByRole("dialog", { name: T.editSheet.title });
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: "image/png" });
}

/** Captures the "Verlauf" section itself so the history content is the evidence, whatever the scroll position. */
async function shotHistory(section: Locator, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await section.screenshot(), contentType: "image/png" });
}

for (const viewport of [
  { label: "desktop", width: 1280, height: 800 },
  { label: "375", width: 375, height: 760 },
]) {
  test.describe(`Platform tenant history (${viewport.label})`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("deactivate and reactivate create two history entries with actor and change", async ({ page }, testInfo) => {
      const tenant = newTenant();
      const problems = watchForErrors(page);
      await mockPlatform(page, tenant, []);

      const sheet = await openDetail(page, tenant.name);
      const empty = sheet.getByTestId("platform-tenant-history-empty");
      await expect(empty).toHaveText(T.history.emptyState);
      await empty.scrollIntoViewIfNeeded();
      await expect(empty).toBeInViewport();
      await shotHistory(sheet.getByTestId("platform-tenant-history"), testInfo, `tenant-history-empty-de-${viewport.label}`);

      await sheet.getByRole("button", { name: T.deactivate.button }).click();
      const dialog = page.getByRole("dialog", { name: /deaktivieren\?/ });
      await dialog.getByRole("textbox").fill(tenant.name);
      await dialog.getByRole("button", { name: T.deactivate.confirm }).click();
      await expect(sheet.getByText(`${T.form.status}: ${T.form.statusInactive}`, { exact: true })).toBeVisible();

      await sheet.getByRole("button", { name: T.activate.button }).click();
      await page.getByRole("dialog", { name: /aktivieren\?/ }).getByRole("button", { name: T.activate.confirm }).click();
      await expect(sheet.getByText(`${T.form.status}: ${T.form.statusActive}`, { exact: true })).toBeVisible();

      const entries = sheet.getByTestId("platform-tenant-history-entry");
      await expect(entries).toHaveCount(2);
      await expect(entries.nth(0)).toContainText(ACTOR);
      await expect(entries.nth(0)).toContainText(`${T.history.fields.isActive}: ${T.form.statusInactive} → ${T.form.statusActive}`);
      await expect(entries.nth(1)).toContainText(`${T.history.fields.isActive}: ${T.form.statusActive} → ${T.form.statusInactive}`);
      // Toasts of the two status changes would cover the entries in the screenshot.
      await expect(page.locator("[data-sonner-toast]")).toHaveCount(0, { timeout: 15000 });
      await entries.last().scrollIntoViewIfNeeded();
      await expect(entries.first()).toBeInViewport();
      await expect(entries.nth(1)).toBeInViewport();
      await shotHistory(sheet.getByTestId("platform-tenant-history"), testInfo, `tenant-history-two-entries-de-${viewport.label}`);

      await page.keyboard.press("Escape");
      await expect(sheet).toBeHidden();
      await expect(page.locator('[data-table-row="true"]').filter({ hasText: tenant.name })).toContainText("08.12.2026");
      await shot(page, testInfo, `tenant-list-last-changed-de-${viewport.label}`);
      expect(problems).toEqual([]);
    });

    test("history load error shows a message instead of an empty state", async ({ page }, testInfo) => {
      const tenant = newTenant();
      const problems = watchForErrors(page, 500);
      await mockPlatform(page, tenant, [], 500);

      const sheet = await openDetail(page, tenant.name);
      const section = sheet.getByTestId("platform-tenant-history");
      await expect(section.getByTestId("platform-tenant-history-error")).toBeVisible();
      await expect(sheet.getByTestId("platform-tenant-history-empty")).toHaveCount(0);
      await section.getByTestId("platform-tenant-history-error").scrollIntoViewIfNeeded();
      await expect(section.getByTestId("platform-tenant-history-error")).toBeInViewport();
      await shotHistory(sheet.getByTestId("platform-tenant-history"), testInfo, `tenant-history-error-de-${viewport.label}`);
      expect(problems).toEqual([]);
    });
  });
}
