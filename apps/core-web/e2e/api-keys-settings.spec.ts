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

  await page.route(AutoCorePage.apiRouteMatcher("/api/tenant-api-keys"), async (route) => {
    const method = route.request().method();
    calls.push({ method, path: new URL(route.request().url()).pathname });

    if (method === "POST") {
      const body = route.request().postDataJSON() as { name: string; scopes: string[] };
      const created: MockKey = {
        id: NEW_KEY_ID,
        name: body.name,
        keyPrefix: `acp_live_${NEW_KEY_ID.slice(0, 8)}`,
        scopes: body.scopes,
        status: "ACTIVE",
        createdAt: new Date().toISOString(),
        createdByEmail: "owner@example.com",
        lastUsedAt: null,
        expiresAt: null,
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
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify(key),
    });
  });

  return { calls };
}

test.describe("Blueprint: API keys settings", () => {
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
    await expect(createdRow).toContainText("customers:read");
    await expect(createdRow).toContainText("vehicles:read");
    await expect(page.getByText(NEW_KEY_TOKEN)).toHaveCount(0);

    const created = calls.find((call) => call.method === "POST");
    expect(created?.path).toBe("/api/tenant-api-keys");

    // Revoke: confirm first, then the row turns REVOKED and loses its Revoke action.
    await createdRow.getByRole("button", { name: DE_SETTINGS.apiKeys.revoke }).click();
    const revokeDialog = page.getByRole("alertdialog", { name: DE_SETTINGS.apiKeys.revokeDialog.title });
    await expect(revokeDialog).toBeVisible();
    await revokeDialog.getByRole("button", { name: DE_SETTINGS.apiKeys.revokeDialog.confirm }).click();

    await expect(rowFor(page, "Dashboard feed")).toContainText(DE_STATUS.REVOKED);
    await expect(rowFor(page, "Dashboard feed").getByRole("button", { name: DE_SETTINGS.apiKeys.revoke })).toHaveCount(0);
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
          await expect(rowFor(page, "Termin-Feed")).toContainText("appointments:write");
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
