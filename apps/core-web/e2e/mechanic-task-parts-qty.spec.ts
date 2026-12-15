import { test, expect, type Page } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";

/** AUT-2321: part quantities use the de-AT number format (comma, no trailing zeros). */
const TASK_ID = "8229abb5-16d5-43a0-b5f5-9ce3a5fdc96b";
const json = (body: unknown) => ({
  status: 200,
  contentType: "application/json",
  body: JSON.stringify(body),
});

const partLine = (id: string, description: string, qty: number) => ({
  id,
  type: "PART",
  itemNo: id,
  description,
  qty,
  partExecutionStatus: "REQUESTED",
  blocksCompletion: false,
});

function detail(lineItems: unknown[]) {
  return {
    taskId: TASK_ID,
    taskTitle: "Ölservice",
    taskStatus: "NOT_STARTED",
    mechanicNotes: "",
    orderId: "order-1",
    orderNumber: "WO-2026-0004",
    reportedComplaint: null,
    odometer: 80000,
    vehicle: {
      id: "v1",
      make: "VW",
      model: "Golf",
      year: 2018,
      vin: "VIN123",
      plate: "W-12345AB",
    },
    bay: null,
    sequence: 1,
    scheduledDate: null,
    lineItems,
    createdAt: "2026-08-27T10:00:00.000Z",
    updatedAt: "2026-08-27T10:00:00.000Z",
  };
}

function collectProblems(page: Page) {
  const problems: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`console: ${message.text()}`);
  });
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  page.on("requestfailed", (request) =>
    problems.push(`requestfailed: ${request.url()}`),
  );
  page.on("response", (response) => {
    if (response.status() >= 400)
      problems.push(`${response.status()}: ${response.url()}`);
  });
  return problems;
}

async function mockApis(page: Page, lineItems: unknown[]) {
  for (const path of ["/api/me/sites", "/api/saved-views"]) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill(json([])),
    );
  }
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/mechanic/queue"),
    (route) => route.fulfill(json({ data: [] })),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/vehicles/v1/notices"),
    (route) => route.fulfill(json([])),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}`),
    (route) => route.fulfill(json(detail(lineItems))),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/hr/me/clock"), (route) =>
    route.fulfill(
      json({
        state: "CLOCKED_OUT",
        timezone: "Europe/Vienna",
        lastEvent: null,
        todayEvents: [],
      }),
    ),
  );
}

for (const width of [375, 1280]) {
  test.describe(`Mechanic task parts quantity (AUT-2321, ${width}px)`, () => {
    test.use({ viewport: { width, height: 900 } });
    test(`quantities use the comma format, whole numbers have no decimals (${width}px)`, async ({
      page,
    }, testInfo) => {
      const problems = collectProblems(page);
      await mockApis(page, [
        partLine("p1", "Motoröl 5W-30", 4.5),
        partLine("p2", "Ölfilter", 2),
      ]);
      await new AutoCorePage(page, "Mechanic").navigate(
        `/mechanic/tasks/${TASK_ID}`,
      );

      await expect(page.getByText("Menge 4,5", { exact: true })).toBeVisible();
      await expect(page.getByText("Menge 2", { exact: true })).toBeVisible();
      await expect(page.getByText("Menge 4.5", { exact: true })).toHaveCount(0);
      expect(problems, "console, page and request errors").toEqual([]);
      await testInfo.attach(`mechanic-parts-qty-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
    });
  });
}
