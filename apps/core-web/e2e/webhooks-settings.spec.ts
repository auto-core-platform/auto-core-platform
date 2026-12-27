import { test, expect, type Page } from "@playwright/test";
import { DE_COMMON, DE_SETTINGS } from "./helpers/de-settings";
import { deErrorCode } from "./helpers/de-errors";
import { clickOutsideExpectPrompt, goBackFromPrompt, pressEscapeExpectPrompt } from "./helpers/one-time-secret";
import { mockSettingsBootstrap } from "./helpers/settings-bootstrap";
import { trackErrors } from "./utils/track-errors";
import { AutoCorePage } from "./pom/AutoCorePage";
import { mockSetupDone } from './utils/tenant-setup-mock';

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
  previousSecretExpiresAt: string | null;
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
  previousSecretExpiresAt: null,
  createdAt: "2026-11-01T08:00:00.000Z",
  createdByEmail: "owner@example.com",
  secretRotatedAt: null,
  revokedAt: null,
  disabledReason: null,
  disabledAt: null,
};

type MockDelivery = {
  id: string;
  eventId: string;
  sequence: string;
  eventType: string;
  status: "PENDING" | "DELIVERED" | "DEAD";
  attempts: number;
  nextAttemptAt: string;
  lastOutcome: string | null;
  lastStatusCode: number | null;
  deadReason: string | null;
  deliveredAt: string | null;
};

const delivery = (n: number, patch: Partial<MockDelivery>): MockDelivery => ({
  id: `aaaaaaaa-0000-4000-8000-00000000000${n}`,
  eventId: `bbbbbbbb-0000-4000-8000-00000000000${n}`,
  sequence: String(100 + n),
  eventType: "appointment.created",
  status: "DELIVERED",
  attempts: 1,
  nextAttemptAt: "2026-12-01T09:00:00.000Z",
  lastOutcome: "DELIVERED",
  lastStatusCode: 200,
  deadReason: null,
  deliveredAt: "2026-12-01T09:00:00.000Z",
  ...patch,
});

const failedDelivery = (n: number): MockDelivery =>
  delivery(n, {
    status: "DEAD",
    attempts: 9,
    lastOutcome: "NETWORK_ERROR",
    lastStatusCode: null,
    deadReason: "RETRY_BUDGET_EXHAUSTED",
    deliveredAt: null,
  });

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

async function mockWebhooks(page: Page, initial: MockEndpoint[], options: { rejectUnknown?: boolean } = {}, initialDeliveries: MockDelivery[] = []) {
  const endpoints = [...initial];
  const deliveries = [...initialDeliveries];
  const replayBodies: unknown[] = [];
  const rotateBodies: unknown[] = [];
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
      const stat = (status: MockDelivery["status"]) => deliveries.filter((row) => row.status === status).length;
      const lastDelivered = deliveries.filter((row) => row.deliveredAt).map((row) => row.deliveredAt as string).sort().pop() ?? null;
      const body = JSON.stringify({
        data: endpoints.map((endpoint) => ({
          ...endpoint,
          lastDeliveredAt: lastDelivered,
          pendingCount: stat("PENDING"),
          deadCount: stat("DEAD"),
        })),
      });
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
    if (path.endsWith("/deliveries") && method === "GET") {
      const status = new URL(request.url()).searchParams.get("status");
      const limit = Number(new URL(request.url()).searchParams.get("limit") ?? 50);
      const rows = deliveries.filter((row) => !status || row.status === status);
      return json(200, { data: rows.slice(0, limit), nextCursor: null });
    }
    if (path.endsWith("/replay") && method === "POST") {
      const body = request.postDataJSON() as { fromSequence: string };
      replayBodies.push(body);
      let requeued = 0;
      for (const row of deliveries) {
        if (row.status === "DEAD" && BigInt(row.sequence) >= BigInt(body.fromSequence)) {
          row.status = "PENDING";
          row.attempts = 0;
          row.deadReason = null;
          requeued += 1;
        }
      }
      return json(200, { created: 0, requeued, alreadyDelivered: 0, nextFromSequence: null });
    }
    const target = endpoints.find((endpoint) => path.includes(endpoint.id));
    if (!target) return json(404, { message: "Not found" });
    if (path.endsWith("/rotate")) {
      const body = request.postDataJSON() as { invalidatePreviousSecret?: boolean };
      rotateBodies.push(body);
      if (target.previousSecretActive && !body.invalidatePreviousSecret) {
        return json(409, { code: "WEBHOOK_SECRET_LIMIT_REACHED", message: "Two signing secrets are already active." });
      }
      target.previousSecretActive = true;
      target.previousSecretExpiresAt = "2026-12-03T13:30:00.000Z";
      return json(201, { ...target, secret: ROTATED_SECRET });
    }
    if (path.endsWith("/revoke")) {
      target.status = "REVOKED";
      target.previousSecretActive = false;
      target.previousSecretExpiresAt = null;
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

  return { calls, listBodies, replayBodies, rotateBodies, endpoints };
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

    test(`OWNER creates a webhook, sees the secret once, rotates and revokes (${viewport.name}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const errors = trackErrors(page);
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
      const prompt = await pressEscapeExpectPrompt(page, secretDialog);
      await testInfo.attach(`webhooks-escape-confirm-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
      await goBackFromPrompt(prompt, secretDialog);
      const outsidePrompt = await clickOutsideExpectPrompt(page, secretDialog);
      await testInfo.attach(`webhooks-outside-click-confirm-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
      await goBackFromPrompt(outsidePrompt, secretDialog);
      await secretDialog.getByRole("button", { name: DE_SETTINGS.oneTimeSecret.done }).click();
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
      await rotatedDialog.getByRole("button", { name: DE_SETTINGS.oneTimeSecret.done }).click();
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
      expect(errors).toEqual([]);
    });
  }

  for (const viewport of [
    { name: "1280", width: 1280, height: 900 },
    { name: "375", width: 375, height: 812 },
  ]) {
    const inGrace: MockEndpoint = { ...seeded, previousSecretActive: true, previousSecretExpiresAt: "2026-12-03T13:30:00.000Z" };
    // 13:30 UTC is 14:30 in Europe/Vienna, the display time zone.
    const activeText = W.rotateActiveDialog.description.replace("{{name}}", seeded.name).replace("{{until}}", "03.12.2026, 14:30");

    test(`rotating inside the grace period names its end and needs confirmation (${viewport.name}px)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await enableFlag(page, "ADMIN", true);
      const { rotateBodies } = await mockWebhooks(page, [inGrace]);
      await openSettings(page, "/settings/webhooks");

      const rotate = page.getByTestId("webhook-row").getByRole("button", { name: W.actions.rotate });
      await rotate.click();
      const dialog = page.getByRole("alertdialog", { name: W.rotateActiveDialog.title });
      await expect(dialog).toContainText(activeText);
      const confirm = dialog.getByRole("button", { name: W.rotateActiveDialog.confirm });
      if (viewport.width < 640) {
        expect((await confirm.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
      await noHorizontalOverflow(page);
      await testInfo.attach(`webhooks-rotate-grace-warning-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });

      // Cancelling sends nothing, so the used secret stays.
      await dialog.getByRole("button", { name: DE_COMMON.actions.cancel }).click();
      await expect(dialog).toBeHidden();
      expect(rotateBodies).toEqual([]);

      await rotate.click();
      await confirm.click();
      await expect(page.getByRole("dialog", { name: W.secretDialog.rotatedTitle })).toBeVisible();
      expect(rotateBodies).toEqual([{ invalidatePreviousSecret: true }]);
      expect(errors).toEqual([]);
      await testInfo.attach(`webhooks-rotate-grace-confirmed-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
    });

    test(`a 409 from a stale list turns the dialog into the warning (${viewport.name}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await enableFlag(page, "ADMIN", true);
      const { rotateBodies, endpoints } = await mockWebhooks(page, [{ ...seeded }]);
      const errors = trackErrors(page, { status: 409, urlSuffix: "/rotate" });
      await openSettings(page, "/settings/webhooks");

      await page.getByTestId("webhook-row").getByRole("button", { name: W.actions.rotate }).click();
      const first = page.getByRole("alertdialog", { name: W.rotateDialog.title });
      await expect(first).toContainText(W.rotateDialog.description.replace("{{name}}", seeded.name));
      await testInfo.attach(`webhooks-rotate-first-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
      // Someone else rotated after this page loaded its list.
      Object.assign(endpoints[0], inGrace);
      await first.getByRole("button", { name: W.rotateDialog.confirm }).click();

      await expect(page.getByRole("alertdialog", { name: W.rotateActiveDialog.title })).toContainText(activeText);
      await expect(page.getByText(deErrorCode("WEBHOOK_SECRET_LIMIT_REACHED"))).toBeVisible();
      expect(rotateBodies).toEqual([{ invalidatePreviousSecret: false }]);
      expect(errors).toEqual([]);
      await testInfo.attach(`webhooks-rotate-stale-409-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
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

  for (const viewport of [
    { name: "1280", width: 1280, height: 900 },
    { name: "375", width: 375, height: 812 },
  ]) {
    test(`without public_api_write the webhooks page explains it instead of redirecting (${viewport.name}px)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await enableFlag(page, "ADMIN", false);
      const { calls } = await mockWebhooks(page, [seeded]);
      await mockSetupDone(page);
      for (const overviewPath of ["/api/legal-entities", "/api/sites"]) {
        await page.route(AutoCorePage.apiRouteMatcher(overviewPath), (route) =>
          route.fulfill({ status: 200, contentType: "application/json", body: "[]" }),
        );
      }
      await openSettings(page, "/settings");
      await expect(page.getByRole("link", { name: DE_SETTINGS.tabs.webhooks })).toBeVisible();
      await page.goto("/settings/webhooks");
      await expect(page).toHaveURL(/\/settings\/webhooks$/);
      const notice = page.getByTestId("webhooks-not-enabled");
      await expect(notice).toContainText(W.notEnabled.title);
      await expect(notice).toContainText(W.notEnabled.message);
      await expect(page.getByTestId("webhook-row")).toHaveCount(0);
      await noHorizontalOverflow(page);
      expect(calls).toHaveLength(0);
      expect(errors).toEqual([]);
      await testInfo.attach(`webhooks-not-enabled-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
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

  for (const viewport of [
    { name: "1280", width: 1280, height: 900 },
    { name: "375", width: 375, height: 812 },
  ]) {
    test(`failed deliveries are visible and can be sent again (${viewport.name}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await enableFlag(page, "ADMIN", true);
      const rows = [delivery(1, {}), failedDelivery(2), failedDelivery(3), delivery(4, { status: "PENDING", attempts: 3, lastOutcome: "HTTP_ERROR", lastStatusCode: 503, deliveredAt: null, nextAttemptAt: "2026-12-08T14:30:00.000Z" })];
      const { replayBodies } = await mockWebhooks(page, [seeded], {}, rows);
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await openSettings(page, "/settings/webhooks");

      const row = page.getByTestId("webhook-row");
      await expect(row.getByTestId("webhook-failed-count")).toHaveText(W.deliveries.failedCount.replace("{{count}}", "2"));
      await expect(row.getByTestId("webhook-pending-count")).toHaveText(W.deliveries.openCount.replace("{{count}}", "1"));
      await expect(row.getByTestId("webhook-last-delivery")).toContainText(W.deliveries.lastDelivered.split("{{")[0]);
      await noHorizontalOverflow(page);
      await testInfo.attach(`webhooks-delivery-summary-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });

      await row.getByRole("button", { name: W.deliveries.toggle }).click();
      const list = row.getByTestId("webhook-deliveries");
      await expect(list.getByTestId("webhook-delivery")).toHaveCount(4);
      await expect(list).toContainText(W.deliveries.outcome.NETWORK_ERROR);
      await expect(list).toContainText(W.deliveries.deadReason.RETRY_BUDGET_EXHAUSTED);
      await expect(list).toContainText("HTTP 503");
      await expect(list).not.toContainText("NETWORK_ERROR");
      await noHorizontalOverflow(page);
      await testInfo.attach(`webhooks-delivery-list-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });

      await list.getByRole("button", { name: W.deliveries.filter.DEAD, exact: true }).click();
      await expect(list.getByTestId("webhook-delivery")).toHaveCount(2);
      if (viewport.width < 640) {
        const box = await list.getByRole("button", { name: W.deliveries.replayAll }).boundingBox();
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      }

      await list.getByRole("button", { name: W.deliveries.replayFrom }).last().click();
      await expect(page.getByText(W.deliveries.replayed_one.replace("{{count}}", "1"), { exact: true })).toBeVisible();
      await expect.poll(() => replayBodies).toEqual([{ fromSequence: "103" }]);
      await expect(row.getByTestId("webhook-failed-count")).toHaveText(W.deliveries.failedCount.replace("{{count}}", "1"));

      await list.getByRole("button", { name: W.deliveries.replayAll }).click();
      await expect.poll(() => replayBodies).toEqual([{ fromSequence: "103" }, { fromSequence: "102" }]);
      await expect(row.getByTestId("webhook-failed-count")).toHaveCount(0);
      await expect(list.getByRole("button", { name: W.deliveries.replayAll })).toHaveCount(0);
      await expect(page.getByText(W.deliveries.replayed_other.replace("{{count}}", "1"))).toHaveCount(0);
      await expect(list.getByTestId("webhook-deliveries-empty")).toBeVisible();
      expect(errors).toEqual([]);
      await testInfo.attach(`webhooks-delivery-replayed-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
    });
  }

  test("shows an empty delivery list and a list error with Retry", async ({ page }, testInfo) => {
    await enableFlag(page, "OWNER", true);
    await mockWebhooks(page, [seeded]);
    await openSettings(page, "/settings/webhooks");
    const row = page.getByTestId("webhook-row");
    await expect(row.getByTestId("webhook-last-delivery")).toHaveText(W.deliveries.noneDelivered);
    await expect(row.getByTestId("webhook-pending-count")).toHaveCount(0);
    await expect(row.getByTestId("webhook-failed-count")).toHaveCount(0);
    await row.getByRole("button", { name: W.deliveries.toggle }).click();
    await expect(row.getByTestId("webhook-deliveries-empty")).toHaveText(W.deliveries.empty);
    await expect(row.getByRole("button", { name: W.deliveries.replayAll })).toHaveCount(0);
    await testInfo.attach("webhooks-delivery-empty-de-1280", { body: await page.screenshot(), contentType: "image/png" });

    await page.route(/\/api\/webhook-endpoints\/[^/]+\/deliveries/, (route) =>
      route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ message: "boom" }) }),
    );
    await row.getByRole("button", { name: W.deliveries.filter.DEAD, exact: true }).click();
    await expect(row.getByRole("button", { name: W.retry })).toBeVisible();
    await testInfo.attach("webhooks-delivery-error-de-1280", { body: await page.screenshot(), contentType: "image/png" });
  });

  const PING_CASES = [
    { key: "network", body: { outcome: "NETWORK_ERROR", statusCode: null, delivered: false }, text: W.ping.outcome.NETWORK_ERROR },
    { key: "401", body: { outcome: "HTTP_ERROR", statusCode: 401, delivered: false }, text: W.ping.outcome.HTTP_401 },
    { key: "404", body: { outcome: "HTTP_ERROR", statusCode: 404, delivered: false }, text: W.ping.outcome.HTTP_404 },
  ];
  for (const viewport of [
    { name: "1280", width: 1280, height: 900 },
    { name: "375", width: 375, height: 812 },
  ]) {
    test(`a failed test ping shows cause, partner status and time next to the button (${viewport.name}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await enableFlag(page, "OWNER", true);
      await mockWebhooks(page, [seeded]);
      const errors = trackErrors(page);
      let pingBody: unknown = PING_CASES[0].body;
      await page.route(/\/api\/webhook-endpoints\/[^/]+\/test-ping$/, (route) =>
        route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(pingBody) }),
      );
      await openSettings(page, "/settings/webhooks");

      const row = page.getByTestId("webhook-row");
      await expect(row.getByTestId("webhook-ping-result")).toHaveCount(0);
      for (const pingCase of PING_CASES) {
        pingBody = pingCase.body;
        await row.getByRole("button", { name: W.actions.testPing }).click();
        const result = row.getByTestId("webhook-ping-result");
        await expect(result).toContainText(pingCase.text);
        await expect(result).toContainText(W.ping.label);
        await expect(result).toContainText(/\d{1,2}:\d{2}/);
        await noHorizontalOverflow(page);
        await result.scrollIntoViewIfNeeded();
        await testInfo.attach(`webhooks-ping-${pingCase.key}-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
      }
      // The last result stays on the row after the toast is gone.
      await expect(page.getByText(W.toast.pingFailed, { exact: true })).toHaveCount(0, { timeout: 15000 });
      await expect(row.getByTestId("webhook-ping-result")).toContainText(W.ping.outcome.HTTP_404);
      await testInfo.attach(`webhooks-ping-persisted-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
      expect(errors).toEqual([]);
    });
  }

  test("a delivered test ping shows the HTTP status on the row", async ({ page }, testInfo) => {
    await enableFlag(page, "OWNER", true);
    await mockWebhooks(page, [seeded]);
    await openSettings(page, "/settings/webhooks");
    const row = page.getByTestId("webhook-row");
    await row.getByRole("button", { name: W.actions.testPing }).click();
    await expect(row.getByTestId("webhook-ping-result")).toContainText(W.ping.outcome.DELIVERED.replace("{{status}}", "200"));
    await testInfo.attach("webhooks-ping-delivered-de-1280", { body: await page.screenshot(), contentType: "image/png" });
  });
});
