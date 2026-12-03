import { test, expect, type Page, type TestInfo } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import { createMockFinanceSettings, createMockListResponse } from "./utils/mock-factories";

async function mockSettingsBootstrap(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher("/api/finance/settings"), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(createMockFinanceSettings()),
    });
  });
  await page.route(AutoCorePage.apiRouteMatcher("/api/finance/revenue-groups"), async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
  });
  await page.route(AutoCorePage.apiRouteMatcher("/api/brands"), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(createMockListResponse([])),
    });
  });
  await page.route(AutoCorePage.apiRouteMatcher("/api/inventory/locations/tree"), async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
  });
}

test.describe("Custom fields (AUT-1043)", () => {
  test("flag OFF hides Eigene Felder in Settings and custom section in customer file", async ({ page }, testInfo) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("e2e-custom-fields-enabled", "false");
    });
    await mockSettingsBootstrap(page);
    await page.route(AutoCorePage.apiRouteMatcher("/api/customers/cust-1"), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: "cust-1",
          type: "PRIVATE",
          first_name: "Erika",
          last_name: "Musterfrau",
          legacy_ids: [],
          vehicles: [],
          vehicle_parties: [],
          sales_orders: [],
          workshop_orders: [],
          invoices: [],
          workshop_orders_meta: { page: 1, pageSize: 5, totalCount: 0, pageCount: 1, hasMore: false },
          invoices_meta: { page: 1, pageSize: 5, totalCount: 0, pageCount: 1, hasMore: false },
          block_level: "NONE",
        }),
      });
    });

    await page.goto("/settings");
    await expect(page.locator('a[href="/settings/finance"]')).toBeVisible();
    await page.locator('a[href="/settings/team"]').scrollIntoViewIfNeeded();
    await expect(page.locator('a[href="/settings/data-import"]')).toBeVisible();
    await expect(page.locator('a[href="/settings/custom-fields"]')).toHaveCount(0);
    await testInfo.attach("custom-fields-flag-off-settings-de", {
      body: await page.screenshot(),
      contentType: "image/png",
    });

    await page.goto("/customers/cust-1");
    await expect(page.getByRole("heading", { name: "Erika Musterfrau" })).toBeVisible();
    await expect(page.getByTestId("custom-fields-section-customer")).toHaveCount(0);
    await testInfo.attach("custom-fields-flag-off-customer-de", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });

  test("flag ON shows Eigene Felder in Settings at desktop and 375px", async ({ page }, testInfo) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("e2e-custom-fields-enabled", "true");
    });
    await mockSettingsBootstrap(page);

    const defs = [
      {
        id: "def-1",
        entity: "CUSTOMER",
        key: "flottennummer",
        label: "Flottennummer",
        type: "TEXT",
        options: null,
        purpose: "Flottenabrechnung",
        personal_data: true,
        retention_class: "PARENT_OBJECT",
        archived: false,
        sort_order: 0,
        createdAt: "2026-11-24T00:00:00.000Z",
        updatedAt: "2026-11-24T00:00:00.000Z",
      },
    ];

    await page.route(AutoCorePage.apiRouteMatcher("/api/custom-fields/definitions"), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(defs),
      });
    });

    await page.goto("/settings/custom-fields");
    await expect(page.getByText("Flottennummer", { exact: true })).toBeVisible();
    await expect(page.getByText(/Verantwortlicher für diese Felder/i)).toHaveCount(0);

    await testInfo.attach("custom-fields-settings-de", {
      body: await page.screenshot(),
      contentType: "image/png",
    });

    await page.setViewportSize({ width: 375, height: 812 });
    await expect(page.getByText("Flottennummer", { exact: true })).toBeVisible();
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(hasOverflow).toBe(false);

    await testInfo.attach("custom-fields-settings-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });

  test("customer file renders custom fields and saves inline edit", async ({ page }, testInfo) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("e2e-custom-fields-enabled", "true");
    });

    let currentCustomFields: Record<string, unknown> = { flottennummer: "FL-10" };

    await page.route(AutoCorePage.apiRouteMatcher("/api/custom-fields/definitions"), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([
          {
            id: "def-1",
            entity: "CUSTOMER",
            key: "flottennummer",
            label: "Flottennummer",
            type: "TEXT",
            options: null,
            purpose: "Flottenabrechnung",
            personal_data: true,
            retention_class: "PARENT_OBJECT",
            archived: false,
            sort_order: 0,
            createdAt: "2026-11-24T00:00:00.000Z",
            updatedAt: "2026-11-24T00:00:00.000Z",
          },
        ]),
      });
    });

    await page.route(AutoCorePage.apiRouteMatcher("/api/customers/cust-1"), async (route) => {
      if (route.request().method() === "PATCH") {
        const body = route.request().postDataJSON() as { custom_fields?: Record<string, unknown> };
        currentCustomFields = { ...currentCustomFields, ...(body.custom_fields ?? {}) };
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: "cust-1",
          type: "PRIVATE",
          first_name: "Erika",
          last_name: "Musterfrau",
          legacy_ids: [],
          vehicles: [],
          vehicle_parties: [],
          sales_orders: [],
          workshop_orders: [],
          invoices: [],
          workshop_orders_meta: { page: 1, pageSize: 5, totalCount: 0, pageCount: 1, hasMore: false },
          invoices_meta: { page: 1, pageSize: 5, totalCount: 0, pageCount: 1, hasMore: false },
          block_level: "NONE",
          custom_fields: currentCustomFields,
        }),
      });
    });

    await page.goto("/customers/cust-1");
    await expect(page.getByTestId("custom-fields-section-customer")).toBeVisible();
    await page.getByRole("button", { name: "FL-10" }).click();
    const input = page.getByRole("textbox", { name: "Flottennummer" });
    await input.fill("FL-42");
    await input.press("Enter");

    await expect(page.getByText("FL-42")).toBeVisible();
    await testInfo.attach("custom-fields-customer-inline-edit-de", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });

  test("vehicle file renders vehicle custom fields section", async ({ page }, testInfo) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("e2e-custom-fields-enabled", "true");
    });

    await page.route(AutoCorePage.apiRouteMatcher("/api/custom-fields/definitions"), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([
          {
            id: "def-v1",
            entity: "VEHICLE",
            key: "stellplatz",
            label: "Stellplatz",
            type: "TEXT",
            options: null,
            purpose: "Werkstattsteuerung",
            personal_data: true,
            retention_class: "PARENT_OBJECT",
            archived: false,
            sort_order: 0,
            createdAt: "2026-11-24T00:00:00.000Z",
            updatedAt: "2026-11-24T00:00:00.000Z",
          },
        ]),
      });
    });

    await page.route(AutoCorePage.apiRouteMatcher("/api/vehicles/veh-1"), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: "veh-1",
          make: "VW",
          model: "Golf",
          year: 2023,
          plate: "W-1043CF",
          legacy_ids: [],
          parties: [],
          open_due_dates: [],
          custom_fields: { stellplatz: "B4" },
        }),
      });
    });

    await page.goto("/vehicles/veh-1");
    const section = page.getByTestId("custom-fields-section-vehicle");
    await expect(section).toBeVisible();
    await expect(page.getByText("B4")).toBeVisible();
    await section.scrollIntoViewIfNeeded();
    await testInfo.attach("custom-fields-vehicle-de", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });

  test("archived definition is hidden in customer file while active field remains visible", async ({ page }, testInfo) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("e2e-custom-fields-enabled", "true");
    });

    const allDefs = [
      {
        id: "def-1",
        entity: "CUSTOMER",
        key: "flottennummer",
        label: "Flottennummer",
        type: "TEXT",
        options: null,
        purpose: "Flottenabrechnung",
        personal_data: true,
        retention_class: "PARENT_OBJECT",
        archived: true,
        sort_order: 0,
        createdAt: "2026-11-24T00:00:00.000Z",
        updatedAt: "2026-11-24T00:00:00.000Z",
      },
      {
        id: "def-2",
        entity: "CUSTOMER",
        key: "ansprechpartner",
        label: "Ansprechpartner",
        type: "TEXT",
        options: null,
        purpose: "Kundenbetreuung",
        personal_data: true,
        retention_class: "PARENT_OBJECT",
        archived: false,
        sort_order: 1,
        createdAt: "2026-11-24T00:00:00.000Z",
        updatedAt: "2026-11-24T00:00:00.000Z",
      },
    ];

    await page.route(AutoCorePage.apiRouteMatcher("/api/custom-fields/definitions"), async (route) => {
      const url = new URL(route.request().url());
      const includeArchived = url.searchParams.get("includeArchived") === "true";
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(includeArchived ? allDefs : allDefs.filter((d) => !d.archived)),
      });
    });

    await page.route(AutoCorePage.apiRouteMatcher("/api/customers/cust-1"), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: "cust-1",
          type: "PRIVATE",
          first_name: "Erika",
          last_name: "Musterfrau",
          legacy_ids: [],
          vehicles: [],
          vehicle_parties: [],
          sales_orders: [],
          workshop_orders: [],
          invoices: [],
          workshop_orders_meta: { page: 1, pageSize: 5, totalCount: 0, pageCount: 1, hasMore: false },
          invoices_meta: { page: 1, pageSize: 5, totalCount: 0, pageCount: 1, hasMore: false },
          block_level: "NONE",
          custom_fields: { ansprechpartner: "Hr. Huber" },
        }),
      });
    });

    await page.goto("/customers/cust-1");
    const section = page.getByTestId("custom-fields-section-customer");
    await expect(section).toBeVisible();
    await expect(section.getByText("Ansprechpartner")).toBeVisible();
    await expect(section.getByText("Hr. Huber")).toBeVisible();
    await expect(section.getByText("Flottennummer")).toHaveCount(0);
    await section.scrollIntoViewIfNeeded();

    await testInfo.attach("custom-fields-customer-archived-de", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });
});

// Keep in sync with locales/{de,en}/settings.json (customFields) and common.json (actions.save).
const SELECT_DIALOG_COPY = {
  de: {
    newField: "Eigenes Feld",
    label: "Bezeichnung",
    purpose: "Zweckbindung (Pflichtfeld)",
    type: "Feldtyp",
    selectOption: "Auswahl",
    options: "Auswahloptionen (eine pro Zeile)",
    save: "Speichern",
    optionsRequired: "Für ein Auswahlfeld muss mindestens eine Option angegeben werden.",
    created: "Eigenes Feld angelegt.",
  },
  en: {
    newField: "Custom field",
    label: "Label",
    purpose: "Purpose (required)",
    type: "Field type",
    selectOption: "Select",
    options: "Select options (one per line)",
    save: "Save",
    optionsRequired: "Custom field select options required.",
    created: "Custom field created.",
  },
} as const;

type SelectDialogLanguage = keyof typeof SELECT_DIALOG_COPY;

/** Mirrors the server rule: a SELECT definition without options is rejected with 422. */
async function mockCustomFieldDefinitionsForCreate(page: Page) {
  const defs: Record<string, unknown>[] = [];
  await page.route(AutoCorePage.apiRouteMatcher("/api/custom-fields/definitions"), async (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as {
        label: string;
        purpose: string;
        options?: string[];
      };
      if (!Array.isArray(body.options) || body.options.length === 0) {
        await route.fulfill({
          status: 422,
          contentType: "application/json",
          body: JSON.stringify({
            statusCode: 422,
            code: "CUSTOM_FIELD_SELECT_OPTIONS_REQUIRED",
            message: "SELECT custom fields require at least one option.",
          }),
        });
        return;
      }
      const def = {
        id: "def-new",
        entity: "CUSTOMER",
        key: "flottennummer",
        label: body.label,
        type: "SELECT",
        options: body.options,
        purpose: body.purpose,
        personal_data: true,
        retention_class: "PARENT_OBJECT",
        archived: false,
        sort_order: 0,
        createdAt: "2026-11-30T00:00:00.000Z",
        updatedAt: "2026-11-30T00:00:00.000Z",
      };
      defs.push(def);
      await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify(def) });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(defs) });
  });
}

async function openSelectCreateDialog(page: Page, language: SelectDialogLanguage) {
  const copy = SELECT_DIALOG_COPY[language];
  await page.getByRole("button", { name: copy.newField, exact: true }).click();
  await page.getByLabel(copy.label).fill("Flottennummer");
  await page.getByLabel(copy.purpose).fill("Flottenabrechnung");
  await page.getByRole("combobox", { name: copy.type }).click();
  await page.getByRole("option", { name: copy.selectOption, exact: true }).click();
  await expect(page.getByLabel(copy.options)).toBeVisible();
}

async function attachDialogThenState(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: "image/png" });
  await page.setViewportSize({ width: 375, height: 812 });
  const hasOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(hasOverflow).toBe(false);
  await testInfo.attach(`${name}-375`, { body: await page.screenshot(), contentType: "image/png" });
}

test.describe("Custom field SELECT create validation (AUT-1106)", () => {
  test("empty options show the app alert, not the native required tooltip (de)", async ({ page }, testInfo) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("e2e-custom-fields-enabled", "true");
    });
    await mockSettingsBootstrap(page);
    await mockCustomFieldDefinitionsForCreate(page);

    await page.goto("/settings/custom-fields");
    const copy = SELECT_DIALOG_COPY.de;
    await openSelectCreateDialog(page, "de");

    const options = page.getByLabel(copy.options);
    await expect(options).not.toHaveAttribute("required", "");
    await page.getByRole("button", { name: copy.save, exact: true }).click();

    const alert = page.getByRole("alert");
    await expect(alert).toHaveText(copy.optionsRequired);
    await expect(page.getByRole("dialog")).toBeVisible();
    await attachDialogThenState(page, testInfo, "custom-field-select-empty-options-de");
  });

  test("empty options show the app alert, not the native required tooltip (en)", async ({ page }, testInfo) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("e2e-custom-fields-enabled", "true");
      window.localStorage.setItem("acp:ui-language", "en");
    });
    await mockSettingsBootstrap(page);
    await mockCustomFieldDefinitionsForCreate(page);

    await page.goto("/settings/custom-fields");
    const copy = SELECT_DIALOG_COPY.en;
    await openSelectCreateDialog(page, "en");

    const options = page.getByLabel(copy.options);
    await expect(options).not.toHaveAttribute("required", "");
    await page.getByRole("button", { name: copy.save, exact: true }).click();

    const alert = page.getByRole("alert");
    await expect(alert).toHaveText(copy.optionsRequired);
    await expect(page.getByRole("dialog")).toBeVisible();
    await attachDialogThenState(page, testInfo, "custom-field-select-empty-options-en");
  });

  test("whitespace-only options still show the app alert (de)", async ({ page }, testInfo) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("e2e-custom-fields-enabled", "true");
    });
    await mockSettingsBootstrap(page);
    await mockCustomFieldDefinitionsForCreate(page);

    await page.goto("/settings/custom-fields");
    const copy = SELECT_DIALOG_COPY.de;
    await openSelectCreateDialog(page, "de");
    await page.getByLabel(copy.options).fill("   \n\t ");
    await page.getByRole("button", { name: copy.save, exact: true }).click();

    const alert = page.getByRole("alert");
    await expect(alert).toHaveText(copy.optionsRequired);
    await expect(page.getByRole("dialog")).toBeVisible();
    await attachDialogThenState(page, testInfo, "custom-field-select-whitespace-options-de");
  });

  test("a SELECT field with real options is created (de)", async ({ page }, testInfo) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("e2e-custom-fields-enabled", "true");
    });
    await mockSettingsBootstrap(page);
    await mockCustomFieldDefinitionsForCreate(page);

    await page.goto("/settings/custom-fields");
    const copy = SELECT_DIALOG_COPY.de;
    await openSelectCreateDialog(page, "de");
    await page.getByLabel(copy.options).fill("Option A\nOption B");
    await page.getByRole("button", { name: copy.save, exact: true }).click();

    await expect(page.getByText(copy.created)).toBeVisible();
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page.getByText("Flottennummer", { exact: true })).toBeVisible();
    await attachDialogThenState(page, testInfo, "custom-field-select-created-de");
  });
});
