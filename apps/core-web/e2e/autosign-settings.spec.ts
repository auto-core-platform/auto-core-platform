import { test, expect, type Locator, type Page, type TestInfo } from "@playwright/test";
import { DE_SETTINGS } from "./helpers/de-settings";
import { mockSettingsBootstrap } from "./helpers/settings-bootstrap";
import { AutoCorePage } from "./pom/AutoCorePage";
import { trackErrors } from "./utils/track-errors";

/**
 * AUT-2729: Settings → autosign. Admins set up one connection per legal entity, test it (tablets with an active
 * marker), confirm the AVV and enable it. The key is write-only: no list, screen or request echoes it. The 403 for
 * SALES/TECH, tenant isolation and the SSRF rejection are asserted in the API e2e spec (autosign-connections.e2e-spec.ts).
 */

const S = DE_SETTINGS.autosign;
const ENTITY_ID = "11111111-1111-4111-8111-111111111111";
const SITE_ID = "22222222-2222-4222-8222-222222222222";
const API_KEY = "sk-live-never-shown-123";
const VIEWPORTS = [
  { name: "1280", width: 1280, height: 900 },
  { name: "375", width: 375, height: 812 },
] as const;
const ROUTE = /\/api\/settings\/integrations\/autosign\/connections(\/.*)?(\?.*)?$/;

type MockConnection = Record<string, unknown> & { id: string };

const seeded: MockConnection = {
  id: "33333333-3333-4333-8333-333333333333",
  legalEntityId: ENTITY_ID,
  legalEntityName: "Autohaus Nord GmbH",
  siteIds: [],
  baseUrl: "https://sign.autohaus-nord.example",
  apiUserId: "acp",
  apiKeyStored: true,
  apiKeyChangedAt: "2026-12-18T09:00:00.000Z",
  enabled: false,
  enabledKinds: ["WORKSHOP_ESTIMATE"],
  defaultClientIdBySite: {},
  initiatorName: null,
  initiatorAddress: null,
  avvConfirmedAt: null,
  avvConfirmedByEmail: null,
  lastSyncAt: null,
  lastSyncOutcome: null,
  pausedAt: null,
  pausedReason: null,
  retiredAt: null,
  createdAt: "2026-12-18T08:00:00.000Z",
};

const failedRequest = {
  id: "66666666-6666-4666-8666-666666666661",
  kind: "WORKSHOP_ESTIMATE",
  channel: "TABLET",
  siteId: SITE_ID,
  createdAt: "2026-12-18T08:30:00.000Z",
  failedAt: "2026-12-18T09:00:00.000Z",
  errorType: "PROVIDER_REJECTED",
  errorCode: "1004",
  attempts: 1,
};

const tablets = [
  { id: "44444444-4444-4444-8444-444444444441", name: "Tablet Annahme 1", active: true, type: "CLIENT" },
  { id: "44444444-4444-4444-8444-444444444442", name: "Tablet Lager", active: false, type: "CLIENT" },
];

const json = (route: Parameters<Parameters<Page["route"]>[1]>[0], status: number, body: unknown) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

/** Stateful fake of the autosign settings API. Responses never carry a key. */
async function mockAutosign(page: Page, initial: MockConnection[], opts: { testStatus?: string; rejectUrl?: boolean; failed?: (typeof failedRequest)[] } = {}) {
  const connections = structuredClone(initial);
  const failed = structuredClone(opts.failed ?? []);
  const retries: { path: string; idempotencyKey: string | undefined }[] = [];
  const sent: string[] = [];
  await page.route(AutoCorePage.apiRouteMatcher("/api/legal-entities"), (route) =>
    json(route, 200, [{ id: ENTITY_ID, tenant_id: "t1", name: "Autohaus Nord GmbH", country_iso: "AT", is_active: true }]),
  );
  await page.route(/\/api\/sites(\?.*)?$/, (route) => json(route, 200, [{ id: SITE_ID, tenant_id: "t1", legal_entity_id: ENTITY_ID, code: "N1", name: "Hauptstandort", is_active: true }]));
  await page.route(ROUTE, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/settings/integrations/autosign/connections", "");
    const method = request.method();
    if (request.postData()) sent.push(request.postData() ?? "");
    if (method === "GET" && path === "") return json(route, 200, { data: connections });
    if (method === "POST" && path === "") {
      const body = request.postDataJSON() as { baseUrl: string; apiUserId: string; legalEntityId: string };
      if (opts.rejectUrl || !body.baseUrl.startsWith("https://")) {
        return json(route, 400, { statusCode: 400, code: "AUTOSIGN_BASE_URL_NOT_ALLOWED", field: "baseUrl", message: "The base URL must be a public HTTPS address." });
      }
      const created = { ...seeded, id: "55555555-5555-4555-8555-555555555555", baseUrl: body.baseUrl, apiUserId: body.apiUserId };
      connections.unshift(created);
      return json(route, 201, created);
    }
    const target = connections.find((item) => path.startsWith(`/${item.id}`));
    if (method === "POST" && target && path.endsWith("/test")) {
      const status = opts.testStatus ?? "CONNECTED";
      if (status === "CONNECTED") Object.assign(target, { pausedAt: null, pausedReason: null });
      return json(route, 200, { status, checkedAt: "2026-12-18T10:00:00.000Z", clients: status === "CONNECTED" ? tablets : [] });
    }
    if (method === "GET" && target && path.endsWith("/clients")) return json(route, 200, { data: tablets });
    if (method === "GET" && target && path.endsWith("/failed-requests")) return json(route, 200, { data: failed });
    if (method === "POST" && target && path.endsWith("/retry")) {
      const requestId = path.split("/").at(-2);
      retries.push({ path, idempotencyKey: request.headers()["idempotency-key"] });
      const index = failed.findIndex((item) => item.id === requestId);
      if (index >= 0) failed.splice(index, 1);
      return json(route, 200, { id: "77777777-7777-4777-8777-777777777771", replacesId: requestId, status: "PREPARING" });
    }
    if (method === "PATCH" && target) {
      const body = request.postDataJSON() as Record<string, unknown>;
      if (body.confirmAvv) Object.assign(target, { avvConfirmedAt: "2026-12-18T10:30:00.000Z", avvConfirmedByEmail: "admin@example.com" });
      if (typeof body.enabled === "boolean") Object.assign(target, { enabled: body.enabled });
      if (body.apiKey) Object.assign(target, { apiKeyChangedAt: "2026-12-18T11:00:00.000Z" });
      if (body.retire) Object.assign(target, { enabled: false, retiredAt: "2026-12-18T11:30:00.000Z" });
      return json(route, 200, target);
    }
    return json(route, 404, { message: "not mocked" });
  });
  return { sent, retries };
}

async function openAutosign(page: Page) {
  await page.route(/\/api\/settings\/privacy-declaration-templates(\?.*)?$/, (route) => json(route, 200, { data: [] }));
  await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) => json(route, 200, []));
  await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), (route) => json(route, 200, []));
  await mockSettingsBootstrap(page);
  await new AutoCorePage(page, DE_SETTINGS.page.title).navigate("/settings/autosign");
  await expect(page.getByRole("heading", { level: 1, name: DE_SETTINGS.tabs.autosign, exact: true })).toBeVisible();
}

/** Centers the THEN evidence in the viewport (the phone layout puts it below the fold), then attaches the screenshot. */
async function attachShot(page: Page, testInfo: TestInfo, name: string, evidence?: Locator) {
  await evidence?.evaluate((node) => node.scrollIntoView({ block: "center" }));
  await testInfo.attach(name, { body: await page.screenshot(), contentType: "image/png" });
}

const overflows = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);

for (const viewport of VIEWPORTS) {
  test.describe(`AUT-2729: autosign settings at ${viewport.width}px`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("WHEN an admin tests the connection THEN it shows Verbunden and the tablets with the active marker", async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await mockAutosign(page, [seeded]);
      await openAutosign(page);

      await page.getByRole("button", { name: S.actions.test }).click();
      const result = page.getByTestId("autosign-test-result");
      await expect(result.getByText(S.test.connected)).toBeVisible();
      await expect(result.getByRole("listitem").nth(0)).toContainText(`Tablet Annahme 1${S.test.active}`);
      await expect(result.getByRole("listitem").nth(1)).toContainText(`Tablet Lager${S.test.inactive}`);
      await expect(page.locator("body")).not.toContainText(API_KEY);
      if (viewport.width < 768) expect(await overflows(page)).toBe(false);
      await attachShot(page, testInfo, `autosign-test-connected-tablets-de-${viewport.name}`, result);
      expect(errors).toEqual([]);
    });

    test("WHEN the credentials are wrong THEN the page says so", async ({ page }, testInfo) => {
      await mockAutosign(page, [seeded], { testStatus: "CREDENTIALS_INVALID" });
      await openAutosign(page);
      await page.getByRole("button", { name: S.actions.test }).click();
      await expect(page.getByTestId("autosign-test-result").getByText(S.test.credentialsInvalid)).toBeVisible();
      await attachShot(page, testInfo, `autosign-test-credentials-invalid-de-${viewport.name}`, page.getByTestId("autosign-test-result"));
    });

    test("WHEN the AVV is not confirmed THEN Aktivieren is disabled with the reason, and works after the confirmation", async ({ page }, testInfo) => {
      await mockAutosign(page, [seeded]);
      await openAutosign(page);

      const enable = page.getByRole("button", { name: S.actions.enable, exact: true });
      await expect(enable).toBeDisabled();
      await expect(page.getByTestId("disabled-reason")).toHaveText(S.disabled.avv);
      await expect(enable).toHaveAttribute("aria-describedby", /autosign-enable-reason-/);
      await attachShot(page, testInfo, `autosign-enable-disabled-avv-reason-de-${viewport.name}`, page.getByTestId("disabled-reason"));

      await page.getByRole("button", { name: S.actions.confirmAvv }).click();
      await page.getByRole("alertdialog", { name: S.avvDialog.title }).getByRole("button", { name: S.avvDialog.confirm }).click();
      await expect(page.getByText(/AVV bestätigt am/)).toBeVisible();
      await expect(enable).toBeEnabled();
      await expect(page.getByTestId("disabled-reason")).toHaveCount(0);
      await enable.click();
      await expect(page.getByText(S.status.enabled, { exact: true })).toBeVisible();
      await attachShot(page, testInfo, `autosign-enabled-after-avv-de-${viewport.name}`, page.getByText(S.status.enabled, { exact: true }));
    });

    test("WHEN a plain-HTTP address is entered THEN the base URL field shows the rejection and the key never appears", async ({ page }, testInfo) => {
      const { sent } = await mockAutosign(page, []);
      await openAutosign(page);
      await expect(page.getByText(S.emptyState)).toBeVisible();

      await page.getByRole("button", { name: S.actions.create, exact: true }).click();
      const dialog = page.getByRole("dialog", { name: S.createDialog.title });
      await expect(dialog.getByRole("button", { name: S.createDialog.submit })).toBeDisabled();
      await expect(dialog.getByTestId("disabled-reason")).toHaveText(S.disabled.create.entity);
      await dialog.getByRole("combobox", { name: S.fields.legalEntity }).click();
      await page.getByRole("option", { name: "Autohaus Nord GmbH" }).click();
      await expect(dialog.getByTestId("disabled-reason")).toHaveText(S.disabled.create.baseUrl);
      await dialog.getByLabel(S.fields.baseUrl).fill("http://sign.autohaus-nord.example");
      await dialog.getByLabel(S.fields.apiUser).fill("acp");
      await dialog.getByLabel(S.fields.apiKey).fill(API_KEY);
      await dialog.getByRole("button", { name: S.createDialog.submit }).click();
      await expect(dialog.getByTestId("field-error")).toHaveText(S.createDialog.baseUrlRejected);
      await expect(dialog.getByLabel(S.fields.baseUrl)).toHaveAttribute("aria-invalid", "true");
      await testInfo.attach(`autosign-create-http-rejected-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });

      await dialog.getByLabel(S.fields.baseUrl).fill("https://sign.autohaus-nord.example");
      await dialog.getByRole("button", { name: S.createDialog.submit }).click();
      await expect(dialog).toBeHidden();
      await expect(page.getByRole("region", { name: "Autohaus Nord GmbH" })).toBeVisible();
      await expect(page.locator("body")).not.toContainText(API_KEY);
      expect(sent.some((body) => body.includes(API_KEY))).toBe(true);
      await testInfo.attach(`autosign-created-key-hidden-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
    });

    test("WHEN a request failed THEN the list names kind, channel and reason", async ({ page }, testInfo) => {
      await mockAutosign(page, [seeded], { failed: [failedRequest] });
      await openAutosign(page);
      const list = page.getByTestId("autosign-failed-requests");
      await expect(list.getByRole("heading", { name: S.failed.heading })).toBeVisible();
      const row = list.getByTestId("autosign-failed-row");
      await expect(row).toContainText(S.failed.kind.WORKSHOP_ESTIMATE);
      await expect(row).toContainText(S.failed.channel.TABLET);
      await expect(row).toContainText(S.failed.reason.PROVIDER_REJECTED);
      await expect(row).toContainText("1004");
      await expect(row.getByRole("button", { name: S.failed.retry })).toBeVisible();
      if (viewport.width < 768) expect(await overflows(page)).toBe(false);
      await attachShot(page, testInfo, `autosign-failed-list-de-${viewport.name}`, list);
    });

    test("WHEN an ADMIN clicks Erneut versuchen THEN a new request is created and the failed one leaves the list", async ({ page }, testInfo) => {
      const { retries } = await mockAutosign(page, [seeded], { failed: [failedRequest] });
      await openAutosign(page);
      await page.getByTestId("autosign-failed-row").getByRole("button", { name: S.failed.retry }).click();
      await expect(page.getByText(S.toast.retried)).toBeVisible();
      await expect(page.getByTestId("autosign-failed-row")).toHaveCount(0);
      await expect(page.getByTestId("autosign-failed-requests").getByText(S.failed.empty)).toBeVisible();
      expect(retries).toHaveLength(1);
      expect(retries[0].path).toBe(`/${seeded.id}/failed-requests/${failedRequest.id}/retry`);
      expect(retries[0].idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
      await attachShot(page, testInfo, `autosign-failed-retried-de-${viewport.name}`, page.getByTestId("autosign-failed-requests"));
    });

    test("WHEN nothing failed THEN the list says so", async ({ page }, testInfo) => {
      await mockAutosign(page, [seeded]);
      await openAutosign(page);
      await expect(page.getByTestId("autosign-failed-requests").getByText(S.failed.empty)).toBeVisible();
      await attachShot(page, testInfo, `autosign-failed-empty-de-${viewport.name}`, page.getByTestId("autosign-failed-requests"));
    });

    test("WHEN the connection is paused THEN the card says so, and a good test resumes it", async ({ page }, testInfo) => {
      await mockAutosign(page, [{ ...seeded, pausedAt: "2026-12-18T09:00:00.000Z", pausedReason: "UNAUTHORIZED" }]);
      await openAutosign(page);
      const notice = page.getByTestId("autosign-paused");
      await expect(notice).toContainText(S.paused.title);
      await expect(notice).toContainText(S.paused.reason.UNAUTHORIZED);
      await expect(notice).toContainText(S.paused.auto);
      await attachShot(page, testInfo, `autosign-paused-de-${viewport.name}`, notice);

      await page.getByRole("button", { name: S.actions.test }).click();
      await expect(page.getByTestId("autosign-test-result").getByText(S.test.connected)).toBeVisible();
      await expect(notice).toHaveCount(0);
      await attachShot(page, testInfo, `autosign-resumed-after-test-de-${viewport.name}`, page.getByTestId("autosign-test-result"));
    });

    test("WHEN the page opens THEN the hint names the AVV, the own API user and the recommended autosign settings", async ({ page }, testInfo) => {
      await mockAutosign(page, [seeded]);
      await openAutosign(page);
      await page.getByRole("button", { name: S.infoLabel }).click();
      await expect(page.getByText(S.infoAvv)).toBeVisible();
      await expect(page.getByText(S.infoApiUser)).toBeVisible();
      await expect(page.getByText(S.infoRecommended)).toBeVisible();
      await testInfo.attach(`autosign-info-hint-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
    });

    test("WHEN the member opens Strg+K on the autosign page THEN the create action is offered and opens the dialog", async ({ page }, testInfo) => {
      await mockAutosign(page, [seeded]);
      await openAutosign(page);
      await page.keyboard.press("ControlOrMeta+k");
      const entry = page.getByRole("option", { name: S.actions.createPalette, exact: true });
      await expect(entry).toBeVisible();
      await testInfo.attach(`autosign-palette-create-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
      await entry.click();
      await expect(page.getByRole("dialog", { name: S.createDialog.title })).toBeVisible();
    });

    test("WHEN SALES opens the settings THEN the autosign tab is not offered", async ({ page }, testInfo) => {
      await page.addInitScript(() => window.localStorage.setItem("e2e-active-role", "SALES"));
      await mockAutosign(page, [seeded]);
      await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) => json(route, 200, []));
      await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), (route) => json(route, 200, []));
      await mockSettingsBootstrap(page);
      await new AutoCorePage(page, DE_SETTINGS.page.title).navigate("/settings");
      await expect(page.getByRole("link", { name: new RegExp(DE_SETTINGS.tabs.autosign) })).toHaveCount(0);
      await testInfo.attach(`autosign-tab-hidden-sales-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
    });
  });
}

test("autosign settings at 375px: no horizontal overflow and 44px targets", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await mockAutosign(page, [{ ...seeded, pausedAt: "2026-12-18T09:00:00.000Z", pausedReason: "SYNC_FAILURES" }], { failed: [failedRequest] });
  await openAutosign(page);
  const small = await page
    .locator("main button:not([role=checkbox]):visible")
    .evaluateAll((nodes) => nodes.filter((node) => node.getBoundingClientRect().height < 43.5).map((node) => node.textContent?.trim() ?? node.getAttribute("aria-label")));
  expect(await overflows(page)).toBe(false);
  expect(small).toEqual([]);
  await testInfo.attach("autosign-targets-44px-de-375", { body: await page.screenshot(), contentType: "image/png" });
});
