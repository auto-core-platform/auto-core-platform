import { expect, test, type Page } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import {
  mockJson,
  mockWorkshopOrderPage,
} from "./utils/workshop-order-page-mocks";
import { createMockWorkshopOrder } from "./utils/mock-factories";
import { expectNoPageScroll } from "./utils/phone-layout";
import deSales from "../../../locales/de/sales.json" with { type: "json" };

/** AUT-2425: the editor route for a workshop draft leads on to the workshop order (synthetic data only). */
const draft = deSales.invoices.draft;
const INVOICE_ID = "inv-ws-77";

function watchForErrors(page: Page) {
  const problems: string[] = [];
  page.on(
    "console",
    (m) => m.type() === "error" && problems.push(`console: ${m.text()}`),
  );
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  page.on("requestfailed", (r) => problems.push(`requestfailed: ${r.url()}`));
  page.on(
    "response",
    (r) => r.status() >= 400 && problems.push(`${r.status()}: ${r.url()}`),
  );
  return problems;
}

/** Side panels the order page loads after the heading; empty answers so no unmocked 502 reaches the error check. */
async function mockOrderSidePanels(page: Page, orderId: string) {
  const emptyPaths = [
    "/api/finance/settings",
    "/api/settings/catalog-providers",
    "/api/workshop-orders/inspection-device-sources",
    `/api/workshop-orders/${orderId}/measurements`,
    `/api/workshop-orders/${orderId}/tyre-measurements`,
    `/api/workshop-orders/${orderId}/tyre-measurements/media`,
    `/api/workshop/orders/${orderId}/mechanic-findings`,
    "/api/vehicles/veh-123/inspection-records",
    "/api/vehicles/veh-123/notices",
  ];
  for (const path of emptyPaths) await mockJson(page, path, { data: [] });
  await mockJson(
    page,
    "/api/vehicles/veh-123",
    createMockWorkshopOrder().vehicle,
  );
}

async function openEditor(page: Page) {
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${INVOICE_ID}`),
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: INVOICE_ID,
          invoice_number: null,
          draft_number: "RE-D-77",
          status: "DRAFT",
          sales_order_id: null,
          workshop_order_id: "wo-61",
          customer_id: "cust-1",
          items: [],
        }),
      }),
  );
  await mockWorkshopOrderPage(page, "wo-61", "WO-2026-0061");
  await mockOrderSidePanels(page, "wo-61");
  await new AutoCorePage(page, draft.unsupportedWorkshopTitle).navigate(
    `/sales/invoices/${INVOICE_ID}/edit`,
  );
}

test.describe("Workshop invoice draft on the editor route (AUT-2425)", () => {
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 375, height: 812 },
  ] as const) {
    test(`${viewport.width}px: WHEN the editor opens for a workshop draft THEN the hint and Zum Werkstattauftrag lead to the order (DE)`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      const problems = watchForErrors(page);
      await openEditor(page);

      await expect(
        page.getByRole("heading", { name: draft.unsupportedWorkshopTitle }),
      ).toBeVisible();
      await expect(
        page.getByText(draft.unsupportedWorkshopDescription),
      ).toBeVisible();
      const link = page.getByRole("link", { name: draft.openWorkshopOrder });
      await expect(link).toHaveAttribute("href", "/workshop/orders/wo-61");
      if (viewport.width < 600) {
        await expectNoPageScroll(page);
        expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(
          44,
        );
      }
      await testInfo.attach(
        `invoice-workshop-draft-edit-hint-de-${viewport.width}`,
        {
          body: await page.screenshot(),
          contentType: "image/png",
        },
      );

      await link.click();
      await page.waitForURL("**/workshop/orders/wo-61");
      await expect(
        page.getByRole("heading", { name: /WO-2026-0061/ }),
      ).toBeVisible();
      expect(problems).toEqual([]);
      await testInfo.attach(
        `invoice-workshop-draft-order-opened-de-${viewport.width}`,
        {
          body: await page.screenshot(),
          contentType: "image/png",
        },
      );
    });
  }

  test("WHEN the editor opens for a vehicle-sale draft THEN Zum Fahrzeugverkauf leads to the vehicle sale (DE)", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const problems = watchForErrors(page);
    await mockJson(page, "/api/me/sites", []);
    await mockJson(page, "/api/saved-views", []);
    await mockJson(page, "/api/inventory", { data: [] });
    await page.route(
      AutoCorePage.apiRouteMatcher("/api/sales/invoices/inv-vs-5"),
      (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            id: "inv-vs-5",
            invoice_number: null,
            draft_number: "RE-D-5",
            status: "DRAFT",
            sales_order_id: null,
            workshop_order_id: null,
            vehicle_sale_id: "vs-5",
            customer_id: "cust-1",
            items: [],
          }),
        }),
    );
    await new AutoCorePage(page, draft.unsupportedVehicleSaleTitle).navigate(
      "/sales/invoices/inv-vs-5/edit",
    );

    await expect(
      page.getByRole("heading", { name: draft.unsupportedVehicleSaleTitle }),
    ).toBeVisible();
    await expect(
      page.getByText(draft.unsupportedVehicleSaleDescription),
    ).toBeVisible();
    const link = page.getByRole("link", { name: draft.openVehicleSale });
    await expect(link).toHaveAttribute("href", "/vehicle-stock/sales/vs-5");
    expect(problems).toEqual([]);
    await testInfo.attach("invoice-vehicle-sale-draft-edit-hint-de-1280", {
      body: await page.screenshot(),
      contentType: "image/png",
    });

    await link.click();
    await page.waitForURL("**/vehicle-stock/sales/vs-5");
  });
});
