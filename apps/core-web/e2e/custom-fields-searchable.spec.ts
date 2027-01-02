import { readFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import {
  createMockCustomer,
  createMockVehicleListItem,
} from "./utils/mock-factories";
import { mockCursorList } from "./utils/cursor-list-mock";
import { trackErrors } from "./utils/track-errors";
import { DE_COMMON } from "./helpers/de-common";
import { DE_VEHICLES } from "./helpers/de-vehicles";
import { DE_CUSTOMERS } from "./helpers/de-customers";
import customersDe from "../../../locales/de/customers.json" with { type: "json" };
import vehiclesDe from "../../../locales/de/vehicles.json" with { type: "json" };

/** AUT-2191: per-field "searchable" and "show as column" options for custom fields. */
const definition = (overrides: Record<string, unknown>) => ({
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
  searchable: false,
  show_as_column: false,
  sort_order: 0,
  createdAt: "2026-11-24T00:00:00.000Z",
  updatedAt: "2026-11-24T00:00:00.000Z",
  ...overrides,
});

const ambientApis = async (page: import("@playwright/test").Page) => {
  await page.addInitScript(() =>
    window.localStorage.setItem("e2e-custom-fields-enabled", "true"),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: "[]" }),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: [] }),
    }),
  );
};

for (const viewport of [
  { width: 1280, height: 900 },
  { width: 375, height: 812 },
]) {
  test.describe(`Custom field options at ${viewport.width}px (AUT-2191)`, () => {
    test.use({ viewport });

    test('WHEN an admin ticks "searchable" and "show as column" for a TEXT field THEN both flags are saved; a NUMBER field offers no search option', async ({
      page,
    }, testInfo) => {
      await ambientApis(page);
      let created: Record<string, unknown> | null = null;
      await page.route(
        AutoCorePage.apiRouteMatcher("/api/custom-fields/definitions"),
        async (route) => {
          if (route.request().method() === "POST") {
            created = route.request().postDataJSON();
            await route.fulfill({
              status: 201,
              contentType: "application/json",
              body: JSON.stringify(definition(created ?? {})),
            });
            return;
          }
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: "[]",
          });
        },
      );

      await new AutoCorePage(page, "").navigate("/settings/custom-fields");
      await page
        .locator("#main-content")
        .getByRole("button", { name: "Fahrzeuge" })
        .click();
      await page
        .locator("#main-content")
        .getByRole("button", { name: "Eigenes Feld" })
        .click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Bezeichnung", { exact: true }).fill("Schlüsselnummer");
      await dialog
        .getByLabel("Zweckbindung (Pflichtfeld)")
        .fill("Schlüsselverwaltung");
      await dialog
        .getByRole("checkbox", { name: "In Suche finden (Liste und Strg+K)" })
        .click();
      await dialog
        .getByRole("checkbox", { name: "Als Spalte anzeigen" })
        .click();
      await expect(
        dialog.getByRole("button", { name: "Wo das Feld erscheint" }),
      ).toBeVisible();
      await testInfo.attach(
        `custom-field-options-dialog-de-${viewport.width}`,
        { body: await page.screenshot(), contentType: "image/png" },
      );

      await dialog.getByRole("button", { name: "Speichern" }).click();
      await expect
        .poll(() => created)
        .toMatchObject({
          searchable: true,
          show_as_column: true,
          type: "TEXT",
        });

      await page
        .locator("#main-content")
        .getByRole("button", { name: "Eigenes Feld" })
        .click();
      await page.getByRole("combobox", { name: "Feldtyp" }).click();
      await page.getByRole("option", { name: "Zahl" }).click();
      await expect(
        dialog.getByRole("checkbox", {
          name: "In Suche finden (Liste und Strg+K)",
        }),
      ).toHaveCount(0);
      await expect(
        dialog.getByRole("checkbox", { name: "Als Spalte anzeigen" }),
      ).toBeVisible();
      await testInfo.attach(
        `custom-field-options-number-no-search-de-${viewport.width}`,
        { body: await page.screenshot(), contentType: "image/png" },
      );
    });

    test('WHEN "Brett 17" is typed into Strg+K THEN the vehicle with that custom field value is found', async ({
      page,
    }, testInfo) => {
      await ambientApis(page);
      const errors = trackErrors(page);
      const requests: Array<{ q: string }> = [];
      await page.route(
        AutoCorePage.apiRouteMatcher("/api/search/stream"),
        async (route) => {
          const query = route.request().postDataJSON() as { q: string };
          requests.push(query);
          const groups =
            query.q === "Brett 17"
              ? [
                  {
                    type: "vehicle",
                    results: [
                      {
                        type: "vehicle",
                        id: "e0000000-0000-4000-8000-000000000002",
                        title: "Volkswagen Golf",
                        subtitle: "W-1111A",
                        href: "/vehicles/e0000000-0000-4000-8000-000000000002",
                        score: 0.5,
                      },
                    ],
                  },
                ]
              : [];
          await route.fulfill({
            status: 200,
            contentType: "application/x-ndjson",
            body: groups.map((group) => `${JSON.stringify(group)}\n`).join(""),
          });
        },
      );

      await page.goto("/dashboard");
      await expect(
        page
          .locator("#main-content")
          .getByRole("button", { name: "Seitenleiste ein- oder ausblenden" }),
      ).toBeVisible();
      await page.keyboard.press("ControlOrMeta+k");
      const input = page.getByPlaceholder(
        "Teile, Kunden, Fahrzeuge, Aufträge…",
      );
      await expect(input).toBeVisible();
      await input.fill("Brett 17");
      await expect(
        page.getByRole("option", { name: /Volkswagen Golf/ }),
      ).toBeVisible();
      expect(requests.some((request) => request.q === "Brett 17")).toBe(true);
      await testInfo.attach(
        `global-search-custom-field-brett17-de-${viewport.width}`,
        { body: await page.screenshot(), contentType: "image/png" },
      );
      expect(
        errors.filter(
          (error) =>
            error.includes("/api/search") || error.startsWith("pageerror"),
        ),
      ).toEqual([]);
    });

    test('WHEN a field is set to "show as column" THEN the vehicle list shows it, finds "Brett 17" and the CSV contains it; a hidden field stays out', async ({
      page,
    }, testInfo) => {
      await ambientApis(page);
      const errors = trackErrors(page);
      await page.route(
        AutoCorePage.apiRouteMatcher("/api/custom-fields/definitions"),
        (route) =>
          route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify([
              definition({ searchable: true, show_as_column: true }),
              definition({
                id: "def-note",
                key: "interne_notiz",
                label: "Interne Notiz",
                sort_order: 1,
              }),
            ]),
          }),
      );
      const golf = {
        ...createMockVehicleListItem({
          id: "veh-golf",
          make: "Volkswagen",
          model: "Golf",
          plate: "W-1111A",
        }),
        custom_fields: {
          schluesselnummer: "Brett 17",
          interne_notiz: "Haken 99",
        },
      };
      const polo = {
        ...createMockVehicleListItem({
          id: "veh-polo",
          make: "Volkswagen",
          model: "Polo",
          plate: "W-2222B",
        }),
        custom_fields: { schluesselnummer: "Brett 3" },
      };
      // The server matches the searchable field; the mock does the same for the term "brett 17".
      const requests = await mockCursorList(page, {
        path: "/api/vehicles",
        rows: [golf, polo],
        filterRows: (rows, params) => {
          const term = params.get("search")?.toLowerCase();
          return term
            ? rows.filter((row) =>
                String(row.custom_fields.schluesselnummer)
                  .toLowerCase()
                  .includes(term),
              )
            : rows;
        },
      });

      await new AutoCorePage(page, DE_VEHICLES.list.addVehicle).navigate(
        "/vehicles",
      );
      await expect(page.getByText("Volkswagen Golf").first()).toBeVisible();
      await expect(page.getByText("Volkswagen Polo").first()).toBeVisible();
      await expect(page.getByText("Brett 17").first()).toBeVisible();
      await expect(page.getByText("Haken 99")).toHaveCount(0);
      if (viewport.width >= 768)
        await expect(
          page.getByRole("columnheader", { name: "Schlüsselnummer" }),
        ).toBeVisible();
      await testInfo.attach(
        `vehicle-list-custom-column-default-de-${viewport.width}`,
        { body: await page.screenshot(), contentType: "image/png" },
      );

      await page
        .getByPlaceholder(vehiclesDe.list.searchPlaceholder)
        .fill("Brett 17");
      await expect(page.getByText("Volkswagen Polo")).toHaveCount(0);
      await expect(page.getByText("Volkswagen Golf").first()).toBeVisible();
      expect(
        requests.list.some(
          (url) => url.searchParams.get("search") === "Brett 17",
        ),
      ).toBe(true);
      await testInfo.attach(
        `vehicle-list-custom-search-brett17-de-${viewport.width}`,
        { body: await page.screenshot(), contentType: "image/png" },
      );

      if (viewport.width >= 768) {
        const downloadPromise = page.waitForEvent("download");
        await page
          .getByRole("button", { name: DE_COMMON.dataTable.exportCsv })
          .click();
        const download = await downloadPromise;
        const csv = readFileSync((await download.path())!, "utf8").replace(
          /^\uFEFF/,
          "",
        );
        const [header, row] = csv.split("\r\n");
        expect(header).toContain("Schlüsselnummer");
        expect(header).not.toContain("Interne Notiz");
        expect(row).toContain("Brett 17");
        await testInfo.attach(
          `vehicle-list-custom-csv-export-de-${viewport.width}`,
          { body: await page.screenshot(), contentType: "image/png" },
        );
      }
      expect(
        errors.filter(
          (error) =>
            error.includes("/api/vehicles") ||
            error.includes("/api/custom-fields") ||
            error.startsWith("pageerror"),
        ),
      ).toEqual([]);
    });
  });
}

test.describe("Customer custom fields in search (AUT-3527)", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('WHEN "Fuhrpark West" is searched in the customer list and in Strg+K THEN the fleet customer is found and the matching field is shown', async ({
    page,
  }, testInfo) => {
    await ambientApis(page);
    const errors = trackErrors(page);
    await page.route(
      AutoCorePage.apiRouteMatcher("/api/custom-fields/definitions"),
      (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify([
            definition({
              entity: "CUSTOMER",
              key: "flotte",
              label: "Flotte",
              searchable: true,
            }),
          ]),
        }),
    );
    const fleet = {
      ...createMockCustomer({
        id: "cust-fleet",
        first_name: "Erika",
        last_name: "Musterfrau",
      }),
      custom_fields: { flotte: "Fuhrpark West" },
    };
    const other = createMockCustomer({
      id: "cust-other",
      first_name: "Otto",
      last_name: "Beispiel",
    });
    await mockCursorList(page, {
      path: "/api/customers",
      rows: [fleet, other],
      // The server matches the searchable field; the mock does the same.
      filterRows: (rows, params) =>
        params.get("search") === "Fuhrpark West" ? [fleet] : rows,
    });
    await page.route(
      AutoCorePage.apiRouteMatcher("/api/search/stream"),
      (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/x-ndjson",
          body: `${JSON.stringify({
            type: "customer",
            results: [
              {
                type: "customer",
                id: "cust-fleet",
                title: "Erika Musterfrau",
                subtitle: "Flotte: Fuhrpark West",
                href: "/customers/cust-fleet",
                score: 0.5,
              },
            ],
          })}\n`,
        }),
    );

    await new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer).navigate(
      "/customers",
    );
    await page
      .getByPlaceholder(customersDe.list.searchPlaceholder)
      .fill("Fuhrpark West");
    await expect(page.getByText("Otto Beispiel")).toHaveCount(0);
    await expect(
      page.getByText("Flotte: Fuhrpark West").first(),
    ).toBeVisible();
    await testInfo.attach("customer-list-custom-field-hit-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });

    await page.keyboard.press("ControlOrMeta+k");
    const input = page.getByPlaceholder("Teile, Kunden, Fahrzeuge, Aufträge…");
    await input.fill("Fuhrpark West");
    await expect(
      page.getByRole("option", { name: /Flotte: Fuhrpark West/ }),
    ).toBeVisible();
    await testInfo.attach("global-search-customer-field-hit-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    // Unmocked shell requests log "Failed to load resource"; every other console error counts.
    expect(
      errors.filter(
        (error) =>
          !error.startsWith("console: Failed to load resource") &&
          (/^(console|pageerror):/.test(error) ||
            /\/api\/(customers|custom-fields|search)/.test(error)),
      ),
    ).toEqual([]);
  });
});
