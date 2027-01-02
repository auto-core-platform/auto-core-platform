import { test, expect, type Page, type TestInfo } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import { createMockCustomer } from "./utils/mock-factories";
import { mockCursorList } from "./utils/cursor-list-mock";
import { trackErrors } from "./utils/track-errors";
import { openContactMore } from './utils/open-contact-more';

/** AUT-3531: removing SELECT options that records still hold. */
const cardDefinition = (overrides: Record<string, unknown> = {}) => ({
  id: "def-card",
  entity: "CUSTOMER",
  key: "kartentyp",
  label: "Kartentyp",
  type: "SELECT",
  options: ["Gold", "Silber"],
  retired_options: null,
  purpose: "Kundenbindung",
  personal_data: false,
  retention_class: "PARENT_OBJECT",
  archived: false,
  searchable: false,
  show_as_column: true,
  sort_order: 0,
  version: 1,
  createdAt: "2026-11-24T00:00:00.000Z",
  updatedAt: "2026-11-24T00:00:00.000Z",
  ...overrides,
});

const retiredDefinition = () => cardDefinition({ options: ["Silber"], retired_options: ["Gold"] });

async function setup(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem("acp:ui-language", "de");
    window.localStorage.setItem("e2e-custom-fields-enabled", "true");
  });
  await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) => route.fulfill({ json: [] }));
  await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), (route) => route.fulfill({ json: { data: [] } }));
}

/** The settings screen with one SELECT field; returns the PATCH bodies it sends. */
async function mockSettings(page: Page, usage: { total: number; values: { value: string; count: number }[] } | null) {
  const patches: unknown[] = [];
  await page.route(AutoCorePage.apiRouteMatcher("/api/custom-fields/definitions"), (route) =>
    route.fulfill({ json: [cardDefinition()] }),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/custom-fields/definitions/def-card/usage"), (route) =>
    usage ? route.fulfill({ json: usage }) : route.fulfill({ status: 500, json: { statusCode: 500, message: "boom" } }),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/custom-fields/definitions/def-card"), (route) => {
    const patch = route.request().postDataJSON();
    patches.push(patch);
    return route.fulfill({ json: cardDefinition(patch) });
  });
  return patches;
}

async function removeGold(page: Page) {
  await new AutoCorePage(page, "").navigate("/settings/custom-fields");
  await page.locator("#main-content").getByRole("button", { name: "Bearbeiten" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Auswahloptionen (eine pro Zeile)").fill("Silber");
  await dialog.getByRole("button", { name: "Speichern" }).click();
  return dialog;
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: "image/png" });
}

const twelveGold = { total: 12, values: [{ value: "Gold", count: 12 }] };

for (const viewport of [
  { width: 1280, height: 900 },
  { width: 375, height: 812 },
]) {
  const suffix = `de-${viewport.width}`;

  test.describe(`Custom field option removal at ${viewport.width}px (AUT-3531)`, () => {
    test.use({ viewport });

    test("WHEN a used option is removed THEN the count is named and keep or convert is offered", async ({ page }, testInfo) => {
      await setup(page);
      const errors = trackErrors(page);
      const patches = await mockSettings(page, twelveGold);

      const dialog = await removeGold(page);
      const question = dialog.getByTestId("option-removal-question");
      await expect(question.getByText("12 Kunden haben „Gold“.")).toBeVisible();
      const choice = question.getByRole("combobox", { name: "Vorhandene Werte „Gold“" });
      await expect(choice).toHaveValue("");
      expect((await choice.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      expect(patches).toHaveLength(0);
      await question.scrollIntoViewIfNeeded();
      await attach(page, testInfo, `custom-field-option-removal-question-${suffix}`);

      await choice.selectOption("Silber");
      await attach(page, testInfo, `custom-field-option-removal-convert-${suffix}`);
      await dialog.getByRole("button", { name: "Speichern" }).click();

      await expect(dialog).toBeHidden();
      expect(patches).toEqual([
        expect.objectContaining({ options: ["Silber"], option_replacements: [{ from: "Gold", to: "Silber" }] }),
      ]);
      expect(errors).toEqual([]);
    });

    test("WHEN nobody uses the removed option THEN it is saved without a question", async ({ page }, testInfo) => {
      await setup(page);
      const errors = trackErrors(page);
      const patches = await mockSettings(page, { total: 0, values: [] });

      const dialog = await removeGold(page);

      await expect(dialog).toBeHidden();
      await expect(page.getByText("Eigenes Feld aktualisiert.")).toBeVisible();
      expect(patches).toHaveLength(1);
      await attach(page, testInfo, `custom-field-option-removal-unused-${suffix}`);
      expect(errors).toEqual([]);
    });

    test("WHEN the count cannot be loaded THEN an error is shown and nothing is saved", async ({ page }, testInfo) => {
      await setup(page);
      const patches = await mockSettings(page, null);

      const dialog = await removeGold(page);

      const alert = dialog.getByRole("alert");
      await expect(alert).toBeVisible();
      expect(patches).toHaveLength(0);
      await alert.scrollIntoViewIfNeeded();
      await attach(page, testInfo, `custom-field-option-removal-error-${suffix}`);
    });

    test("WHEN a field is archived THEN the number of affected values is named first", async ({ page }, testInfo) => {
      await setup(page);
      const errors = trackErrors(page);
      const patches = await mockSettings(page, twelveGold);

      await new AutoCorePage(page, "").navigate("/settings/custom-fields");
      await page.locator("#main-content").getByRole("button", { name: "Archivieren" }).click();
      const dialog = page.getByRole("alertdialog");
      await expect(dialog.getByText("12 Kunden haben einen Wert. Er wird ausgeblendet, nicht gelöscht.")).toBeVisible();
      const confirm = dialog.getByRole("button", { name: "Archivieren" });
      await expect(confirm).toBeEnabled();
      expect(patches).toHaveLength(0);
      await attach(page, testInfo, `custom-field-archive-count-${suffix}`);

      await confirm.click();
      await expect.poll(() => patches).toEqual([{ archived: true, version: 1 }]);
      expect(errors).toEqual([]);
    });

    test("WHEN a record holds a removed option THEN the file shows it and other fields still save", async ({ page }, testInfo) => {
      await setup(page);
      const errors = trackErrors(page);
      await page.route(AutoCorePage.apiRouteMatcher("/api/custom-fields/definitions"), (route) =>
        route.fulfill({
          json: [
            retiredDefinition(),
            cardDefinition({ id: "def-note", key: "notiz", label: "Notiz", type: "TEXT", options: null, sort_order: 1 }),
          ],
        }),
      );
      let saved: unknown;
      await page.route(AutoCorePage.apiRouteMatcher("/api/customers/cust-1"), (route) => {
        if (route.request().method() === "PATCH") {
          saved = route.request().postDataJSON();
          return route.fulfill({ json: { id: "cust-1" } });
        }
        return route.fulfill({
          json: {
            id: "cust-1", type: "PRIVATE", first_name: "Erika", last_name: "Musterfrau", legacy_ids: [], vehicles: [], vehicle_parties: [],
            sales_orders: [], workshop_orders: [], invoices: [],
            workshop_orders_meta: { page: 1, pageSize: 5, totalCount: 0, pageCount: 1, hasMore: false },
            invoices_meta: { page: 1, pageSize: 5, totalCount: 0, pageCount: 1, hasMore: false },
            block_level: "NONE", custom_fields: { kartentyp: "Gold" },
          },
        });
      });

      await page.goto("/customers/cust-1");
      await openContactMore(page);
      const section = page.getByTestId("custom-fields-section-customer");
      const select = section.getByRole("combobox", { name: "Kartentyp" });
      await expect(select).toHaveText("Gold (nicht mehr wählbar)");
      await section.getByRole("button", { name: "Nicht angegeben" }).click();
      const note = section.getByRole("textbox", { name: "Notiz" });
      await note.fill("Stammkunde");
      await note.press("Enter");
      await expect.poll(() => saved).toMatchObject({ custom_fields: { notiz: "Stammkunde" } });
      await select.evaluate((element) => element.scrollIntoView({ block: "center" }));
      await attach(page, testInfo, `custom-field-retired-value-file-${suffix}`);
      // Other panels of the file have no backend here; only this flow's requests count.
      expect(errors.filter((error) => /custom-fields|customers\/cust-1(\?|$)|^pageerror/.test(error))).toEqual([]);
    });

    test("WHEN a record holds a removed option THEN list, filter and export keep it", async ({ page }, testInfo) => {
      await setup(page);
      const errors = trackErrors(page);
      await page.route(AutoCorePage.apiRouteMatcher("/api/custom-fields/definitions"), (route) =>
        route.fulfill({ json: [retiredDefinition()] }),
      );
      const requests = await mockCursorList(page, {
        path: "/api/customers",
        rows: [{ ...createMockCustomer({ id: "cust-1" }), custom_fields: { kartentyp: "Gold" } }],
      });

      await new AutoCorePage(page, "").navigate("/customers");
      const main = page.locator("#main-content");
      await expect(main.getByText("Gold", { exact: true }).first()).toBeVisible();
      await attach(page, testInfo, `custom-field-retired-value-list-${suffix}`);

      await main.getByRole("button", { name: "Eigene Felder" }).click();
      const retired = page.getByRole("checkbox", { name: "Gold (nicht mehr wählbar)" });
      await retired.check();
      await attach(page, testInfo, `custom-field-retired-value-filter-${suffix}`);
      await page.getByRole("button", { name: "Anwenden" }).click();
      await expect
        .poll(() => requests.list.some((url) => url.searchParams.getAll("cf.kartentyp[in]").includes("Gold")))
        .toBe(true);

      if (viewport.width >= 768) {
        const downloading = page.waitForEvent("download");
        await page.getByRole("button", { name: "CSV exportieren" }).click();
        const stream = await (await downloading).createReadStream();
        const chunks: Buffer[] = [];
        for await (const chunk of stream) chunks.push(chunk as Buffer);
        const csv = Buffer.concat(chunks).toString("utf8");
        expect(csv).toContain("Kartentyp");
        expect(csv).toContain("Gold");
      }
      expect(errors).toEqual([]);
    });
  });
}
