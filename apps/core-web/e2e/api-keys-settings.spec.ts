import { test, expect, type Page } from "@playwright/test";
import { DE_STATUS } from "./helpers/de-enums";
import { DE_SETTINGS } from "./helpers/de-settings";
import { AutoCorePage } from "./pom/AutoCorePage";
import { deErrorCode } from "./helpers/de-errors";
import rolePermissions from "../src/access/role-permissions.generated.json" with { type: "json" };
import { clickOutsideExpectPrompt, goBackFromPrompt, pressEscapeExpectPrompt } from "./helpers/one-time-secret";
import { mockSettingsBootstrap } from "./helpers/settings-bootstrap";
import { trackErrors } from "./utils/track-errors";

/**
 * Blueprint: tenant API keys in Settings (AUT-411, ADR-0026).
 *
 * OWNER and ADMIN create, list and revoke keys. The full key is shown once, in the dialog that follows
 * creation. Other roles do not see the tab. The API keeps its own 403 rules (see the backend e2e spec).
 */

type MockKey = {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: string[];
  status: "ACTIVE" | "REVOKED" | "EXPIRED";
  createdAt: string;
  createdByEmail: string | null;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  replacedByKeyId?: string | null;
  revokedByEmail?: string | null;
};

const NEW_KEY_ID = "5b1c2d3e-4f50-4a61-8b72-9c83d4e5f601";
const NEW_KEY_SECRET = "a".repeat(64);
const NEW_KEY_TOKEN = `acp_live_${NEW_KEY_ID}_${NEW_KEY_SECRET}`;

const seededKey: MockKey = {
  id: "key-warehouse-bi",
  name: "Warehouse BI",
  keyPrefix: "acp_live_3f9a2c1b",
  scopes: ["customers:read", "stock:read"],
  status: "ACTIVE",
  createdAt: "2026-10-01T08:00:00.000Z",
  createdByEmail: "owner@example.com",
  lastUsedAt: null,
  expiresAt: null,
  revokedAt: null,
};

function rowFor(page: Page, text: string) {
  return page.locator('[data-table-row="true"]').filter({ hasText: text }).first();
}

/** Console errors, uncaught page errors and failed API-key responses of the flow (failed loads of unmocked shell calls are not part of it). */
function trackFlowErrors(page: Page): string[] {
  const errors: string[] = [];
  const isFlowUrl = (url: string) => /\/api\/tenant-api-keys/.test(url);
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const isResourceNoise = message.text().startsWith("Failed to load resource") && !isFlowUrl(message.location().url);
    if (!isResourceNoise) errors.push(`console: ${message.text()}`);
  });
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("response", (response) => {
    if (response.status() >= 400 && isFlowUrl(response.url())) errors.push(`${response.status()} ${response.url()}`);
  });
  return errors;
}

/** Stateful fake of the tenant API key endpoints. Keeps the calls so tests can assert on them. */
async function mockApiKeys(page: Page, initial: MockKey[]) {
  const keys = [...initial];
  const calls: { method: string; path: string }[] = [];
  const bodies: Record<string, unknown>[] = [];

  await page.route(AutoCorePage.apiRouteMatcher("/api/tenant-api-keys"), async (route) => {
    const method = route.request().method();
    calls.push({ method, path: new URL(route.request().url()).pathname });

    if (method === "POST") {
      const body = route.request().postDataJSON() as { name: string; scopes: string[]; expiresAt?: string };
      bodies.push(body);
      const created: MockKey = {
        id: NEW_KEY_ID,
        name: body.name,
        keyPrefix: `acp_live_${NEW_KEY_ID.slice(0, 8)}`,
        scopes: body.scopes,
        status: "ACTIVE",
        createdAt: new Date().toISOString(),
        createdByEmail: "owner@example.com",
        lastUsedAt: null,
        expiresAt: body.expiresAt ?? null,
        revokedAt: null,
      };
      keys.unshift(created);
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ ...created, token: NEW_KEY_TOKEN }),
      });
      return;
    }

    // The list never carries the token, so reloading the table cannot reveal it again.
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: keys }),
    });
  });

  await page.route(/\/api\/tenant-api-keys\/([^/]+)\/renew$/, async (route) => {
    const path = new URL(route.request().url()).pathname;
    calls.push({ method: route.request().method(), path });
    const body = route.request().postDataJSON() as { gracePeriodDays: number; expiresAt?: string };
    bodies.push(body);
    const old = keys.find((candidate) => candidate.id === path.split("/")[3]);

    if (!old || old.status !== "ACTIVE" || old.replacedByKeyId) {
      await route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({ code: "API_KEY_NOT_RENEWABLE", message: "Only active API keys can be renewed." }),
      });
      return;
    }

    // Like the API: the old key never lives longer than before.
    const graceEnd = new Date(Date.now() + body.gracePeriodDays * 86_400_000).toISOString();
    const oldExpiry = old.expiresAt && old.expiresAt < graceEnd ? old.expiresAt : graceEnd;
    const renewed: MockKey = {
      ...old,
      replacedByKeyId: null,
      id: NEW_KEY_ID,
      keyPrefix: `acp_live_${NEW_KEY_ID.slice(0, 8)}`,
      createdAt: new Date().toISOString(),
      expiresAt: body.expiresAt ?? null,
    };
    old.expiresAt = oldExpiry;
    old.replacedByKeyId = NEW_KEY_ID;
    keys.unshift(renewed);
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ ...renewed, token: NEW_KEY_TOKEN }),
    });
  });

  await page.route(/\/api\/tenant-api-keys\/([^/]+)\/revoke$/, async (route) => {
    const path = new URL(route.request().url()).pathname;
    calls.push({ method: route.request().method(), path });
    const id = path.split("/")[3];
    const key = keys.find((candidate) => candidate.id === id);

    if (!key) {
      await route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({ message: "API key not found." }),
      });
      return;
    }

    key.status = "REVOKED";
    key.revokedAt = new Date().toISOString();
    key.revokedByEmail = "owner@example.com";
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify(key),
    });
  });

  return { calls, bodies };
}

test.describe("Blueprint: API keys settings", () => {
  test("without public_api_write the write scope is shown disabled with the reason", async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockSettingsBootstrap(page);
    await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) => route.fulfill({ json: [] }));
    await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), (route) => route.fulfill({ json: [] }));
    await mockApiKeys(page, [seededKey]);

    const corePage = new AutoCorePage(page, DE_SETTINGS.page.title);
    await corePage.navigate("/settings/api-keys");
    await page.getByRole("button", { name: DE_SETTINGS.apiKeys.createButton }).click();
    const createDialog = page.getByRole("dialog", { name: DE_SETTINGS.apiKeys.createDialog.title });
    await expect(createDialog).toBeVisible();

    const writeScope = createDialog.getByRole("checkbox", { name: DE_SETTINGS.apiKeys.scopes.appointments_write.label });
    await expect(writeScope).toBeDisabled();
    await expect(createDialog.getByText(DE_SETTINGS.apiKeys.createDialog.scopeLocked)).toBeVisible();
    await expect(createDialog.getByRole("checkbox", { name: DE_SETTINGS.apiKeys.scopes.customers_read.label })).toBeEnabled();
    expect(errors).toEqual([]);
    await testInfo.attach("api-keys-write-scope-locked-de-1280", { body: await page.screenshot(), contentType: "image/png" });
  });

  test("create dialog shows no intro, scope help lines or raw scope codes (AUT-2617)", async ({ page }, testInfo) => {
    await mockSettingsBootstrap(page);
    await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) => route.fulfill({ json: [] }));
    await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), (route) => route.fulfill({ json: [] }));
    await mockApiKeys(page, [seededKey]);

    const corePage = new AutoCorePage(page, DE_SETTINGS.page.title);
    await corePage.navigate("/settings/api-keys");
    await page.getByRole("button", { name: DE_SETTINGS.apiKeys.createButton }).click();
    const createDialog = page.getByRole("dialog", { name: DE_SETTINGS.apiKeys.createDialog.title });
    await expect(createDialog).toBeVisible();
    await expect(createDialog.getByRole("checkbox", { name: DE_SETTINGS.apiKeys.scopes.customers_read.label })).toBeVisible();

    await expect(createDialog.locator("code")).toHaveCount(0);
    await expect(createDialog.getByText(/customers:read|vehicles:read|stock:read/)).toHaveCount(0);
    await expect(createDialog.getByText("Namen, Kontaktdaten und Adressen.")).toHaveCount(0);
    await expect(createDialog.getByText(/Wählen Sie einen Namen und die Lesebereiche/)).toHaveCount(0);
    await testInfo.attach("api-keys-create-dialog-compact-de-1280", { body: await page.screenshot(), contentType: "image/png" });
  });

  test("a failed revoke shows a German text without the status code (AUT-2617)", async ({ page }, testInfo) => {
    await mockSettingsBootstrap(page);
    await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) => route.fulfill({ json: [] }));
    await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), (route) => route.fulfill({ json: [] }));
    await mockApiKeys(page, [seededKey]);
    await page.route(/\/api\/tenant-api-keys\/([^/]+)\/revoke$/, (route) =>
      route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ message: "Unauthorized" }) }),
    );

    const corePage = new AutoCorePage(page, DE_SETTINGS.page.title);
    await corePage.navigate("/settings/api-keys");
    await rowFor(page, "Warehouse BI").getByRole("button", { name: DE_SETTINGS.apiKeys.revoke }).click();
    const revokeDialog = page.getByRole("alertdialog", { name: DE_SETTINGS.apiKeys.revokeDialog.title });
    await expect(revokeDialog).toBeVisible();
    await expect(revokeDialog.getByText(/401/)).toHaveCount(0);
    await revokeDialog.getByRole("button", { name: DE_SETTINGS.apiKeys.revokeDialog.confirm }).click();

    const toast = page.getByText(DE_SETTINGS.apiKeys.toast.revokeFailed);
    await expect(toast.first()).toBeVisible();
    await expect(toast.first()).toBeInViewport({ ratio: 1 });
    await expect(page.getByText(/401/)).toHaveCount(0);
    await testInfo.attach("api-keys-revoke-failed-de-1280", { body: await page.screenshot(), contentType: "image/png" });
    await testInfo.attach("api-keys-revoke-failed-toast-de-1280", { body: await toast.first().screenshot(), contentType: "image/png" });
  });

  test("OWNER/ADMIN creates a key, sees the token once, then revokes it", async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockSettingsBootstrap(page);
    await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) => route.fulfill({ json: [] }));
    await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), (route) => route.fulfill({ json: [] }));
    const { calls } = await mockApiKeys(page, [seededKey]);

    const corePage = new AutoCorePage(page, DE_SETTINGS.page.title);
    await corePage.navigate("/settings/api-keys");

    await expect(page.getByRole("heading", { level: 1, name: DE_SETTINGS.tabs.apiKeys, exact: true })).toBeVisible();
    const seededRow = rowFor(page, "Warehouse BI");
    await expect(seededRow).toBeVisible();
    await expect(seededRow).toContainText("acp_live_3f9a2c1b");
    await expect(seededRow).toContainText(DE_STATUS.ACTIVE);

    // Create: the form refuses an empty name and an empty scope set.
    await page.getByRole("button", { name: DE_SETTINGS.apiKeys.createButton }).click();
    const createDialog = page.getByRole("dialog", { name: DE_SETTINGS.apiKeys.createDialog.title });
    await expect(createDialog).toBeVisible();
    await createDialog.getByRole("button", { name: DE_SETTINGS.apiKeys.createDialog.submit }).click();
    await expect(createDialog.getByRole("alert")).toHaveText(DE_SETTINGS.apiKeys.createDialog.nameRequired);

    await createDialog.getByLabel(DE_SETTINGS.apiKeys.createDialog.name).fill("Dashboard feed");
    await createDialog.getByRole("button", { name: DE_SETTINGS.apiKeys.createDialog.submit }).click();
    await expect(createDialog.getByRole("alert")).toHaveText(DE_SETTINGS.apiKeys.createDialog.scopesRequired);

    await createDialog.getByRole("checkbox", { name: DE_SETTINGS.apiKeys.scopes.customers_read.label, exact: true }).click();
    await createDialog.getByRole("checkbox", { name: DE_SETTINGS.apiKeys.scopes.vehicles_read.label, exact: true }).click();
    await createDialog.getByRole("button", { name: DE_SETTINGS.apiKeys.createDialog.submit }).click();

    // The token is shown in its own dialog, once.
    const tokenDialog = page.getByRole("dialog", { name: DE_SETTINGS.apiKeys.createdDialog.title });
    await expect(tokenDialog).toBeVisible();
    await expect(tokenDialog.getByLabel(DE_SETTINGS.apiKeys.createdDialog.label)).toHaveValue(NEW_KEY_TOKEN);
    await testInfo.attach("api-key-secret-once-de-1280", { body: await page.screenshot(), contentType: "image/png" });
    const prompt = await pressEscapeExpectPrompt(page, tokenDialog);
    await testInfo.attach("api-key-escape-confirm-de-1280", { body: await page.screenshot(), contentType: "image/png" });
    await goBackFromPrompt(prompt, tokenDialog);
    const outsidePrompt = await clickOutsideExpectPrompt(page, tokenDialog);
    await testInfo.attach("api-key-outside-click-confirm-de-1280", { body: await page.screenshot(), contentType: "image/png" });
    await goBackFromPrompt(outsidePrompt, tokenDialog);
    await tokenDialog.getByRole("button", { name: DE_SETTINGS.oneTimeSecret.done }).click();
    await expect(tokenDialog).toBeHidden();

    // The list shows the new key but never its token.
    const createdRow = rowFor(page, "Dashboard feed");
    await expect(createdRow).toBeVisible();
    await expect(createdRow).toContainText(DE_SETTINGS.apiKeys.scopes.customers_read.label);
    await expect(createdRow).toContainText(DE_SETTINGS.apiKeys.scopes.vehicles_read.label);
    await expect(createdRow).not.toContainText("customers:read");
    await expect(page.getByText(NEW_KEY_TOKEN)).toHaveCount(0);

    const created = calls.find((call) => call.method === "POST");
    expect(created?.path).toBe("/api/tenant-api-keys");

    // Revoke: confirm first, then the row turns REVOKED and loses its Revoke action.
    await createdRow.getByRole("button", { name: DE_SETTINGS.apiKeys.revoke }).click();
    const revokeDialog = page.getByRole("alertdialog", { name: DE_SETTINGS.apiKeys.revokeDialog.title });
    await expect(revokeDialog).toBeVisible();
    await revokeDialog.getByRole("button", { name: DE_SETTINGS.apiKeys.revokeDialog.confirm }).click();

    // The default view lists active keys only, so the revoked key moves to the "Widerrufen" filter.
    await expect(rowFor(page, "Dashboard feed")).toHaveCount(0);
    await page.getByRole("button", { name: DE_SETTINGS.apiKeys.filter.REVOKED, exact: true }).click();
    const revokedRow = rowFor(page, "Dashboard feed");
    await expect(revokedRow).toContainText(DE_STATUS.REVOKED);
    await expect(revokedRow.getByTestId("api-key-revoked-note")).toContainText("Widerrufen am");
    await expect(revokedRow.getByRole("button", { name: DE_SETTINGS.apiKeys.revoke })).toHaveCount(0);
    expect(calls).toContainEqual({
      method: "POST",
      path: `/api/tenant-api-keys/${NEW_KEY_ID}/revoke`,
    });
    expect(errors).toEqual([]);
  });

  for (const viewport of [
    { name: "1280", width: 1280, height: 900 },
    { name: "375", width: 375, height: 812 },
  ]) {
    test(`revoked keys show when and by whom, action and status differ, scopes are translated (${viewport.name}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await mockSettingsBootstrap(page);
      const revokedAt = "2026-12-06T09:30:00.000Z";
      await mockApiKeys(page, [
        seededKey,
        {
          ...seededKey,
          id: "key-revoked",
          name: "Partner Teilehandel",
          status: "REVOKED",
          revokedAt,
          revokedByEmail: "admin@example.com",
        },
        { ...seededKey, id: "key-expired", name: "Old feed", status: "EXPIRED", expiresAt: "2026-09-01T00:00:00.000Z" },
      ]);

      await new AutoCorePage(page, DE_SETTINGS.page.title).navigate("/settings/api-keys");

      // Default view: active keys only. Scopes are translated; the action reads differently from the status.
      const active = rowFor(page, "Warehouse BI");
      await expect(active).toBeVisible();
      await expect(rowFor(page, "Partner Teilehandel")).toHaveCount(0);
      await expect(active).toContainText(DE_SETTINGS.apiKeys.scopes.customers_read.label);
      await expect(active).not.toContainText("customers:read");
      await expect(active.getByRole("button", { name: DE_SETTINGS.apiKeys.revoke })).toBeVisible();
      expect(DE_SETTINGS.apiKeys.revoke).not.toBe(DE_STATUS.REVOKED);
      await testInfo.attach(`api-key-default-active-translated-scopes-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });

      const revokedFilter = page.getByRole("button", { name: DE_SETTINGS.apiKeys.filter.REVOKED, exact: true });
      await revokedFilter.click();
      await expect(revokedFilter).toHaveAttribute("aria-pressed", "true");
      const revoked = rowFor(page, "Partner Teilehandel");
      await expect(revoked).toBeVisible();
      await expect(revoked).toContainText(DE_STATUS.REVOKED);
      await expect(revoked.getByTestId("api-key-revoked-note")).toContainText("Widerrufen am");
      await expect(revoked.getByTestId("api-key-revoked-note")).toContainText("admin@example.com");
      // The name stays readable: no collapse into one or two letters per line on the phone card.
      const nameBox = await revoked.getByText("Partner Teilehandel", { exact: true }).boundingBox();
      expect(nameBox?.width ?? 0).toBeGreaterThanOrEqual(120);
      expect(nameBox?.height ?? 0).toBeLessThan(60);
      await revoked.getByTestId("api-key-revoked-note").scrollIntoViewIfNeeded();
      await expect(revoked.getByRole("button", { name: DE_SETTINGS.apiKeys.revoke })).toHaveCount(0);
      await expect(rowFor(page, "Warehouse BI")).toHaveCount(0);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
      expect(overflow).toBe(false);
      await testInfo.attach(`api-key-revoked-when-who-de-${viewport.name}`, {
        body: await revoked.screenshot(),
        contentType: "image/png",
      });

      const expiredFilter = page.getByRole("button", { name: DE_SETTINGS.apiKeys.filter.EXPIRED, exact: true });
      await expiredFilter.click();
      await expect(expiredFilter).toHaveAttribute("aria-pressed", "true");
      await expect(rowFor(page, "Old feed")).toBeVisible();
      await expect(rowFor(page, "Partner Teilehandel")).toHaveCount(0);
      await testInfo.attach(`api-key-filter-expired-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });

    test(`filter without matching keys shows the empty view (${viewport.name}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await mockSettingsBootstrap(page);
      await mockApiKeys(page, [seededKey]);

      await new AutoCorePage(page, DE_SETTINGS.page.title).navigate("/settings/api-keys");
      const revokedFilter = page.getByRole("button", { name: DE_SETTINGS.apiKeys.filter.REVOKED, exact: true });
      await revokedFilter.click();
      await expect(revokedFilter).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByText(DE_SETTINGS.apiKeys.filter.empty)).toBeVisible();
      await testInfo.attach(`api-key-filter-empty-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });

    for (const writeEnabled of [true]) {
      test(`write-scope picker is ${writeEnabled ? "shown" : "hidden"} when public_api_write is ${writeEnabled ? "on" : "off"} (${viewport.name}px)`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.addInitScript((enabled) => {
          window.localStorage.setItem("e2e-public-api-write-enabled", enabled ? "true" : "false");
        }, writeEnabled);
        await mockSettingsBootstrap(page);
        await mockApiKeys(page, [seededKey]);

        const corePage = new AutoCorePage(page, DE_SETTINGS.page.title);
        await corePage.navigate("/settings/api-keys");
        await page.getByRole("button", { name: DE_SETTINGS.apiKeys.createButton }).click();
        const createDialog = page.getByRole("dialog", { name: DE_SETTINGS.apiKeys.createDialog.title });
        await expect(createDialog).toBeVisible();

        const writeScope = createDialog.getByRole("checkbox", {
          name: DE_SETTINGS.apiKeys.scopes.appointments_write.label,
          exact: true,
        });
        await expect(
          createDialog.getByRole("checkbox", { name: DE_SETTINGS.apiKeys.scopes.customers_read.label, exact: true }),
        ).toBeVisible();
        if (writeEnabled) {
          await expect(writeScope).toBeVisible();
        } else {
          await expect(writeScope).toHaveCount(0);
        }

        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
        );
        expect(overflow).toBe(false);

        await testInfo.attach(`api-key-write-scope-${writeEnabled ? "on" : "off"}-de-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: "image/png",
        });

        if (writeEnabled) {
          // Grant the scope: the new key shows it in the list.
          await createDialog.getByLabel(DE_SETTINGS.apiKeys.createDialog.name).fill("Termin-Feed");
          await writeScope.click();
          await createDialog.getByRole("button", { name: DE_SETTINGS.apiKeys.createDialog.submit }).click();
          const tokenDialog = page.getByRole("dialog", { name: DE_SETTINGS.apiKeys.createdDialog.title });
          await tokenDialog.getByRole("button", { name: DE_SETTINGS.oneTimeSecret.done }).click();
          await expect(tokenDialog).toBeHidden();
          await expect(rowFor(page, "Termin-Feed")).toContainText(DE_SETTINGS.apiKeys.scopes.appointments_write.label);
          await testInfo.attach(`api-key-write-scope-listed-de-${viewport.name}`, {
            body: await page.screenshot(),
            contentType: "image/png",
          });
        }
      });
    }

    test(`write scope is not offered without the creator's own right (${viewport.name}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const adminSet = (rolePermissions as Record<string, string[]>).ADMIN.filter(
        (permission) => permission !== "workshop.order.create",
      );
      await page.addInitScript((permissions) => {
        window.localStorage.setItem("e2e-public-api-write-enabled", "true");
        window.localStorage.setItem("e2e-permissions-override", JSON.stringify(permissions));
      }, adminSet);
      await mockSettingsBootstrap(page);
      await mockApiKeys(page, [seededKey]);

      await new AutoCorePage(page, DE_SETTINGS.page.title).navigate("/settings/api-keys");
      await page.getByRole("button", { name: DE_SETTINGS.apiKeys.createButton }).click();
      const createDialog = page.getByRole("dialog", { name: DE_SETTINGS.apiKeys.createDialog.title });
      await expect(
        createDialog.getByRole("checkbox", { name: DE_SETTINGS.apiKeys.scopes.customers_read.label, exact: true }),
      ).toBeVisible();
      await expect(
        createDialog.getByRole("checkbox", { name: DE_SETTINGS.apiKeys.scopes.appointments_write.label, exact: true }),
      ).toHaveCount(0);
      await testInfo.attach(`api-key-write-scope-not-grantable-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });
  }

  for (const viewport of [
    { name: "1280", width: 1280, height: 900 },
    { name: "375", width: 375, height: 812 },
  ]) {
    test(`create dialog prefills 12 months and offers no unlimited expiry (${viewport.name}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await mockSettingsBootstrap(page);
      const { bodies } = await mockApiKeys(page, [seededKey]);

      await new AutoCorePage(page, DE_SETTINGS.page.title).navigate("/settings/api-keys");
      await page.getByRole("button", { name: DE_SETTINGS.apiKeys.createButton }).click();
      const createDialog = page.getByRole("dialog", { name: DE_SETTINGS.apiKeys.createDialog.title });
      const choices = DE_SETTINGS.apiKeys.expiry.choices;

      await expect(createDialog.getByRole("radio", { name: choices["12"] })).toBeChecked();
      await expect(createDialog.getByRole("radio", { name: choices["3"] })).toHaveCount(1);
      await expect(createDialog.getByRole("radio", { name: choices["6"] })).toHaveCount(1);
      const box = await createDialog.getByRole("radio", { name: choices.custom }).boundingBox();
      if (viewport.width < 640) expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      await expect(createDialog.getByRole("radio", { name: "Unbefristet" })).toHaveCount(0);
      await testInfo.attach(`api-key-expiry-prefilled-12-months-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });

      // Default submit sends an expiry roughly 12 months out.
      await createDialog.getByLabel(DE_SETTINGS.apiKeys.createDialog.name).fill("Default expiry");
      await createDialog.getByRole("checkbox", { name: DE_SETTINGS.apiKeys.scopes.customers_read.label, exact: true }).click();
      await createDialog.getByRole("button", { name: DE_SETTINGS.apiKeys.createDialog.submit }).click();
      await page.getByRole("dialog", { name: DE_SETTINGS.apiKeys.createdDialog.title }).getByRole("button", { name: DE_SETTINGS.oneTimeSecret.done }).click();
      const sentExpiry = new Date(String(bodies[0]?.expiresAt)).getTime();
      const days = (sentExpiry - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(363);
      expect(days).toBeLessThan(368);

      // A custom choice without a date is refused.
      await page.getByRole("button", { name: DE_SETTINGS.apiKeys.createButton }).click();
      await createDialog.getByRole("radio", { name: choices.custom }).click();
      await createDialog.getByLabel(DE_SETTINGS.apiKeys.createDialog.name).fill("Custom");
      await createDialog.getByRole("checkbox", { name: DE_SETTINGS.apiKeys.scopes.customers_read.label, exact: true }).click();
      await createDialog.getByRole("button", { name: DE_SETTINGS.apiKeys.createDialog.submit }).click();
      await expect(createDialog.getByRole("alert")).toHaveText(DE_SETTINGS.apiKeys.expiry.dateRequired);
      await testInfo.attach(`api-key-expiry-date-required-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });

    test(`flags keys that expire soon and renews one with a grace period (${viewport.name}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await mockSettingsBootstrap(page);
      const inFiveDays = new Date(Date.now() + 5 * 86_400_000).toISOString();
      const inTwentyDays = new Date(Date.now() + 20 * 86_400_000).toISOString();
      const { calls, bodies } = await mockApiKeys(page, [
        { ...seededKey, id: "key-soon", name: "Partner feed", expiresAt: inFiveDays },
        { ...seededKey, id: "key-later", name: "Later feed", expiresAt: inTwentyDays },
        seededKey,
      ]);

      await new AutoCorePage(page, DE_SETTINGS.page.title).navigate("/settings/api-keys");
      const banner = page.getByTestId("api-key-expiry-banner");
      await expect(banner).toHaveText(DE_SETTINGS.apiKeys.expiryBanner_other.replace("{{count}}", "2"));
      await expect(rowFor(page, "Partner feed")).toContainText(
        DE_SETTINGS.apiKeys.expiresInDays_other.replace("{{count}}", "5"),
      );
      await expect(rowFor(page, "Warehouse BI")).not.toContainText("Läuft in");
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
      expect(overflow).toBe(false);
      await testInfo.attach(`api-key-expiring-soon-marked-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });

      const expiryDateBefore =
        (await rowFor(page, "Partner feed").innerText()).match(/\d{1,2}\.\d{1,2}\.\d{4}/)?.[0] ?? "";
      expect(expiryDateBefore).not.toBe("");
      await rowFor(page, "Partner feed").getByRole("button", { name: DE_SETTINGS.apiKeys.renew }).click();
      const renewDialog = page.getByRole("dialog", { name: DE_SETTINGS.apiKeys.renewDialog.title });
      await expect(renewDialog).toBeVisible();
      await expect(renewDialog.getByRole("radio", { name: DE_SETTINGS.apiKeys.renewDialog.graceDays_other.replace("{{count}}", "7") })).toBeChecked();
      await renewDialog.getByRole("radio", { name: DE_SETTINGS.apiKeys.renewDialog.graceDays_other.replace("{{count}}", "14") }).click();
      await testInfo.attach(`api-key-renew-dialog-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      await renewDialog.getByRole("button", { name: DE_SETTINGS.apiKeys.renewDialog.submit }).click();

      const tokenDialog = page.getByRole("dialog", { name: DE_SETTINGS.apiKeys.createdDialog.title });
      await expect(tokenDialog.getByLabel(DE_SETTINGS.apiKeys.createdDialog.label)).toHaveValue(NEW_KEY_TOKEN);
      await tokenDialog.getByRole("button", { name: DE_SETTINGS.oneTimeSecret.done }).click();
      expect(calls).toContainEqual({ method: "POST", path: "/api/tenant-api-keys/key-soon/renew" });
      expect(bodies[0]).toEqual(expect.objectContaining({ gracePeriodDays: 14 }));
      const partnerRows = page.locator('[data-table-row="true"]').filter({ hasText: "Partner feed" });
      await expect(partnerRows).toHaveCount(2);
      // The replaced key keeps its original expiry (never extended), is marked "Ersetzt", drops its warning, badge and Renew action.
      const replacedRow = partnerRows.filter({ hasText: "acp_live_3f9a2c1b" });
      await expect(replacedRow).toContainText(DE_SETTINGS.apiKeys.replaced);
      await expect(replacedRow).toContainText(expiryDateBefore);
      await expect(replacedRow).not.toContainText("Läuft in");
      await expect(replacedRow.getByRole("button", { name: DE_SETTINGS.apiKeys.renew })).toHaveCount(0);
      await expect(banner).toHaveText(DE_SETTINGS.apiKeys.expiryBanner_one.replace("{{count}}", "1"));
      await testInfo.attach(`api-key-renewed-listed-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });

    test(`shows the error and keeps the dialog open when renewing fails (${viewport.name}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await mockSettingsBootstrap(page);
      await mockApiKeys(page, [seededKey]);
      await page.route(/\/api\/tenant-api-keys\/[^/]+\/renew$/, async (route) => {
        await route.fulfill({
          status: 400,
          contentType: "application/json",
          body: JSON.stringify({ code: "API_KEY_NOT_RENEWABLE", message: "Only active API keys can be renewed." }),
        });
      });

      await new AutoCorePage(page, DE_SETTINGS.page.title).navigate("/settings/api-keys");
      await expect(page.getByTestId("api-key-expiry-banner")).toHaveCount(0);
      await rowFor(page, "Warehouse BI").getByRole("button", { name: DE_SETTINGS.apiKeys.renew }).click();
      const renewDialog = page.getByRole("dialog", { name: DE_SETTINGS.apiKeys.renewDialog.title });
      await renewDialog.getByRole("button", { name: DE_SETTINGS.apiKeys.renewDialog.submit }).click();
      await expect(renewDialog.getByRole("alert")).toBeVisible();
      await testInfo.attach(`api-key-renew-error-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });
  }

  test("keeps the API keys tab away from SALES users", async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("e2e-active-role", "SALES");
    });
    await mockSettingsBootstrap(page);
    await mockApiKeys(page, [seededKey]);

    const corePage = new AutoCorePage(page, DE_SETTINGS.page.title);
    await corePage.navigate("/settings");

    await expect(page.getByRole("tab", { name: DE_SETTINGS.tabs.auditLogs })).toHaveCount(0);
    await expect(page.getByRole("tab", { name: DE_SETTINGS.tabs.apiKeys })).toHaveCount(0);
    await expect(page.getByRole("tab", { name: DE_SETTINGS.tabs.team })).toHaveCount(0);
  });

  test("shows an error with Retry when the key list cannot be loaded", async ({ page }) => {
    await mockSettingsBootstrap(page);
    await page.route(AutoCorePage.apiRouteMatcher("/api/tenant-api-keys"), async (route) => {
      await route.fulfill({
        status: 403,
        contentType: "application/json",
        body: JSON.stringify({ message: "Only tenant owners and admins can manage API keys." }),
      });
    });

    const corePage = new AutoCorePage(page, DE_SETTINGS.page.title);
    await corePage.navigate("/settings/api-keys");

    await expect(page.getByText(deErrorCode("HTTP_403"), { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: DE_SETTINGS.apiKeys.retry })).toBeVisible();
  });

  for (const viewport of [
    { name: "1280", width: 1280, height: 900 },
    { name: "375", width: 375, height: 812 },
  ]) {
    test(`shows executed and refused requests of one key (${viewport.name}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const flowErrors = trackFlowErrors(page);
      await mockSettingsBootstrap(page);
      await mockApiKeys(page, [seededKey]);
      const requested: string[] = [];
      await page.route(/\/api\/tenant-api-keys\/[^/]+\/requests/, async (route) => {
        requested.push(new URL(route.request().url()).pathname);
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            total: 2,
            page: 1,
            pageSize: 10,
            data: [
              {
                id: "req-2",
                createdAt: "2026-12-06T10:36:00.000Z",
                method: "GET",
                route: "/api/public/v1/vehicles",
                scope: "vehicles:read",
                httpStatus: 403,
                outcome: "REFUSED",
                reason: "missing_scope",
              },
              {
                id: "req-1",
                createdAt: "2026-12-06T10:35:00.000Z",
                method: "GET",
                route: "/api/public/v1/customers",
                scope: "customers:read",
                httpStatus: 200,
                outcome: "EXECUTED",
                reason: null,
              },
            ],
          }),
        });
      });

      await new AutoCorePage(page, DE_SETTINGS.page.title).navigate("/settings/api-keys");
      await rowFor(page, "Warehouse BI").getByRole("button", { name: DE_SETTINGS.apiKeys.requestsButton }).click();

      const dialog = page.getByRole("dialog", { name: "Zugriffe: Warehouse BI" });
      await expect(dialog).toBeVisible();
      const entries = dialog.getByTestId("api-key-request");
      await expect(entries).toHaveCount(2);
      await expect(entries.nth(0)).toContainText("/api/public/v1/vehicles");
      await expect(entries.nth(0)).toContainText("vehicles:read");
      await expect(entries.nth(0)).toContainText(`${DE_SETTINGS.apiKeys.requests.outcomes.REFUSED} · HTTP 403`);
      await expect(entries.nth(0)).toContainText(DE_SETTINGS.apiKeys.requests.reasons.missing_scope);
      await expect(entries.nth(1)).toContainText(`${DE_SETTINGS.apiKeys.requests.outcomes.EXECUTED} · HTTP 200`);
      expect(requested).toContain("/api/tenant-api-keys/key-warehouse-bi/requests");
      expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false);
      expect(flowErrors).toEqual([]);

      await testInfo.attach(`api-key-requests-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });
  }

  test("shows an empty state for a key without requests", async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page);
    await mockSettingsBootstrap(page);
    await mockApiKeys(page, [seededKey]);
    await page.route(/\/api\/tenant-api-keys\/[^/]+\/requests/, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: [], total: 0, page: 1, pageSize: 10 }),
      });
    });

    await new AutoCorePage(page, DE_SETTINGS.page.title).navigate("/settings/api-keys");
    await rowFor(page, "Warehouse BI").getByRole("button", { name: DE_SETTINGS.apiKeys.requestsButton }).click();
    const dialog = page.getByRole("dialog", { name: "Zugriffe: Warehouse BI" });
    await expect(dialog.getByText(DE_SETTINGS.apiKeys.requests.empty)).toBeVisible();
    expect(flowErrors).toEqual([]);
    await testInfo.attach("api-key-requests-empty-de-1280", { body: await page.screenshot(), contentType: "image/png" });
  });

  test("shows an error with retry when the request log cannot be loaded", async ({ page }, testInfo) => {
    await mockSettingsBootstrap(page);
    await mockApiKeys(page, [seededKey]);
    await page.route(/\/api\/tenant-api-keys\/[^/]+\/requests/, async (route) => {
      await route.fulfill({
        status: 403,
        contentType: "application/json",
        body: JSON.stringify({ message: "Only tenant owners and admins can manage API keys." }),
      });
    });

    await new AutoCorePage(page, DE_SETTINGS.page.title).navigate("/settings/api-keys");
    await rowFor(page, "Warehouse BI").getByRole("button", { name: DE_SETTINGS.apiKeys.requestsButton }).click();
    const dialog = page.getByRole("dialog", { name: "Zugriffe: Warehouse BI" });
    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(dialog.getByRole("button", { name: DE_SETTINGS.apiKeys.requests.retry })).toBeVisible();
    await testInfo.attach("api-key-requests-error-de-1280", { body: await page.screenshot(), contentType: "image/png" });
  });
});
// burn-in proof
