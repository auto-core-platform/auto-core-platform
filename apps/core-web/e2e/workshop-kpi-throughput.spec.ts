import { test, expect, type Page } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";

/** AUT-1982: lead time (intake -> ready -> invoice) and the longest runs on the workshop KPI report. */
const SITE = {
  id: "site-main",
  code: "MAIN",
  name: "Wien",
  legalEntityId: "entity-1",
  legalEntityName: "Default Workshop",
};
const totals = {
  key: "total",
  period: "x",
  mechanic_id: null,
  mechanic_name: null,
  available_hours: "0.00",
  clocked_hours: "0.00",
  sold_hours: "0.00",
  labor_net_revenue: "0.00",
  parts_net_revenue: "0.00",
  utilisation_percent: null,
  productivity_percent: null,
  closed_orders: 0,
  average_net_revenue_per_order: null,
  open_labor_entry_count: 0,
};
const emptyThroughput = {
  periods: [],
  totals: {
    period: "2026-11-07–2026-12-06",
    period_start: "2026-11-07",
    period_end: "2026-12-06",
    period_partial: false,
    completed_orders: 0,
    avg_lead_time_hours: null,
    avg_ready_to_invoice_days: null,
  },
  longest_orders: [],
};
const throughput = {
  periods: [
    {
      period: "2026-W48",
      period_start: "2026-11-23",
      period_end: "2026-11-29",
      period_partial: false,
      completed_orders: 3,
      avg_lead_time_hours: "36.50",
      avg_ready_to_invoice_days: "1.50",
    },
    {
      period: "2026-W49",
      period_start: "2026-11-30",
      period_end: "2026-12-06",
      period_partial: false,
      completed_orders: 1,
      avg_lead_time_hours: "72.00",
      avg_ready_to_invoice_days: null,
    },
  ],
  totals: {
    period: "2026-11-07–2026-12-06",
    period_start: "2026-11-07",
    period_end: "2026-12-06",
    period_partial: false,
    completed_orders: 4,
    avg_lead_time_hours: "45.12",
    avg_ready_to_invoice_days: "1.50",
  },
  longest_orders: [
    {
      workshop_order_id: "order-77",
      order_number: "WO-2026-0077",
      vehicle_label: "W-12345X · VW Golf",
      intake_at: "2026-11-30T07:30:00.000Z",
      completed_at: "2026-12-03T07:30:00.000Z",
      lead_time_hours: "72.00",
    },
    {
      workshop_order_id: "order-70",
      order_number: "WO-2026-0070",
      vehicle_label: "Skoda Octavia",
      intake_at: "2026-11-24T07:30:00.000Z",
      completed_at: "2026-11-25T19:30:00.000Z",
      lead_time_hours: "36.00",
    },
  ],
};

/** Console errors, uncaught page errors and failed KPI report responses of the flow (failed loads of unmocked shell calls are not part of it). */
function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  const isFlowUrl = (url: string) => url.includes("/api/reports/workshop-kpis");
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const isResourceNoise =
      message.text().startsWith("Failed to load resource") &&
      !isFlowUrl(message.location().url);
    if (!isResourceNoise) errors.push(`console: ${message.text()}`);
  });
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("response", (response) => {
    if (response.status() >= 400 && isFlowUrl(response.url()))
      errors.push(`${response.status()} ${response.url()}`);
  });
  return errors;
}

async function mockApi(page: Page, body: unknown, status = 200) {
  await page.clock.setFixedTime(new Date("2026-12-06T08:00:00+01:00"));
  await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) =>
    route.fulfill({ json: [SITE] }),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/reports/workshop-kpi-targets"), (route) =>
    route.fulfill({ json: { siteId: "site-1", utilisationTargetPercent: null, productivityTargetPercent: null } }),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(/\/api\/reports\/workshop-kpis(\/mechanics)?(\?.*)?$/),
    (route) => {
      const q = new URL(route.request().url()).searchParams;
      return route.fulfill({
        status,
        json:
          status === 200
            ? {
                data: [],
                totals,
                meta: {
                  from: q.get("from"),
                  to: q.get("to"),
                  effective_to: q.get("to"),
                  timezone: "Europe/Vienna",
                  groupBy: q.get("groupBy"),
                  unassigned_mechanic_count: 0,
                },
                parts_turnover: {
                  issued_cost: "0.00",
                  average_stock_value: "0.00",
                  turnover: null,
                  unvalued_stock_item_count: 0,
                  slow_movers: [],
                },
                throughput: body,
              }
            : body,
      });
    },
  );
}

test.describe("AUT-1982: workshop KPI lead time", () => {
  for (const [width, label] of [
    [1280, "de-1280"],
    [375, "de-375"],
  ] as const) {
    test(`WHEN the report has completed orders THEN it shows counts, averages and the longest runs linking to the order (${width}px)`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const errors = trackErrors(page);
      await mockApi(page, throughput);
      await new AutoCorePage(page, "").navigate("/workshop/reports/kpis");

      const card = page.getByTestId("kpi-throughput-card");
      await expect(card.getByText("KW 48 · 23.–29.11.")).toBeVisible();
      await expect(card.getByRole("cell", { name: "36,50 h" })).toBeVisible();
      await expect(
        card.getByRole("cell", { name: "1,50 Tage" }).first(),
      ).toBeVisible();
      const link = card.getByRole("link", { name: "WO-2026-0077" });
      await expect(link).toHaveAttribute("href", "/workshop/orders/order-77");
      expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      expect(errors).toEqual([]);
      await card.scrollIntoViewIfNeeded();
      await testInfo.attach(`aut1982-throughput-longest-orders-${label}`, {
        body: await card.screenshot(),
        contentType: "image/png",
      });
    });
  }

  test("WHEN no order was completed THEN it shows the empty state", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await mockApi(page, emptyThroughput);
    await new AutoCorePage(page, "").navigate("/workshop/reports/kpis");

    const card = page.getByTestId("kpi-throughput-card");
    await expect(
      card.getByText("Keine fertiggemeldeten Aufträge im Zeitraum."),
    ).toBeVisible();
    await card.scrollIntoViewIfNeeded();
    await testInfo.attach("aut1982-throughput-empty-de-1280", {
      body: await card.screenshot(),
      contentType: "image/png",
    });
  });

  test("WHEN the report fails to load THEN the error is shown and no lead time rows", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await mockApi(page, { message: "boom" }, 500);
    await new AutoCorePage(page, "").navigate("/workshop/reports/kpis");

    await expect(
      page.getByText("Werkstatt-KPIs konnten nicht geladen werden"),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: /^WO-/ })).toHaveCount(0);
    const card = page.getByTestId("kpi-throughput-card");
    await expect(
      card.getByText("Keine fertiggemeldeten Aufträge im Zeitraum.").first(),
    ).toBeVisible();
    await expect(card.locator(".animate-pulse")).toHaveCount(0);
    await testInfo.attach("aut1982-throughput-error-de-1280", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  });
});
