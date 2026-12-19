import { test, expect, type Locator, type Page, type TestInfo } from "@playwright/test";
import { DE_SETTINGS } from "./helpers/de-settings";
import { mockSettingsBootstrap } from "./helpers/settings-bootstrap";
import { AutoCorePage } from "./pom/AutoCorePage";
import { trackErrors } from "./utils/track-errors";

/**
 * AUT-2732: Settings → autosign → Datenschutzerklärung. Admins upload a fillable PDF per company and customer type,
 * describe its fields in the manifest, see the check result (pre-ticked consent fails with the field name), publish
 * (the previous version is retired) and retire. A published version offers no edit. The API contract (409 on change,
 * 403 for SALES, tenant isolation, trigger) is asserted in privacy-declaration-templates.e2e-spec.ts.
 */

const S = DE_SETTINGS.autosign;
const P = S.privacy;
const ENTITY_ID = "11111111-1111-4111-8111-111111111111";
const CONSENT_FIELD = "consent_email";
const SHA = "a".repeat(64);
const VIEWPORTS = [
  { name: "1280", width: 1280, height: 900 },
  { name: "375", width: 375, height: 812 },
] as const;

type Version = Record<string, unknown> & { id: string; status: string; versionNumber: number };

const json = (route: Parameters<Parameters<Page["route"]>[1]>[0], status: number, body: unknown) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

const fields = (checked: boolean) => [
  { name: "ACP~RequestId", type: "TEXT", checked: false, hidden: true },
  { name: CONSENT_FIELD, type: "CHECKBOX", checked, hidden: false },
];

const published: Version = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
  templateId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
  versionNumber: 1,
  status: "PUBLISHED",
  requiresResign: false,
  noticeTextVersion: "2026-06",
  consentTextVersion: "2026-06",
  pdfFileName: "dse-privat.pdf",
  pdfSizeBytes: 1200,
  pdfSha256: "c".repeat(64),
  fieldManifest: [],
  check: null,
  publishedAt: "2026-12-01T09:00:00.000Z",
  retiredAt: null,
  createdAt: "2026-12-01T08:00:00.000Z",
};

/** Stateful fake of the privacy declaration API, including the publish check (pre-ticked consent fails). */
async function mockPrivacy(page: Page, initial: Version[]) {
  const versions = structuredClone(initial);
  let preselected = false;
  const template = () => ({
    id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
    legalEntityId: ENTITY_ID,
    legalEntityName: "Autohaus Nord GmbH",
    customerType: "PRIVATE",
    versions: [...versions].sort((a, b) => b.versionNumber - a.versionNumber),
  });
  const recheck = (version: Version) => {
    const manifest = version.fieldManifest as Array<{ kind: string }>;
    const issues = preselected && manifest.some((entry) => entry.kind === "CONSENT") ? [{ rule: "CHECKBOX_PRESELECTED", field: CONSENT_FIELD, message: "ticked" }] : [];
    version.check = { ok: issues.length === 0, checkedAt: "2026-12-18T10:00:00.000Z", issues, fields: fields(preselected) };
  };
  await page.route(/\/api\/settings\/privacy-declaration-templates(\/.*)?(\?.*)?$/, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/settings/privacy-declaration-templates", "");
    const method = request.method();
    if (method === "GET" && path === "") return json(route, 200, { data: versions.length ? [template()] : [] });
    if (method === "POST" && path === "/versions") {
      preselected = (request.postData() ?? "").includes("preselected");
      const created: Version = { ...published, id: `dddddddd-dddd-4ddd-8ddd-ddddddddddd${versions.length + 1}`, versionNumber: versions.length + 1, status: "DRAFT", publishedAt: null, pdfSha256: SHA, noticeTextVersion: "2026-12", consentTextVersion: "2026-12" };
      recheck(created);
      versions.push(created);
      return json(route, 201, created);
    }
    const target = versions.find((item) => path.startsWith(`/versions/${item.id}`));
    if (!target) return json(route, 404, { message: "not mocked" });
    if (method === "PATCH") {
      Object.assign(target, request.postDataJSON() as Record<string, unknown>);
      recheck(target);
      return json(route, 200, target);
    }
    if (path.endsWith("/validate")) {
      recheck(target);
      return json(route, 200, target);
    }
    if (path.endsWith("/publish")) {
      recheck(target);
      if (!(target.check as { ok: boolean }).ok) return json(route, 422, { statusCode: 422, code: "PRIVACY_TEMPLATE_INVALID", message: "Field consent_email: ticked" });
      versions.filter((item) => item.status === "PUBLISHED").forEach((item) => Object.assign(item, { status: "RETIRED", retiredAt: "2026-12-18T10:05:00.000Z" }));
      Object.assign(target, { status: "PUBLISHED", publishedAt: "2026-12-18T10:05:00.000Z" });
      return json(route, 200, target);
    }
    if (path.endsWith("/retire")) {
      Object.assign(target, { status: "RETIRED", retiredAt: "2026-12-18T10:10:00.000Z" });
      return json(route, 200, target);
    }
    return json(route, 404, { message: "not mocked" });
  });
}

async function mockConnections(page: Page) {
  await page.route(/\/api\/settings\/integrations\/autosign\/connections(\?.*)?$/, (route) =>
    json(route, 200, {
      data: [
        {
          id: "33333333-3333-4333-8333-333333333333", legalEntityId: ENTITY_ID, legalEntityName: "Autohaus Nord GmbH", siteIds: [], baseUrl: "https://sign.autohaus-nord.example", apiUserId: "acp", apiKeyStored: true,
          apiKeyChangedAt: "2026-12-18T09:00:00.000Z", enabled: false, enabledKinds: ["CUSTOMER_PRIVACY_DECLARATION"], defaultClientIdBySite: {}, initiatorName: null, initiatorAddress: null, avvConfirmedAt: null, avvConfirmedByEmail: null,
          lastSyncAt: null, lastSyncOutcome: null, pausedAt: null, pausedReason: null, retiredAt: null, createdAt: "2026-12-18T08:00:00.000Z",
        },
      ],
    }),
  );
  await page.route(/\/api\/settings\/integrations\/autosign\/connections\/[^/]+\/failed-requests(\?.*)?$/, (route) =>
    json(route, 200, { data: [] }),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/legal-entities"), (route) =>
    json(route, 200, [{ id: ENTITY_ID, tenant_id: "t1", name: "Autohaus Nord GmbH", country_iso: "AT", is_active: true }]),
  );
}

async function openAutosign(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) => json(route, 200, []));
  await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), (route) => json(route, 200, []));
  await mockSettingsBootstrap(page);
  await new AutoCorePage(page, DE_SETTINGS.page.title).navigate("/settings/autosign");
  await expect(page.getByRole("heading", { name: P.heading })).toBeVisible();
}

async function attachShot(page: Page, testInfo: TestInfo, name: string, evidence?: Locator) {
  await evidence?.evaluate((node) => node.scrollIntoView({ block: "center" }));
  await testInfo.attach(name, { body: await page.screenshot(), contentType: "image/png" });
}

const overflows = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
const pdf = (name: string) => ({ name, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\n%fixture") });

async function uploadDraft(page: Page, fileName: string) {
  await page.getByRole("button", { name: P.actions.upload, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: P.uploadDialog.title });
  await expect(dialog.getByRole("button", { name: P.uploadDialog.submit })).toBeDisabled();
  // One company: it is preselected, the first missing value is the file.
  await expect(dialog.getByTestId("disabled-reason")).toHaveText(P.disabled.upload.file);
  await dialog.getByLabel(P.fields.file).setInputFiles(pdf(fileName));
  await dialog.getByLabel(P.fields.noticeVersion).fill("2026-12");
  await dialog.getByLabel(P.fields.consentVersion).fill("2026-12");
  await expect(dialog.getByTestId("disabled-reason")).toHaveCount(0);
  await dialog.getByRole("button", { name: P.uploadDialog.submit }).click();
  await expect(dialog).toBeHidden();
}

async function describeConsent(page: Page) {
  await page.getByRole("button", { name: P.actions.editManifest }).click();
  const dialog = page.getByRole("dialog", { name: P.manifestDialog.title });
  await expect(dialog.getByRole("button", { name: P.manifestDialog.save })).toBeEnabled();
  const row = dialog.getByTestId("privacy-manifest-row").filter({ hasText: CONSENT_FIELD });
  await row.getByRole("combobox", { name: P.fields.kind }).click();
  await page.getByRole("option", { name: P.kinds.CONSENT, exact: true }).click();
  await expect(dialog.getByTestId("disabled-reason")).toHaveText(P.disabled.manifest.purpose);
  await row.getByRole("combobox", { name: new RegExp(P.fields.purpose) }).click();
  await page.getByRole("option", { name: P.purposes.ORDER_COMMUNICATION }).click();
  await expect(dialog.getByTestId("disabled-reason")).toHaveText(P.disabled.manifest.channel);
  await row.getByRole("combobox", { name: new RegExp(P.fields.channel) }).click();
  await page.getByRole("option", { name: P.channels.EMAIL }).click();
  await row.getByLabel(P.fields.textSnapshot).fill("Ich willige in E-Mails ein.");
  await dialog.getByLabel(P.fields.requiresResign).click();
  await dialog.getByRole("button", { name: P.manifestDialog.save }).click();
  await expect(dialog).toBeHidden();
}

for (const viewport of VIEWPORTS) {
  test.describe(`AUT-2732: privacy declaration at ${viewport.width}px`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("WHEN a PDF with a pre-ticked consent is checked THEN the issue names the field and Veröffentlichen stays disabled with the reason", async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await mockConnections(page);
      await mockPrivacy(page, []);
      await openAutosign(page);
      await expect(page.getByText(P.emptyType).first()).toBeVisible();
      await attachShot(page, testInfo, `privacy-empty-de-${viewport.name}`, page.getByRole("button", { name: P.actions.upload, exact: true }));

      await uploadDraft(page, "dse-preselected.pdf");
      await describeConsent(page);
      const issues = page.getByTestId("privacy-check-issues");
      await expect(issues).toContainText(CONSENT_FIELD);
      await expect(issues).toContainText(P.rules.CHECKBOX_PRESELECTED);
      const publish = page.getByRole("button", { name: P.actions.publish, exact: true });
      await expect(publish).toBeDisabled();
      await expect(page.getByTestId("privacy-version").getByTestId("disabled-reason")).toHaveText(P.disabled.checkFailed);
      await expect(publish).toHaveAttribute("aria-describedby", /privacy-publish-reason-/);
      if (viewport.width < 768) expect(await overflows(page)).toBe(false);
      await attachShot(page, testInfo, `privacy-preselected-consent-fails-de-${viewport.name}`, issues);
      expect(errors).toEqual([]);
    });

    test("WHEN a checked draft is published THEN it is Veröffentlicht, the previous version is Ausgemustert and the draft loses its edit actions", async ({ page }, testInfo) => {
      await mockConnections(page);
      await mockPrivacy(page, [published]);
      await openAutosign(page);
      await expect(page.getByTestId("privacy-version")).toHaveCount(1);
      await expect(page.getByRole("button", { name: P.actions.editManifest })).toHaveCount(0);
      await expect(page.getByTestId("privacy-version").getByRole("button", { name: P.actions.retire, exact: true })).toBeVisible();

      await uploadDraft(page, "dse-good.pdf");
      await describeConsent(page);
      await expect(page.getByText(P.check.ok)).toBeVisible();
      await attachShot(page, testInfo, `privacy-draft-check-passed-de-${viewport.name}`, page.getByText(P.check.ok));

      await page.getByRole("button", { name: P.actions.publish, exact: true }).click();
      await page.getByRole("alertdialog", { name: P.publishDialog.title }).getByRole("button", { name: P.publishDialog.confirm }).click();
      const cards = page.getByTestId("privacy-version");
      await expect(cards.nth(0)).toContainText(P.status.PUBLISHED);
      await expect(cards.nth(1)).toContainText(P.status.RETIRED);
      await expect(page.getByRole("button", { name: P.actions.editManifest })).toHaveCount(0);
      await expect(page.getByRole("button", { name: P.actions.validate })).toHaveCount(0);
      await attachShot(page, testInfo, `privacy-published-previous-retired-de-${viewport.name}`, cards.nth(0));
    });

    test("WHEN the published version is retired THEN it shows Ausgemustert and offers no action", async ({ page }, testInfo) => {
      await mockConnections(page);
      await mockPrivacy(page, [published]);
      await openAutosign(page);
      await page.getByTestId("privacy-version").getByRole("button", { name: P.actions.retire, exact: true }).click();
      await page.getByRole("alertdialog", { name: P.retireDialog.title }).getByRole("button", { name: P.retireDialog.confirm }).click();
      await expect(page.getByTestId("privacy-version")).toContainText(P.status.RETIRED);
      await expect(page.getByTestId("privacy-version").getByRole("button", { name: P.actions.retire, exact: true })).toHaveCount(0);
      await attachShot(page, testInfo, `privacy-retired-de-${viewport.name}`, page.getByTestId("privacy-version"));
    });

    test("WHEN the member opens Strg+K on the autosign page THEN the upload action is offered and opens the dialog", async ({ page }, testInfo) => {
      await mockConnections(page);
      await mockPrivacy(page, []);
      await openAutosign(page);
      await page.keyboard.press("ControlOrMeta+k");
      const entry = page.getByRole("option", { name: P.actions.uploadPalette, exact: true });
      await expect(entry).toBeVisible();
      await testInfo.attach(`privacy-palette-upload-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
      await entry.click();
      await expect(page.getByRole("dialog", { name: P.uploadDialog.title })).toBeVisible();
    });

    test("WHEN the page opens THEN the hint names the immutable version and the hidden control fields", async ({ page }, testInfo) => {
      await mockConnections(page);
      await mockPrivacy(page, [published]);
      await openAutosign(page);
      await page.getByRole("button", { name: P.infoLabel }).click();
      await expect(page.getByText(P.infoImmutable)).toBeVisible();
      await expect(page.getByText(P.infoControl)).toBeVisible();
      await testInfo.attach(`privacy-info-hint-de-${viewport.name}`, { body: await page.screenshot(), contentType: "image/png" });
    });
  });
}

test("privacy declaration at 375px: no horizontal overflow and 44px targets", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await mockConnections(page);
  await mockPrivacy(page, [published]);
  await openAutosign(page);
  const small = await page
    .getByTestId("privacy-version")
    .locator("button:visible")
    .evaluateAll((nodes) => nodes.filter((node) => node.getBoundingClientRect().height < 43.5).map((node) => node.textContent?.trim()));
  expect(await overflows(page)).toBe(false);
  expect(small).toEqual([]);
  await attachShot(page, testInfo, "privacy-targets-44px-de-375", page.getByTestId("privacy-version"));
});
