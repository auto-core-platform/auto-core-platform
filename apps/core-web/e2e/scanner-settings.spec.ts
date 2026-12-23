import { test, expect, type Page } from "@playwright/test";
import { DE_SETTINGS } from "./helpers/de-settings";
import { deErrorCode } from "./helpers/de-errors";
import { AutoCorePage } from "./pom/AutoCorePage";
import { clickOutsideExpectPrompt, goBackFromPrompt, pressEscapeExpectPrompt } from "./helpers/one-time-secret";
import { trackErrors } from "./utils/track-errors";
import { createMockFinanceSettings, createMockListResponse } from "./utils/mock-factories";

/**
 * AUT-1188: Settings → Scanner (autoscan). Admins create an integration (both secrets shown once), rotate the
 * key, map storage codes to sites and see the request log. Non-admins never see the tab. The 401 for an old key
 * and the 422 for a foreign warehouse are asserted in the API e2e spec (scanner-integrations.e2e-spec.ts).
 */

const S = DE_SETTINGS.scanner;
const SITE_ID = "11111111-1111-4111-8111-111111111111";
const WAREHOUSE_ID = "22222222-2222-4222-8222-222222222222";
const INSTALLATION_GUID = "33333333-3333-4333-8333-333333333333";
const NEW_ACCESS_KEY = "a".repeat(64);
const NEW_TOKEN = "44444444-4444-4444-8444-444444444444";
const ROTATED_ACCESS_KEY = "b".repeat(64);

type MockIntegration = {
  id: string;
  name: string;
  basicUsername: string;
  status: "ACTIVE" | "REVOKED";
  enabledModules: string[];
  anonymousReads: boolean;
  createdAt: string;
  lastUsedAt: string | null;
  rotatedAt: string | null;
  revokedAt: string | null;
  installations: {
    id: string;
    installationId: string;
    name: string | null;
    blocked: boolean;
    used: boolean;
    mappings: { id: string; storageCode: string; siteId: string; warehouseLocationId: string | null; receivingBinId: string | null }[];
  }[];
  userLinks: { id: string; scannerUserId: string; userId: string; userEmail: string | null; blocked: boolean; used: boolean }[];
};

const seeded: MockIntegration = {
  id: "55555555-5555-4555-8555-555555555555",
  name: "Filiale Wien",
  basicUsername: "scn_tenant_abcdef123456",
  status: "ACTIVE",
  enabledModules: [],
  anonymousReads: false,
  createdAt: "2026-12-01T08:00:00.000Z",
  lastUsedAt: null,
  rotatedAt: null,
  revokedAt: null,
  installations: [
    {
      id: "66666666-6666-4666-8666-666666666666",
      installationId: INSTALLATION_GUID,
      name: "Scanner Halle",
      blocked: false,
      used: false,
      mappings: [{ id: "77777777-7777-4777-8777-777777777777", storageCode: "HALL-1", siteId: SITE_ID, warehouseLocationId: null, receivingBinId: null }],
    },
  ],
  userLinks: [{ id: "88888888-8888-4888-8888-888888888888", scannerUserId: "scanner-user-1", userId: "99999999-9999-4999-8999-999999999999", userEmail: "tech@example.com", blocked: false, used: false }],
};

const duplicate = {
  id: "d1111111-1111-4111-8111-111111111111",
  operation: "TransferArticle",
  userEmail: "tech@example.com",
  catalogItemId: "e1111111-1111-4111-8111-111111111111",
  articleNumber: "OIL-FILTER-1",
  articleName: "Ölfilter",
  quantity: "2.000",
  committedAt: "2026-12-05T10:02:00.000Z",
  earlierCommittedAt: "2026-12-05T10:00:00.000Z",
  movementGroupId: "f1111111-1111-4111-8111-111111111111",
};

const BIN_ID = "a2222222-2222-4222-8222-222222222222";
const TOTE_ID = "a3333333-3333-4333-8333-333333333333";

const options = {
  sites: [{ id: SITE_ID, name: "Hauptstandort" }],
  locations: [
    { id: WAREHOUSE_ID, siteId: SITE_ID, code: "WH-1", name: "Hauptlager", type: "warehouse" },
    { id: BIN_ID, siteId: SITE_ID, code: "WE", name: "Wareneingang", type: "bin" },
    { id: TOTE_ID, siteId: SITE_ID, code: "TOTE-1", name: "Auftragskiste", type: "staging_tote" },
  ],
  users: [{ id: "99999999-9999-4999-8999-999999999999", email: "tech@example.com" }],
};

async function mockSettingsBootstrap(page: Page) {
  for (const path of ["/api/me/sites", "/api/saved-views"]) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: "[]" }),
    );
  }
  await page.route(AutoCorePage.apiRouteMatcher("/api/finance/settings"), (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(createMockFinanceSettings()) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/finance/revenue-groups"), (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: "[]" }),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/brands"), (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(createMockListResponse([])) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/inventory/locations/tree"), (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: "[]" }),
  );
}

/** Stateful fake of the scanner admin endpoints. Lists never carry a secret. */
async function mockScanner(
  page: Page,
  initial: MockIntegration[],
  opts: { mappingStatus?: number; duplicates?: unknown[]; duplicatesStatus?: number; blockStatus?: number; scanBeforeRemove?: boolean } = {},
) {
  // Deep copy: the fake appends mappings, which must not leak into the next test.
  const integrations: MockIntegration[] = structuredClone(initial);
  const json = (route: Parameters<Parameters<Page["route"]>[1]>[0], status: number, body: unknown) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

  await page.route(/\/api\/scanner-integrations(\/.*)?(\?.*)?$/, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/scanner-integrations", "");
    const method = request.method();

    if (method === "GET" && path === "") return json(route, 200, { data: integrations });
    if (method === "GET" && path === "/options") return json(route, 200, options);
    if (method === "GET" && path === "/duplicate-writes") {
      if (opts.duplicatesStatus) return json(route, opts.duplicatesStatus, { statusCode: opts.duplicatesStatus, message: "failed" });
      const data = opts.duplicates ?? [];
      return json(route, 200, { data, total: data.length, page: 1, pageSize: 10 });
    }
    if (method === "GET" && path.endsWith("/requests")) {
      return json(route, 200, {
        data: [{ id: "r1", integrationId: seeded.id, operation: "GetArticles", outcome: "EXECUTED", statusCode: 200, reason: null, latencyMs: 42, createdAt: "2026-12-05T10:00:00.000Z" }],
        total: 1,
        page: 1,
        pageSize: 10,
      });
    }
    if (method === "POST" && path === "") {
      const { name } = request.postDataJSON() as { name: string };
      const created: MockIntegration = { ...seeded, id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name, installations: [], userLinks: [] };
      integrations.unshift(created);
      return json(route, 201, { ...created, secrets: { basicUsername: created.basicUsername, accessKey: NEW_ACCESS_KEY, authenticationToken: NEW_TOKEN } });
    }
    if (method === "POST" && path.endsWith("/rotate")) {
      return json(route, 201, { ...integrations[0], secrets: { basicUsername: "scn_tenant_rotated", accessKey: ROTATED_ACCESS_KEY, authenticationToken: NEW_TOKEN } });
    }
    const target = integrations.find((item) => path.startsWith(`/${item.id}`));
    const [, , kind, entryId] = path.split("/");
    const entries = kind === "installations" ? target?.installations : kind === "user-links" ? target?.userLinks : undefined;
    const entry = entries?.find((item) => item.id === entryId);
    if (method === "PATCH" && target && entry) {
      if (opts.blockStatus) return json(route, opts.blockStatus, { statusCode: opts.blockStatus, message: "failed" });
      entry.blocked = (request.postDataJSON() as { blocked: boolean }).blocked;
      return json(route, 200, target);
    }
    if (method === "DELETE" && target && entries && entry) {
      // The device scanned after the list was loaded: the server refuses and the next list marks it used.
      if (opts.scanBeforeRemove) {
        entry.used = true;
        return json(route, 422, { statusCode: 422, code: "SCANNER_ENTRY_IN_USE", message: "The entry was used." });
      }
      entries.splice(entries.indexOf(entry as never), 1);
      return json(route, 200, target);
    }
    if (method === "PATCH" && target) {
      Object.assign(target, request.postDataJSON() as Partial<MockIntegration>);
      return json(route, 200, target);
    }
    if (method === "POST" && target && path.endsWith("/installations")) {
      const body = request.postDataJSON() as { installationId: string; name?: string };
      target.installations.push({ id: "c1111111-1111-4111-8111-111111111111", installationId: body.installationId, name: body.name ?? null, blocked: false, used: false, mappings: [] });
      return json(route, 201, target);
    }
    if (method === "POST" && target && path.endsWith("/user-links")) {
      const body = request.postDataJSON() as { scannerUserId: string; userId: string };
      target.userLinks.push({ id: "c2222222-2222-4222-8222-222222222222", scannerUserId: body.scannerUserId, userId: body.userId, userEmail: "tech@example.com", blocked: false, used: false });
      return json(route, 201, target);
    }
    if (method === "POST" && path.endsWith("/mappings")) {
      if (opts.mappingStatus === 422) {
        return json(route, 422, { statusCode: 422, code: "SCANNER_MAPPING_LOCATION_INVALID", message: "The warehouse location does not belong to the mapped site." });
      }
      const body = request.postDataJSON() as { storageCode: string; siteId: string; warehouseLocationId?: string; receivingBinId?: string };
      integrations[0].installations[0].mappings.push({
        id: "b1111111-1111-4111-8111-111111111111",
        storageCode: body.storageCode,
        siteId: body.siteId,
        warehouseLocationId: body.warehouseLocationId ?? null,
        receivingBinId: body.receivingBinId ?? null,
      });
      return json(route, 201, integrations[0]);
    }
    return json(route, 404, { message: "not mocked" });
  });
}

async function openScanner(page: Page) {
  const corePage = new AutoCorePage(page, DE_SETTINGS.page.title);
  await corePage.navigate("/settings/scanner");
  await expect(page.getByRole("heading", { level: 1, name: DE_SETTINGS.tabs.scanner, exact: true })).toBeVisible();
}

const overflows = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);

test.describe("AUT-1188: scanner settings", () => {
  test("creates an integration and shows both secrets once", async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockSettingsBootstrap(page);
    await mockScanner(page, []);
    await openScanner(page);
    await expect(page.getByText(S.emptyState)).toBeVisible();

    await page.getByRole("button", { name: S.createButton }).click();
    const createDialog = page.getByRole("dialog", { name: S.createDialog.title });
    await createDialog.getByRole("button", { name: S.createDialog.submit }).click();
    await expect(createDialog.getByRole("alert")).toHaveText(S.createDialog.nameRequired);
    await createDialog.getByLabel(S.createDialog.name).fill("Filiale Graz");
    await createDialog.getByRole("button", { name: S.createDialog.submit }).click();

    const secrets = page.getByRole("dialog", { name: S.secretsDialog.title });
    await expect(secrets.getByRole("textbox", { name: S.endpointLabel, exact: true })).toHaveValue(/^https?:\/\/[^<>]+\/api\/integrations\/autoscan\/soap$/);
    await expect(secrets.getByRole("textbox", { name: S.secretsDialog.accessKey })).toHaveValue(NEW_ACCESS_KEY);
    await expect(secrets.getByRole("textbox", { name: S.secretsDialog.token })).toHaveValue(NEW_TOKEN);
    await testInfo.attach("scanner-secrets-once-de-1280", { body: await page.screenshot(), contentType: "image/png" });

    const prompt = await pressEscapeExpectPrompt(page, secrets);
    await testInfo.attach("scanner-escape-confirm-de-1280", { body: await page.screenshot(), contentType: "image/png" });
    await goBackFromPrompt(prompt, secrets);
    const outsidePrompt = await clickOutsideExpectPrompt(page, secrets);
    await testInfo.attach("scanner-outside-click-confirm-de-1280", { body: await page.screenshot(), contentType: "image/png" });
    await goBackFromPrompt(outsidePrompt, secrets);
    await secrets.getByRole("button", { name: DE_SETTINGS.oneTimeSecret.done }).click();
    await expect(secrets).toBeHidden();
    await expect(page.getByRole("region", { name: "Filiale Graz" })).toBeVisible();
    await expect(page.locator("body")).not.toContainText(NEW_ACCESS_KEY);
    await expect(page.locator("input[value]").filter({ hasText: NEW_ACCESS_KEY })).toHaveCount(0);
    await testInfo.attach("scanner-created-secrets-gone-de-1280", { body: await page.screenshot(), contentType: "image/png" });
    expect(errors).toEqual([]);
  });

  test("rotates the key and shows the new pair once", async ({ page }, testInfo) => {
    await mockSettingsBootstrap(page);
    await mockScanner(page, [seeded]);
    await openScanner(page);

    await page.getByRole("button", { name: S.actions.rotate }).click();
    await page.getByRole("alertdialog", { name: S.rotateDialog.title }).getByRole("button", { name: S.rotateDialog.confirm }).click();
    const secrets = page.getByRole("dialog", { name: S.secretsDialog.title });
    await expect(secrets.getByRole("textbox", { name: S.secretsDialog.accessKey })).toHaveValue(ROTATED_ACCESS_KEY);
    await testInfo.attach("scanner-rotated-secrets-de-1280", { body: await page.screenshot(), contentType: "image/png" });
    await secrets.getByRole("button", { name: DE_SETTINGS.oneTimeSecret.done }).click();
    await expect(page.locator("body")).not.toContainText(ROTATED_ACCESS_KEY);
  });

  test("shows the server error when a mapping points to a warehouse of another site", async ({ page }, testInfo) => {
    await mockSettingsBootstrap(page);
    await mockScanner(page, [seeded], { mappingStatus: 422 });
    await openScanner(page);

    await page.getByRole("tab", { name: S.sections.installations }).click();
    await page.getByLabel(S.mappings.storageCode).fill("HALL-2");
    await page.getByRole("combobox", { name: S.mappings.site }).click();
    await page.getByRole("option", { name: "Hauptstandort" }).click();
    await page.getByRole("button", { name: S.mappings.add }).click();
    await expect(page.getByRole("alert")).toContainText(deErrorCode("SCANNER_MAPPING_LOCATION_INVALID"));
    await testInfo.attach("scanner-mapping-422-de-1280", { body: await page.screenshot(), contentType: "image/png" });
  });

  test("lists the request log and keeps every module off by default", async ({ page }, testInfo) => {
    await mockSettingsBootstrap(page);
    await mockScanner(page, [seeded]);
    await openScanner(page);

    for (const label of Object.values(S.modules)) {
      await expect(page.getByRole("checkbox", { name: label, exact: true })).not.toBeChecked();
    }
    await page.getByRole("tab", { name: S.sections.requests }).click();
    await expect(page.getByText("GetArticles")).toBeVisible();
    await testInfo.attach("scanner-request-log-de-1280", { body: await page.screenshot(), contentType: "image/png" });
  });

  test("keeps the AVV hint in an InfoHint next to the heading", async ({ page, context }, testInfo) => {
    const errors = trackErrors(page);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await mockSettingsBootstrap(page);
    await mockScanner(page, [seeded]);
    await openScanner(page);

    await page.getByRole("button", { name: S.infoLabel }).click();
    await expect(page.getByText(S.infoAvv)).toBeVisible();
    const endpoint = page.getByRole("textbox", { name: S.endpointLabel, exact: true });
    await expect(endpoint).toBeVisible();
    const endpointValue = await endpoint.inputValue();
    expect(endpointValue).toMatch(/^https?:\/\/[^<>]+\/api\/integrations\/autoscan\/soap$/);
    await page.getByRole("button", { name: `${S.actions.copy} ${S.endpointLabel}` }).click();
    await expect(page.getByText(S.toast.copied, { exact: true })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(endpointValue);
    expect(errors).toEqual([]);
    await testInfo.attach("scanner-avv-hint-de-1280", { body: await page.screenshot(), contentType: "image/png" });
  });

  test("hides the tab from SALES", async ({ page }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem("e2e-active-role", "SALES"));
    await mockSettingsBootstrap(page);
    await mockScanner(page, [seeded]);
    const corePage = new AutoCorePage(page, DE_SETTINGS.page.title);
    await corePage.navigate("/settings");

    await expect(page.getByRole("tab", { name: DE_SETTINGS.tabs.scanner })).toHaveCount(0);
    await expect(page.getByRole("link", { name: new RegExp(DE_SETTINGS.tabs.scanner) })).toHaveCount(0);
    await testInfo.attach("scanner-tab-hidden-sales-de-1280", { body: await page.screenshot(), contentType: "image/png" });
  });

  test("has no horizontal overflow and 44px targets at 375px", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await mockSettingsBootstrap(page);
    await mockScanner(page, [seeded]);
    await openScanner(page);

    const smallTargets = () =>
      page.locator("main button:not([role=checkbox]):visible, main [role=tab]:visible").evaluateAll((nodes) =>
        nodes.filter((node) => node.getBoundingClientRect().height < 43.5).map((node) => node.textContent?.trim() ?? node.getAttribute("aria-label")),
      );
    expect(await overflows(page)).toBe(false);
    expect(await smallTargets()).toEqual([]);
    await testInfo.attach("scanner-modules-de-375", { body: await page.screenshot(), contentType: "image/png" });

    for (const section of [S.sections.installations, S.sections.users, S.sections.requests]) {
      await page.getByRole("tab", { name: section }).click();
      if (section === S.sections.requests) await expect(page.getByText("GetArticles")).toBeVisible();
      expect(await overflows(page)).toBe(false);
      expect(await smallTargets()).toEqual([]);
    }
    await testInfo.attach("scanner-requests-de-375", { body: await page.screenshot(), contentType: "image/png" });
  });

  test("AUT-1191: lists possible duplicate bookings with both times and a ledger link", async ({ page }, testInfo) => {
    await mockSettingsBootstrap(page);
    await mockScanner(page, [seeded], { duplicates: [duplicate] });
    await openScanner(page);

    const list = page.getByRole("region", { name: S.duplicates.heading });
    await expect(list.getByText("OIL-FILTER-1 · Ölfilter")).toBeVisible();
    await expect(list.getByText(S.duplicates.operations.TransferArticle, { exact: false })).toBeVisible();
    await expect(list.getByText("tech@example.com")).toBeVisible();
    await expect(list.getByText(new RegExp(`^${S.duplicates.booked}:`))).toBeVisible();
    await expect(list.getByText(new RegExp(`^${S.duplicates.earlier}:`))).toBeVisible();
    await expect(list.getByRole("link", { name: S.duplicates.ledger })).toHaveAttribute("href", /\/inventory\/e1111111-1111-4111-8111-111111111111\/ledger/);
    await testInfo.attach("scanner-duplicates-list-de-1280", { body: await page.screenshot(), contentType: "image/png" });
  });

  test("AUT-1191: shows the empty state and keeps the hint in an InfoHint", async ({ page }, testInfo) => {
    await mockSettingsBootstrap(page);
    await mockScanner(page, [seeded]);
    await openScanner(page);

    const list = page.getByRole("region", { name: S.duplicates.heading });
    await expect(list.getByText(S.duplicates.empty)).toBeVisible();
    await list.getByRole("button", { name: S.duplicates.infoLabel }).click();
    await expect(page.getByText(S.duplicates.info)).toBeVisible();
    await testInfo.attach("scanner-duplicates-empty-de-1280", { body: await page.screenshot(), contentType: "image/png" });
  });

  test("AUT-1191: shows an error when the list cannot be loaded", async ({ page }, testInfo) => {
    await mockSettingsBootstrap(page);
    await mockScanner(page, [seeded], { duplicatesStatus: 500 });
    await openScanner(page);

    const list = page.getByRole("region", { name: S.duplicates.heading });
    await expect(list.getByRole("alert")).toBeVisible();
    await testInfo.attach("scanner-duplicates-error-de-1280", { body: await page.screenshot(), contentType: "image/png" });
  });

  test("AUT-1191: the duplicate list has no horizontal overflow and 44px targets at 375px", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await mockSettingsBootstrap(page);
    await mockScanner(page, [seeded], { duplicates: [duplicate] });
    await openScanner(page);

    const list = page.getByRole("region", { name: S.duplicates.heading });
    await list.scrollIntoViewIfNeeded();
    await expect(list.getByText("OIL-FILTER-1 · Ölfilter")).toBeVisible();
    expect(await overflows(page)).toBe(false);
    const heights = await list.getByRole("link", { name: S.duplicates.ledger }).evaluate((node) => node.getBoundingClientRect().height);
    expect(heights).toBeGreaterThanOrEqual(43.5);
    await testInfo.attach("scanner-duplicates-list-de-375", { body: await page.screenshot(), contentType: "image/png" });
  });
  /** AUT-1194: the opt-in receiving bin of a mapping. */
  const addMappingWithReceivingBin = async (page: Page) => {
    await page.getByRole("tab", { name: S.sections.installations }).click();
    await page.getByLabel(S.mappings.storageCode).fill("HALL-WE");
    await page.getByRole("combobox", { name: S.mappings.site }).click();
    await page.getByRole("option", { name: "Hauptstandort" }).click();
    await page.getByRole("combobox", { name: S.mappings.receivingBin }).click();
  };

  for (const viewport of [
    { name: "1280", width: 1280, height: 900 },
    { name: "375", width: 375, height: 812 },
  ]) {
    test(`AUT-1194: maps a storage code with a receiving bin and shows it in the row (${viewport.name}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await mockSettingsBootstrap(page);
      await mockScanner(page, [seeded]);
      await openScanner(page);

      await addMappingWithReceivingBin(page);
      // Only bins of the site are offered: a staging tote is excluded from availability and never a receiving bin.
      await expect(page.getByRole("option", { name: "WE · Wareneingang" })).toBeVisible();
      await expect(page.getByRole("option", { name: /TOTE-1/ })).toHaveCount(0);
      await expect(page.getByRole("option", { name: /WH-1/ })).toHaveCount(0);
      await testInfo.attach(`scanner-receiving-bin-picker-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
      await page.getByRole("option", { name: "WE · Wareneingang" }).click();
      await page.getByRole("button", { name: S.mappings.add }).click();

      const row = page.getByRole("listitem").filter({ hasText: "HALL-WE" });
      await expect(row).toContainText("Wareneingang: WE");
      await expect(row).toContainText("Hauptstandort");
      expect(await overflows(page)).toBe(false);
      const heights = await row.getByRole("button", { name: S.actions.remove }).evaluate((node) => node.getBoundingClientRect().height);
      expect(heights).toBeGreaterThanOrEqual(43.5);
      await testInfo.attach(`scanner-receiving-bin-mapped-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
    });
  }

  test("AUT-1194: keeps the put-away hint in an InfoHint next to the receiving bin label", async ({ page }, testInfo) => {
    await mockSettingsBootstrap(page);
    await mockScanner(page, [seeded]);
    await openScanner(page);
    await page.getByRole("tab", { name: S.sections.installations }).click();

    await page.getByRole("button", { name: S.mappings.receivingBinInfoLabel }).click();
    await expect(page.getByText(S.mappings.receivingBinInfo)).toBeVisible();
    await testInfo.attach("scanner-receiving-bin-hint-de-1280", { body: await page.screenshot(), contentType: "image/png" });
  });
  test("AUT-2207: a new integration shows the grouped key, a no-module hint and a checklist", async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockSettingsBootstrap(page);
    await mockScanner(page, []);
    await openScanner(page);

    await page.getByRole("button", { name: S.createButton }).click();
    await page.getByRole("dialog", { name: S.createDialog.title }).getByLabel(S.createDialog.name).fill("Filiale Linz");
    await page.getByRole("dialog", { name: S.createDialog.title }).getByRole("button", { name: S.createDialog.submit }).click();

    const secrets = page.getByRole("dialog", { name: S.secretsDialog.title });
    await expect(secrets.getByTestId("scanner-secret-key-grouped")).toHaveText(Array(8).fill("a".repeat(8)).join(" "));
    await expect(secrets.getByRole("textbox", { name: S.secretsDialog.token })).toHaveValue(NEW_TOKEN);
    await expect(secrets.getByText(S.secretsDialog.nextStep)).toBeVisible();
    await expect(secrets).not.toContainText("AuthenticationToken");
    await testInfo.attach("scanner-grouped-key-de-1280", { body: await page.screenshot(), contentType: "image/png" });
    await secrets.getByRole("button", { name: DE_SETTINGS.oneTimeSecret.done }).click();

    const card = page.getByRole("region", { name: "Filiale Linz" });
    const checklist = card.getByTestId("scanner-setup");
    await expect(checklist.getByText(S.setup.title, { exact: true })).toBeVisible();
    await expect(checklist).toContainText(`${S.setup.steps.modules} (0/6)`);
    await expect(checklist.getByText(S.setup.noModules)).toBeVisible();
    await testInfo.attach("scanner-checklist-no-modules-de-1280", { body: await page.screenshot(), contentType: "image/png" });

    await card.getByRole("checkbox", { name: S.modules.INVENTORY, exact: true }).click();
    await expect(checklist).toContainText(`${S.setup.steps.modules} (1/6)`);
    await expect(checklist.getByText(S.setup.noModules)).toHaveCount(0);

    await card.getByRole("tab", { name: S.sections.installations }).click();
    await card.getByLabel(S.installations.idLabel, { exact: true }).fill(INSTALLATION_GUID);
    await card.getByRole("button", { name: S.installations.add }).click();
    await expect(checklist).toContainText(`${S.setup.steps.installations} (1)`);

    await card.getByRole("tab", { name: S.sections.users }).click();
    await card.getByLabel(S.links.scannerUserId, { exact: true }).fill("scanner-user-9");
    await card.getByRole("combobox", { name: S.links.staffUser }).click();
    await page.getByRole("option", { name: "tech@example.com" }).click();
    await card.getByRole("button", { name: S.links.add }).click();
    await expect(checklist).toContainText(`${S.setup.steps.users} (1)`);
    await expect(checklist.getByText(S.setup.ready, { exact: true })).toHaveCount(0);
    await testInfo.attach("scanner-checklist-waiting-first-request-de-1280", { body: await page.screenshot(), contentType: "image/png" });
    expect(errors).toEqual([]);
  });

  test("AUT-2207: a coupled integration shows the checklist as ready", async ({ page }, testInfo) => {
    await mockSettingsBootstrap(page);
    await mockScanner(page, [{ ...seeded, enabledModules: ["INVENTORY", "ARTICLE_STORING"], lastUsedAt: "2026-12-05T10:00:00.000Z" }]);
    await openScanner(page);

    const checklist = page.getByTestId("scanner-setup");
    await expect(checklist.getByText(S.setup.ready, { exact: true })).toBeVisible();
    await expect(checklist).toContainText(`${S.setup.steps.modules} (2/6)`);
    await expect(checklist.getByText(S.setup.noModules)).toHaveCount(0);
    await testInfo.attach("scanner-checklist-ready-de-1280", { body: await page.screenshot(), contentType: "image/png" });
  });

  test("AUT-2207: explains where the installation and user ID come from", async ({ page }, testInfo) => {
    await mockSettingsBootstrap(page);
    await mockScanner(page, [seeded]);
    await openScanner(page);

    await page.getByRole("tab", { name: S.sections.installations }).click();
    await page.getByRole("button", { name: S.installations.idHintLabel }).click();
    await expect(page.getByText(S.installations.idHint)).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("tab", { name: S.sections.users }).click();
    await page.getByRole("button", { name: S.links.idHintLabel }).click();
    await expect(page.getByText(S.links.idHint)).toBeVisible();
    await testInfo.attach("scanner-user-id-hint-de-1280", { body: await page.screenshot(), contentType: "image/png" });
  });

  test("AUT-2207: the checklist and grouped key fit 375px with 44px targets", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await mockSettingsBootstrap(page);
    await mockScanner(page, []);
    await openScanner(page);

    await page.getByRole("button", { name: S.createButton }).click();
    await page.getByRole("dialog", { name: S.createDialog.title }).getByLabel(S.createDialog.name).fill("Filiale Linz");
    await page.getByRole("dialog", { name: S.createDialog.title }).getByRole("button", { name: S.createDialog.submit }).click();
    const secrets = page.getByRole("dialog", { name: S.secretsDialog.title });
    await expect(secrets.getByTestId("scanner-secret-key-grouped")).toBeVisible();
    expect(await overflows(page)).toBe(false);
    await testInfo.attach("scanner-grouped-key-de-375", { body: await page.screenshot(), contentType: "image/png" });
    await secrets.getByRole("button", { name: DE_SETTINGS.oneTimeSecret.done }).click();

    await expect(page.getByTestId("scanner-setup").getByText(S.setup.noModules)).toBeVisible();
    expect(await overflows(page)).toBe(false);
    await testInfo.attach("scanner-checklist-no-modules-de-375", { body: await page.screenshot(), contentType: "image/png" });
  });

  /** AUT-3507: a used scanner or person is blocked instead of removed. */
  const used: MockIntegration = {
    ...seeded,
    installations: seeded.installations.map((row) => ({ ...row, used: true })),
    userLinks: seeded.userLinks.map((row) => ({ ...row, used: true })),
  };

  for (const viewport of [
    { name: "1280", width: 1280, height: 900 },
    { name: "375", width: 375, height: 812 },
  ]) {
    for (const entry of [
      { slug: "installation", section: S.sections.installations, text: "Scanner Halle" },
      { slug: "user-link", section: S.sections.users, text: "scanner-user-1" },
    ]) {
      test(`AUT-3507: blocks and unblocks a used ${entry.slug} (${viewport.name}px)`, async ({ page }, testInfo) => {
        const errors = trackErrors(page);
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await mockSettingsBootstrap(page);
        await mockScanner(page, [used]);
        await openScanner(page);
        await page.getByRole("tab", { name: entry.section }).click();

        const panel = page.getByRole("tabpanel");
        await expect(panel.getByText(entry.text)).toBeVisible();
        // The mapping row keeps its own "Entfernen"; the used entry has none.
        const removeButtons = panel.getByRole("button", { name: S.actions.remove, exact: true });
        await expect(removeButtons).toHaveCount(entry.slug === "installation" ? 1 : 0);
        const block = panel.getByRole("button", { name: S.actions.block, exact: true });
        expect(await block.evaluate((node) => node.getBoundingClientRect().height)).toBeGreaterThanOrEqual(43.5);
        await block.click();

        await expect(panel.getByText(S.blocked, { exact: true })).toBeVisible();
        const unblock = panel.getByRole("button", { name: S.actions.unblock, exact: true });
        await expect(unblock).toBeVisible();
        expect(await overflows(page)).toBe(false);
        await unblock.scrollIntoViewIfNeeded();
        await testInfo.attach(`scanner-${entry.slug}-blocked-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });

        await unblock.click();
        await expect(block).toBeVisible();
        await expect(panel.getByText(S.blocked, { exact: true })).toHaveCount(0);
        await testInfo.attach(`scanner-${entry.slug}-unblocked-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
        expect(errors).toEqual([]);
      });
    }
  }

  test("AUT-3507: removes a never-used user link and shows the empty state", async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockSettingsBootstrap(page);
    await mockScanner(page, [seeded]);
    await openScanner(page);
    await page.getByRole("tab", { name: S.sections.users }).click();

    const panel = page.getByRole("tabpanel");
    await expect(panel.getByRole("button", { name: S.actions.block, exact: true })).toHaveCount(0);
    await panel.getByRole("button", { name: S.actions.remove, exact: true }).click();
    await expect(panel.getByText(S.links.empty)).toBeVisible();
    await testInfo.attach("scanner-unused-link-removed-de-1280", { body: await page.screenshot(), contentType: "image/png" });
    expect(errors).toEqual([]);
  });

  test("AUT-3507: a removal refused after a first scan says why and offers to block", async ({ page }, testInfo) => {
    await mockSettingsBootstrap(page);
    await mockScanner(page, [seeded], { scanBeforeRemove: true });
    await openScanner(page);
    await page.getByRole("tab", { name: S.sections.users }).click();

    const panel = page.getByRole("tabpanel");
    await panel.getByRole("button", { name: S.actions.remove, exact: true }).click();
    await expect(page.getByText(deErrorCode("SCANNER_ENTRY_IN_USE"))).toBeVisible();
    await expect(panel.getByRole("button", { name: S.actions.block, exact: true })).toBeVisible();
    await expect(panel.getByRole("button", { name: S.actions.remove, exact: true })).toHaveCount(0);
    await testInfo.attach("scanner-remove-in-use-de-1280", { body: await page.screenshot(), contentType: "image/png" });
  });

  test("AUT-3507: a failed block shows an error and keeps the entry unblocked", async ({ page }, testInfo) => {
    await mockSettingsBootstrap(page);
    await mockScanner(page, [used], { blockStatus: 500 });
    await openScanner(page);
    await page.getByRole("tab", { name: S.sections.users }).click();

    const panel = page.getByRole("tabpanel");
    await panel.getByRole("button", { name: S.actions.block, exact: true }).click();
    await expect(page.locator("[data-sonner-toast]")).toBeVisible();
    await expect(panel.getByText(S.blocked, { exact: true })).toHaveCount(0);
    await testInfo.attach("scanner-block-failed-de-1280", { body: await page.screenshot(), contentType: "image/png" });
  });
});
