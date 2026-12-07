import { test, expect, type Page } from "@playwright/test";
import { DE_SETTINGS } from "./helpers/de-settings";
import { mockSettingsBootstrap } from "./helpers/settings-bootstrap";
import { trackErrors } from "./utils/track-errors";
import { AutoCorePage } from "./pom/AutoCorePage";

/** Webhook endpoints in Settings (AUT-1158): OWNER/ADMIN with public_api_write on; secret shown once. */

type MockEndpoint = {
  id: string;
  name: string;
  url: string;
  eventTypes: string[];
  unknownEventTypes: string[];
  enabled: boolean;
  status: "ACTIVE" | "REVOKED";
  previousSecretActive: boolean;
  createdAt: string;
  createdByEmail: string | null;
  secretRotatedAt: string | null;
  revokedAt: string | null;
  disabledReason: string | null;
  disabledAt: string | null;
};

const NEW_ID = "7c1d2e3f-4a50-4b61-8c72-9d83e4f5a601";
const NEW_SECRET = `whsec_${"b".repeat(40)}`;
const ROTATED_SECRET = `whsec_${"c".repeat(40)}`;
const W = DE_SETTINGS.webhooks;

const seeded: MockEndpoint = {
  id: "11111111-2222-4333-8444-555555555555",
  name: "ERP-Anbindung",
  url: "https://partner.example.com/hooks",
  eventTypes: [],
  unknownEventTypes: [],
  enabled: true,
  status: "ACTIVE",
  previousSecretActive: false,
  createdAt: "2026-11-01T08:00:00.000Z",
  createdByEmail: "owner@example.com",
  secretRotatedAt: null,
  revokedAt: null,
  disabledReason: null,
  disabledAt: null,
};

async function enableFlag(page: Page, role: string, writeEnabled: boolean) {
  await page.addInitScript(
    ([r, enabled]) => {
      window.localStorage.setItem("e2e-active-role", r as string);
      window.localStorage.setItem("e2e-public-api-write-enabled", enabled ? "true" : "false");
    },
    [role, writeEnabled] as const,
  );
}

/** Stateful fake of the webhook endpoint API; records every response body so tests can look for the secret. */
const CATALOG = ["workshop_order.scheduled.v1", "workshop_estimate.decided.v1", "workshop_order.ready.v1"];

async function mockWebhooks(page: Page, initial: MockEndpoint[], options: { rejectUnknown?: boolean } = {}) {
  const endpoints = [...initial];
  // App-shell calls that would otherwise reach the missing dev backend (502) and pollute error tracking.
  for (const shellPath of ["/api/me/sites", "/api/saved-views"]) {
    await page.route(AutoCorePage.apiRouteMatcher(shellPath), (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: "[]" }),
    );
  }
  await page.route(/\/api\/webhook-event-types(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: CATALOG.map((type) => ({ type })) }),
    }),
  );
  const calls: { method: string; path: string }[] = [];
  const listBodies: string[] = [];

  await page.route(/\/api\/webhook-endpoints(\/.*)?(\?.*)?$/, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    calls.push({ method, path });
    const json = (status: number, body: unknown) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (path === "/api/webhook-endpoints" && method === "GET") {
      const body = JSON.stringify({ data: endpoints });
      listBodies.push(body);
      return route.fulfill({ status: 200, contentType: "application/json", body });
    }
    if (path === "/api/webhook-endpoints" && method === "POST") {
      const payload = request.postDataJSON() as { name: string; url: string; eventTypes?: string[] };
      if (options.rejectUnknown && (payload.eventTypes ?? []).some((type) => !CATALOG.includes(type))) {
        return json(400, { code: "WEBHOOK_EVENT_TYPE_UNKNOWN", message: "One or more event types are unknown." });
      }
      const created: MockEndpoint = {
        ...seeded,
        id: NEW_ID,
        name: payload.name,
        url: payload.url,
        eventTypes: payload.eventTypes ?? [],
      };
      endpoints.unshift(created);
      return json(201, { ...created, secret: NEW_SECRET });
    }
    const target = endpoints.find((endpoint) => path.includes(endpoint.id));
    if (!target) return json(404, { message: "Not found" });
    if (path.endsWith("/rotate")) {
      target.previousSecretActive = true;
      return json(201, { ...target, secret: ROTATED_SECRET });
    }
    if (path.endsWith("/revoke")) {
      target.status = "REVOKED";
      target.previousSecretActive = false;
      target.revokedAt = new Date().toISOString();
      return json(200, target);
    }
    if (path.endsWith("/enable")) {
      target.enabled = true;
      target.disabledReason = null;
      target.disabledAt = null;
      return json(200, target);
    }
    return json(200, { delivered: true, outcome: "DELIVERED", statusCode: 200 });
  });

  return { calls, listBodies };
}

async function openSettings(page: Page, path: string) {
  await mockSettingsBootstrap(page);
  await new AutoCorePage(page, DE_SETTINGS.page.title).navigate(path);
}

async function noHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(overflow).toBe(false);
}

test.describe("Blueprint: webhook settings", () => {
  for (const viewport of [
    { name: "1280", width: 1280, height: 900 },
    { name: "375", width: 375, height: 812 },
  ]) {
    test(`flag off hides the webhook manager (${viewport.name}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await enableFlag(page, "ADMIN", false);
      const { calls } = await mockWebhooks(page, [seeded]);
      await openSettings(page, "/settings");

      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.getByRole("link", { name: DE_SETTINGS.tabs.webhooks })).toHaveCount(0);

      await page.goto("/settings/webhooks");
      await expect(page).toHaveURL(/\/settings$/);
      expect(calls).toHaveLength(0);
      await noHorizontalOverflow(page);
      await testInfo.attach(`webhooks-flag-off-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });

    test(`OWNER creates a webhook, sees the secret once, rotates and revokes (${viewport.name}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await enableFlag(page, "OWNER", true);
      const { calls, listBodies } = await mockWebhooks(page, [seeded]);
      const responseTexts: string[] = [];
      page.on("response", async (response) => {
        if (response.url().includes("/api/webhook-endpoints") && response.request().method() === "GET") {
          responseTexts.push(await response.text().catch(() => ""));
        }
      });
      await openSettings(page, "/settings/webhooks");

      const seededRow = page.getByTestId("webhook-row").filter({ hasText: seeded.name });
      await expect(seededRow).toBeVisible();
      await expect(seededRow).toContainText(W.state.enabled);

      await page.getByRole("button", { name: W.createButton }).click();
      const createDialog = page.getByRole("dialog", { name: W.createDialog.title });
      await createDialog.getByRole("button", { name: W.createDialog.submit }).click();
      await expect(createDialog.getByRole("alert")).toHaveText(W.createDialog.nameRequired);
      await createDialog.getByLabel(W.createDialog.name).fill("Neuer Hook");
      await createDialog.getByRole("button", { name: W.createDialog.submit }).click();
      await expect(createDialog.getByRole("alert")).toHaveText(W.createDialog.urlRequired);
      await createDialog.getByLabel(W.createDialog.url, { exact: true }).fill("https://hooks.example.com/in");
      await createDialog.getByRole("button", { name: W.createDialog.submit }).click();

      const secretDialog = page.getByRole("dialog", { name: W.secretDialog.createdTitle });
      await expect(secretDialog).toBeVisible();
      await expect(secretDialog.getByLabel(W.secretDialog.label)).toHaveValue(NEW_SECRET);
      await testInfo.attach(`webhooks-secret-once-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      await noHorizontalOverflow(page);
      await secretDialog.getByRole("button", { name: W.secretDialog.done }).click();
      await expect(secretDialog).toBeHidden();

      // The secret is gone from the page and from every later list response.
      await expect(page.getByText(NEW_SECRET)).toHaveCount(0);
      const createdRow = page.getByTestId("webhook-row").filter({ hasText: "Neuer Hook" });
      await expect(createdRow).toBeVisible();
      expect(listBodies.join("") + responseTexts.join("")).not.toContain(NEW_SECRET);

      // Rotate shows the new secret once.
      await createdRow.getByRole("button", { name: W.actions.rotate }).click();
      await page
        .getByRole("alertdialog", { name: W.rotateDialog.title })
        .getByRole("button", { name: W.rotateDialog.confirm })
        .click();
      const rotatedDialog = page.getByRole("dialog", { name: W.secretDialog.rotatedTitle });
      await expect(rotatedDialog.getByLabel(W.secretDialog.label)).toHaveValue(ROTATED_SECRET);
      await rotatedDialog.getByRole("button", { name: W.secretDialog.done }).click();
      await expect(page.getByText(ROTATED_SECRET)).toHaveCount(0);
      await expect(createdRow.getByText(W.rotationActive)).toBeVisible();
      expect(listBodies.join("") + responseTexts.join("")).not.toContain(ROTATED_SECRET);

      // Revoke: confirm, the row turns revoked and loses its actions.
      await createdRow.getByRole("button", { name: W.actions.revoke }).click();
      await page
        .getByRole("alertdialog", { name: W.revokeDialog.title })
        .getByRole("button", { name: W.revokeDialog.confirm })
        .click();
      await expect(page.getByRole("alertdialog")).toBeHidden();
      await expect(createdRow.getByTestId("webhook-state")).toHaveText(W.state.revoked);
      await expect(createdRow.getByRole("button", { name: W.actions.revoke })).toHaveCount(0);
      expect(calls).toContainEqual({ method: "POST", path: `/api/webhook-endpoints/${NEW_ID}/revoke` });

      // Touch targets on phones.
      if (viewport.width < 640) {
        const box = await page.getByRole("button", { name: W.createButton }).boundingBox();
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
      await noHorizontalOverflow(page);
      await testInfo.attach(`webhooks-revoked-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });
  }

  test("shows an empty state and an error with Retry", async ({ page }, testInfo) => {
    await enableFlag(page, "ADMIN", true);
    await mockWebhooks(page, []);
    await openSettings(page, "/settings/webhooks");
    await expect(page.getByText(W.emptyState)).toBeVisible();
    await testInfo.attach("webhooks-empty-de-1280", { body: await page.screenshot(), contentType: "image/png" });

    await page.unroute(/\/api\/webhook-endpoints(\/.*)?(\?.*)?$/);
    await page.route(/\/api\/webhook-endpoints(\?.*)?$/, (route) =>
      route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ message: "denied" }) }),
    );
    await page.reload();
    await expect(page.getByRole("button", { name: W.retry })).toBeVisible();
    await testInfo.attach("webhooks-error-de-1280", { body: await page.screenshot(), contentType: "image/png" });
  });

  for (const viewport of [
    { name: "1280", width: 1280, height: 900 },
    { name: "375", width: 375, height: 812 },
  ]) {
    test(`events are picked from a catalog, no free text (${viewport.name}px)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await enableFlag(page, "ADMIN", true);
      const { calls } = await mockWebhooks(page, [seeded]);
      const bodies: { eventTypes?: string[] }[] = [];
      page.on("request", (request) => {
        if (request.method() === "POST" && request.url().endsWith("/api/webhook-endpoints")) {
          bodies.push(request.postDataJSON());
        }
      });
      await openSettings(page, "/settings/webhooks");
      await page.getByRole("button", { name: W.createButton }).click();
      const dialog = page.getByRole("dialog", { name: W.createDialog.title });
      const picker = dialog.getByTestId("webhook-event-picker");

      await expect(dialog.getByPlaceholder("appointment.created, …")).toHaveCount(0);
      await expect(picker.getByRole("checkbox", { name: new RegExp(W.allEvents) })).toBeChecked();
      const ready = picker.getByRole("checkbox", { name: new RegExp(W.eventTypes.workshop_order_ready_v1.name) });
      await expect(picker.getByText(W.eventTypes.workshop_order_ready_v1.description)).toBeVisible();
      if (viewport.width < 640) {
        expect((await ready.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(16);
        const row = await picker.locator("div.min-h-11").first().boundingBox();
        expect(row?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
      await ready.click();
      await expect(picker.getByRole("checkbox", { name: new RegExp(W.allEvents) })).not.toBeChecked();
      await noHorizontalOverflow(page);
      await testInfo.attach(`webhooks-event-picker-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });

      await dialog.getByLabel(W.createDialog.name).fill("Nur Fertig");
      await dialog.getByLabel(W.createDialog.url, { exact: true }).fill("https://hooks.example.com/in");
      await dialog.getByRole("button", { name: W.createDialog.submit }).click();
      await expect(page.getByRole("dialog", { name: W.secretDialog.createdTitle })).toBeVisible();
      expect(bodies[0]?.eventTypes).toEqual(["workshop_order.ready.v1"]);
      expect(calls).toContainEqual({ method: "POST", path: "/api/webhook-endpoints" });
      expect(errors).toEqual([]);
    });

    test(`an unknown event type from the API shows its error and a stored one is marked (${viewport.name}px)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await enableFlag(page, "ADMIN", true);
      const stale: MockEndpoint = {
        ...seeded,
        eventTypes: ["apointment.created", "workshop_order.ready.v1"],
        unknownEventTypes: ["apointment.created"],
      };
      await mockWebhooks(page, [stale], { rejectUnknown: true });
      await openSettings(page, "/settings/webhooks");

      const row = page.getByTestId("webhook-row");
      await expect(row.getByTestId("webhook-unknown-event")).toHaveText("apointment.created");
      await expect(row.getByTestId("webhook-unknown-events-note")).toHaveText(W.unknownEvents);
      await noHorizontalOverflow(page);
      await testInfo.attach(`webhooks-unknown-marked-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });

      await page.route(/\/api\/webhook-endpoints$/, async (route) => {
        if (route.request().method() !== "POST") return route.fallback();
        return route.fulfill({
          status: 400,
          contentType: "application/json",
          body: JSON.stringify({ code: "WEBHOOK_EVENT_TYPE_UNKNOWN", message: "One or more event types are unknown." }),
        });
      });
      await page.getByRole("button", { name: W.createButton }).click();
      const dialog = page.getByRole("dialog", { name: W.createDialog.title });
      await dialog.getByLabel(W.createDialog.name).fill("Neu");
      await dialog.getByLabel(W.createDialog.url, { exact: true }).fill("https://hooks.example.com/in");
      await dialog.getByRole("checkbox", { name: new RegExp(W.eventTypes.workshop_order_ready_v1.name) }).click();
      await dialog.getByRole("button", { name: W.createDialog.submit }).click();
      await expect(dialog.getByRole("alert")).toHaveText("Mindestens ein Ereignistyp ist unbekannt.");
      // Only the intended 400 shows up (plus the browser's matching console line); nothing else fails.
      expect(errors.filter((entry) => !entry.startsWith("console: Failed to load resource"))).toEqual([
        expect.stringMatching(/^400: .*\/api\/webhook-endpoints$/),
      ]);
      expect(errors.filter((entry) => entry.startsWith("console:"))).toHaveLength(1);
      await testInfo.attach(`webhooks-unknown-error-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });
  }

  test("a mechanic gets no webhook tab and is sent back to the overview", async ({ page }, testInfo) => {
    await enableFlag(page, "TECH", true);
    const { calls } = await mockWebhooks(page, [seeded]);
    await openSettings(page, "/settings");
    await expect(page.getByRole("link", { name: DE_SETTINGS.tabs.webhooks })).toHaveCount(0);
    await page.goto("/settings/webhooks");
    await expect(page.getByRole("heading", { level: 2, name: "Bürozugang eingeschränkt" })).toBeVisible();
    await expect(page.getByTestId("webhook-row")).toHaveCount(0);
    await expect(page.getByRole("link", { name: DE_SETTINGS.tabs.webhooks })).toHaveCount(0);
    expect(calls).toHaveLength(0);
    await testInfo.attach("webhooks-tech-denied-de-1280", { body: await page.screenshot(), contentType: "image/png" });
  });

  for (const viewport of [
    { name: "1280", width: 1280, height: 900 },
    { name: "375", width: 375, height: 812 },
  ]) {
    test(`an auto-paused webhook shows its reason and can be enabled again (${viewport.name}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await enableFlag(page, "OWNER", true);
      const paused: MockEndpoint = {
        ...seeded,
        enabled: false,
        disabledReason: "REPEATED_FAILURES",
        disabledAt: "2026-12-02T10:00:00.000Z",
      };
      const { calls } = await mockWebhooks(page, [paused]);
      await openSettings(page, "/settings/webhooks");

      const row = page.getByTestId("webhook-row");
      await expect(row.getByTestId("webhook-state")).toHaveText(W.state.disabled);
      await expect(row.getByTestId("webhook-disabled-reason")).toContainText(W.disabledReason.REPEATED_FAILURES);
      const enable = row.getByRole("button", { name: W.actions.enable });
      if (viewport.width < 640) {
        expect((await enable.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
      await noHorizontalOverflow(page);
      await testInfo.attach(`webhooks-paused-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });

      await enable.click();
      await expect(row.getByTestId("webhook-state")).toHaveText(W.state.enabled);
      await expect(row.getByTestId("webhook-disabled-reason")).toHaveCount(0);
      await expect(row.getByRole("button", { name: W.actions.enable })).toHaveCount(0);
      expect(calls).toContainEqual({ method: "POST", path: `/api/webhook-endpoints/${paused.id}/enable` });
      await testInfo.attach(`webhooks-reenabled-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
    });
  }

  test("Cmd+K reaches the webhook settings", async ({ page }, testInfo) => {
    await enableFlag(page, "ADMIN", true);
    await mockWebhooks(page, [seeded]);
    await openSettings(page, "/settings");
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByRole("combobox").first().fill(DE_SETTINGS.tabs.webhooks);
    const entry = page.getByRole("option", { name: new RegExp(DE_SETTINGS.tabs.webhooks) });
    await expect(entry).toBeVisible();
    await testInfo.attach("webhooks-cmdk-de-1280", { body: await page.screenshot(), contentType: "image/png" });
    await entry.click();
    await expect(page).toHaveURL(/\/settings\/webhooks$/);
  });
});
