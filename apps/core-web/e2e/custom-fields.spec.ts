import { test, expect } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";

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

  for (const viewport of [{ name: "375", width: 375, height: 800 }, { name: "1280", width: 1280, height: 800 }]) {
    test(`vehicle create dialog saves the custom field with the vehicle (${viewport.name})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.addInitScript(() => {
        window.localStorage.setItem("e2e-custom-fields-enabled", "true");
      });
      await page.route(AutoCorePage.apiRouteMatcher("/api/custom-fields/definitions"), async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify([
            {
              id: "def-key",
              entity: "VEHICLE",
              key: "schluesselnummer",
              label: "Schlüsselnummer",
              type: "TEXT",
              options: null,
              purpose: "Schlüsselverwaltung",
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
      await page.route(AutoCorePage.apiRouteMatcher("/api/vehicles"), async (route) => {
        if (route.request().method() === "POST") {
          created = route.request().postDataJSON();
          await route.fulfill({
            status: 201,
            contentType: "application/json",
            body: JSON.stringify({ id: "veh-new", ...created }),
          });
          return;
        }
        await route.fallback();
      });

      await page.goto("/vehicles?action=vehicle.create");
      const dialog = page.getByRole("dialog");
      const section = dialog.getByTestId("custom-fields-create-vehicle");
      await expect(section).toBeVisible();
      await dialog.getByLabel("Marke").fill("VW");
      await dialog.getByLabel("Modell").fill("Golf");
      await dialog.getByLabel("Baujahr").fill("2021");
      await section.getByLabel("Schlüsselnummer").fill("K-4711");
      await section.scrollIntoViewIfNeeded();
      await testInfo.attach(`custom-fields-vehicle-create-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      await dialog.getByRole("button", { name: "Fahrzeug anlegen" }).click();
      await expect.poll(() => created?.custom_fields).toEqual({ schluesselnummer: "K-4711" });
    });
  }
});
