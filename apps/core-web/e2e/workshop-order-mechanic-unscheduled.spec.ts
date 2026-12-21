import { expect, test, type Page } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import {
  createMockCustomer,
  createMockEmployee,
  createMockWorkshopOrder,
} from "./utils/mock-factories";

/** AUT-2507: an unscheduled INTAKE order (walk-in) changes its mechanic without bay, start or end. */
const ORDER_ID = "wo-mechanic-2507";
const MECHANIC = createMockEmployee({ id: "mech-2507", name: "Alex Example" });

function order(mechanicId: string | null) {
  return {
    ...createMockWorkshopOrder({
      id: ORDER_ID,
      order_number: "WO-2026-2507",
      status: "INTAKE",
      customer: createMockCustomer({ first_name: "Anna", last_name: "Muster" }),
    }),
    mechanicId,
    mechanic_id: mechanicId,
    bayId: null,
    bay_id: null,
    scheduledStartAt: null,
    scheduledEndAt: null,
    scheduled_start_at: null,
    scheduled_end_at: null,
  };
}

async function openOrder(page: Page) {
  let mechanicId: string | null = null;
  const assigns: Array<Record<string, unknown>> = [];
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`),
    (route) => route.fulfill({ status: 200, json: order(mechanicId) }),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/workshop/board/assign"),
    async (route) => {
      const body = route.request().postDataJSON() as {
        mechanicId: string | null;
      };
      assigns.push(body);
      mechanicId = body.mechanicId;
      await route.fulfill({
        status: 200,
        json: { id: ORDER_ID, mechanicId, bayId: null },
      });
    },
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`),
    (route) => route.fulfill({ json: { data: [] } }),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(
      `/api/workshop/orders/${ORDER_ID}/communications`,
    ),
    (route) => route.fulfill({ json: { data: [] } }),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(
      `/api/workshop/orders/${ORDER_ID}/mechanic-findings`,
    ),
    (route) => route.fulfill({ json: [] }),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(
      `/api/workshop-orders/${ORDER_ID}/tyre-measurements`,
    ),
    (route) => route.fulfill({ json: { data: [] } }),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(
      `/api/workshop-orders/${ORDER_ID}/tyre-measurements/media`,
    ),
    (route) => route.fulfill({ json: { data: [] } }),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(
      `/api/workshop-orders/${ORDER_ID}/measurements`,
    ),
    (route) =>
      route.fulfill({
        json: {
          data: [],
          meta: { total: 0, page: 1, pageSize: 50, pageCount: 1 },
        },
      }),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(
      "/api/workshop-orders/inspection-device-sources",
    ),
    (route) => route.fulfill({ json: { data: [] } }),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/workshop/resources"),
    (route) => route.fulfill({ json: { mechanics: [MECHANIC], bays: [] } }),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) =>
    route.fulfill({ json: [] }),
  );
  await new AutoCorePage(page, "Order").navigate(
    `/workshop/orders/${ORDER_ID}`,
  );
  return assigns;
}

for (const width of [375, 1280]) {
  test.describe(`AUT-2507: mechanic of an unscheduled INTAKE order at ${width}px`, () => {
    test.use({ viewport: { width, height: 812 } });

    test("WHEN the mechanic is changed in the order THEN the order shows the new mechanic", async ({
      page,
    }, testInfo) => {
      const assigns = await openOrder(page);
      const trigger = page.getByTestId("assigned-tech-select");
      await trigger.scrollIntoViewIfNeeded();
      await trigger.click();
      await page.getByRole("option", { name: MECHANIC.name }).click();
      await expect
        .poll(() => assigns[0])
        .toMatchObject({ orderId: ORDER_ID, mechanicId: MECHANIC.id });
      expect(Object.keys(assigns[0] ?? {})).not.toEqual(
        expect.arrayContaining(["scheduledStartAt"]),
      );
      await expect(trigger).toContainText(MECHANIC.name);
      await trigger.scrollIntoViewIfNeeded();
      await testInfo.attach(`aut2507-mechanic-changed-de-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });
  });
}
