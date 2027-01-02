import { test, expect, type Locator, type Page } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import { openContactMore } from './utils/open-contact-more';
import { mockCursorList } from './utils/cursor-list-mock';
import { createMockCustomer } from './utils/mock-factories';

/** Collects console errors, page errors and failed/4xx+ requests of the flow; ambient endpoints (sites, saved views, ...) have no backend in this suite, so only `inFlow` URLs count. */
function collectFlowProblems(page: Page, inFlow: (url: string) => boolean): string[] {
  const problems: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) problems.push(`console: ${message.text()}`);
  });
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  page.on("requestfailed", (request) => {
    if (inFlow(request.url())) problems.push(`requestfailed: ${request.url()}`);
  });
  page.on("response", (response) => {
    if (response.status() >= 400 && inFlow(response.url())) problems.push(`http ${response.status()}: ${response.url()}`);
  });
  return problems;
}

test.describe("Custom fields (AUT-1043)", () => {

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

  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 375, height: 812 },
  ]) {
    test(`DATE custom field in customer file uses DateField TT.MM.JJJJ (AUT-2192, ${viewport.width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);
      await page.addInitScript(() => {
        window.localStorage.setItem("acp:ui-language", "de");
        window.localStorage.setItem("e2e-custom-fields-enabled", "true");
      });
      const problems = collectFlowProblems(page, (url) => new URL(url).pathname === "/api/customers/cust-1" || url.includes("/api/custom-fields/"));
      await page.route(AutoCorePage.apiRouteMatcher("/api/custom-fields/definitions"), (route) =>
        route.fulfill({
          json: [
            { id: "def-date", entity: "CUSTOMER", key: "leasing_ende", label: "Leasing-Ende", type: "DATE", options: null, purpose: "Leasing", personal_data: false, retention_class: "PARENT_OBJECT", archived: false, sort_order: 0 },
          ],
        }),
      );
      let saved: unknown;
      await page.route(AutoCorePage.apiRouteMatcher("/api/customers/cust-1"), async (route) => {
        if (route.request().method() === "PATCH") {
          saved = route.request().postDataJSON();
          await route.fulfill({ json: { id: "cust-1" } });
          return;
        }
        await route.fulfill({
          json: {
            id: "cust-1", type: "PRIVATE", first_name: "Erika", last_name: "Musterfrau", legacy_ids: [], vehicles: [], vehicle_parties: [],
            sales_orders: [], workshop_orders: [], invoices: [],
            workshop_orders_meta: { page: 1, pageSize: 5, totalCount: 0, pageCount: 1, hasMore: false },
            invoices_meta: { page: 1, pageSize: 5, totalCount: 0, pageCount: 1, hasMore: false },
            block_level: "NONE", custom_fields: {},
          },
        });
      });

      await page.goto("/customers/cust-1");
      await openContactMore(page);
      const section = page.getByTestId("custom-fields-section-customer");
      const input = section.getByRole("textbox", { name: "Leasing-Ende" });
      await input.fill("31.02.2027");
      await expect(input).toHaveAttribute("aria-invalid", "true");
      expect(saved).toBeUndefined();
      await input.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await testInfo.attach(`custom-field-date-invalid-de-${viewport.width}`, { body: await page.screenshot(), contentType: "image/png" });

      await input.fill("31.12.2027");
      await expect(input).toHaveValue("31.12.2027");
      await expect.poll(() => JSON.stringify(saved)).toContain("2027-12-31");
      await input.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await testInfo.attach(`custom-field-date-saved-de-${viewport.width}`, { body: await page.screenshot(), contentType: "image/png" });
      expect(problems).toEqual([]);
    });
  }

  const CREATE_CASES = [
    {
      entity: "VEHICLE",
      slug: "vehicle",
      apiPath: "/api/vehicles",
      url: "/vehicles?action=vehicle.create",
      key: "schluesselnummer",
      label: "Schlüsselnummer",
      value: "K-4711",
      submit: "Fahrzeug anlegen",
      fill: async (dialog: Locator) => {
        await dialog.getByLabel("Marke").fill("VW");
        await dialog.getByLabel("Modell").fill("Golf");
        await dialog.getByLabel("Baujahr").fill("2021");
      },
    },
    {
      entity: "CUSTOMER",
      slug: "customer",
      apiPath: "/api/customers",
      url: "/customers?action=customer.create",
      key: "ansprechpartner",
      label: "Ansprechpartner",
      value: "Hr. Huber",
      submit: "Kunde anlegen",
      fill: async (dialog: Locator) => {
        await dialog.getByLabel("Vorname").fill("Max");
        await dialog.getByLabel("Nachname").fill("Muster");
        await dialog.getByLabel("Straße", { exact: true }).fill("Hauptstraße 1");
        await dialog.getByLabel("PLZ", { exact: true }).fill("1010");
        await dialog.getByLabel("Ort", { exact: true }).fill("Wien");
      },
    },
  ] as const;

  for (const entityCase of CREATE_CASES) {
    for (const viewport of [{ name: "375", width: 375, height: 800 }, { name: "1280", width: 1280, height: 800 }]) {
      test(`${entityCase.slug} create dialog saves the custom field with the record (${viewport.name})`, async ({ page }, testInfo) => {
        const problems = collectFlowProblems(page, (url) => url.includes(entityCase.apiPath) || url.includes("/api/custom-fields/"));

        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.addInitScript(() => {
          window.localStorage.setItem("e2e-custom-fields-enabled", "true");
        });
        // The customer list reads its hidden (legacy-restricted) count from capped-count (AUT-2474).
        await page.route(AutoCorePage.apiRouteMatcher("/api/customers/capped-count"), async (route) => {
          await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ count: 0, isCapped: false }) });
        });
        await page.route(AutoCorePage.apiRouteMatcher("/api/custom-fields/definitions"), async (route) => {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify([
              {
                id: "def-create",
                entity: entityCase.entity,
                key: entityCase.key,
                label: entityCase.label,
                type: "TEXT",
                options: null,
                purpose: "Anlage",
                personal_data: false,
                retention_class: "PARENT_OBJECT",
                archived: false,
                sort_order: 0,
                createdAt: "2026-11-24T00:00:00.000Z",
                updatedAt: "2026-11-24T00:00:00.000Z",
              },
            ]),
          });
        });
        let created: Record<string, unknown> | null = null;
        await page.route(AutoCorePage.apiRouteMatcher(entityCase.apiPath), async (route) => {
          if (route.request().method() === "POST") {
            created = route.request().postDataJSON();
            await route.fulfill({
              status: 201,
              contentType: "application/json",
              body: JSON.stringify({ id: "rec-new", ...created }),
            });
            return;
          }
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ data: [], meta: { nextCursor: null, hasNextPage: false, limit: 50 } }),
          });
        });

        // The created record is loaded once so it stays visible wherever the sort puts it (AUT-2289).
        await page.route(AutoCorePage.apiRouteMatcher(`${entityCase.apiPath}/rec-new`), (route) =>
          route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ id: "rec-new", ...created }) }),
        );
        await page.goto(entityCase.url);
        const dialog = page.getByRole("dialog");
        const section = dialog.getByTestId(`custom-fields-create-${entityCase.slug}`);
        await expect(section).toBeVisible();
        await entityCase.fill(dialog);
        await section.getByLabel(entityCase.label).fill(entityCase.value);
        await section.scrollIntoViewIfNeeded();
        await testInfo.attach(`custom-fields-${entityCase.slug}-create-de-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: "image/png",
        });
        await dialog.getByRole("button", { name: entityCase.submit }).click();
        await expect.poll(() => created?.custom_fields).toEqual({ [entityCase.key]: entityCase.value });
        await expect(dialog).toBeHidden();
        expect(problems).toEqual([]);
      });
    }
  }

  test('WHEN the customer list is filtered "enthält" in lower or upper case THEN the hit is shown, and a filter without hits offers a reset (AUT-3528)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.addInitScript(() => {
      window.localStorage.setItem("e2e-custom-fields-enabled", "true");
    });
    await page.route(AutoCorePage.apiRouteMatcher("/api/custom-fields/definitions"), (route) =>
      route.fulfill({
        json: [{ id: "def-fleet", entity: "CUSTOMER", key: "flotte", label: "Flotte", type: "TEXT", options: null, archived: false }],
      }),
    );
    // The mock matches without regard to case, as the API does (covered by the backend e2e spec).
    const requests = await mockCursorList(page, {
      path: "/api/customers",
      rows: [createMockCustomer({ first_name: "Anna", last_name: "Huber" })],
      filterRows: (rows, params) => {
        const term = params.get("cf.flotte[contains]")?.toLowerCase();
        return term && !"fuhrpark west".includes(term) ? [] : rows;
      },
    });
    const problems = collectFlowProblems(page, (url) => url.includes("/api/customers") || url.includes("/api/custom-fields"));
    await new AutoCorePage(page, "").navigate("/customers");

    const filterBy = async (value: string) => {
      await page.getByRole("button", { name: "Eigene Felder", exact: true }).click();
      await page.getByRole("textbox", { name: "Flotte" }).fill(value);
      await page.getByRole("button", { name: "Anwenden", exact: true }).click();
    };
    for (const value of ["fuhrpark", "FUHRPARK"]) {
      await filterBy(value);
      await expect.poll(() => requests.list.some((url) => url.searchParams.get("cf.flotte[contains]") === value)).toBe(true);
      await expect(page.getByText("Anna Huber").first()).toBeVisible();
    }

    await filterBy("nirgends");
    await expect(page.getByText("Keine Kunden passen zum Filter")).toBeVisible();
    await expect(page.getByText("Noch keine Kunden angelegt.")).toHaveCount(0);
    await testInfo.attach("customer-list-custom-filter-empty-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });

    await page.getByRole("button", { name: "Filter zurücksetzen" }).click();
    await expect(page.getByText("Anna Huber").first()).toBeVisible();
    expect(problems).toEqual([]);
  });

  test("a field named Reifen (Winter) is saved without touching the collapsed key (AUT-3529, 375px)", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.addInitScript(() => {
      window.localStorage.setItem("acp:ui-language", "de");
      window.localStorage.setItem("e2e-custom-fields-enabled", "true");
    });
    const problems = collectFlowProblems(page, (url) => url.includes("/api/custom-fields/"));
    const definitions: Record<string, unknown>[] = [];
    let posted: Record<string, unknown> | null = null;
    await page.route(AutoCorePage.apiRouteMatcher("/api/custom-fields/definitions"), async (route) => {
      if (route.request().method() !== "POST") {
        await route.fulfill({ json: definitions });
        return;
      }
      posted = route.request().postDataJSON();
      const created = { ...posted, id: "def-new", key: "reifen_winter", archived: false, sort_order: 0, options: null };
      definitions.push(created);
      await route.fulfill({ status: 201, json: created });
    });

    await page.goto("/settings/custom-fields");
    await page.getByRole("button", { name: "Eigenes Feld" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Bezeichnung", { exact: true }).fill("Reifen (Winter)");
    await dialog.getByLabel("Zweckbindung (Pflichtfeld)").fill("Reifenlager");
    await expect(dialog.getByLabel("Schlüssel")).toBeHidden();
    const summary = dialog.getByText("Für Schnittstellen");
    await expect.poll(async () => Math.round((await summary.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44);
    await dialog.getByRole("button", { name: "Speichern" }).click();

    await expect(dialog).toBeHidden();
    await expect(page.getByText("Reifen (Winter)")).toBeVisible();
    expect(posted).not.toHaveProperty("key");
    await testInfo.attach("custom-field-special-name-saved-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });

    await page.getByRole("button", { name: "Eigenes Feld" }).click();
    await dialog.getByText("Für Schnittstellen").click();
    await expect(dialog.getByLabel("Schlüssel")).toBeVisible();
    expect(problems).toEqual([]);
  });

});
