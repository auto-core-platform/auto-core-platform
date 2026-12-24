import { test, expect, type Page } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import {
  e2eCappedCountBody,
  e2eCursorPageBody,
} from "./utils/cursor-list-mock";
import { expectNoPageScroll } from "./utils/phone-layout";

/** AUT-1928: the estimates list shows the current total and the deviation of approved estimates, and filters "Weicht ab". */
const json = (body: unknown) => ({
  status: 200,
  contentType: "application/json",
  body: JSON.stringify(body),
});
const estimate = (n: number, overrides: Record<string, unknown> = {}) => ({
  version_id: `ver-${n}`,
  estimate_number: `KV-2026-000${n}`,
  version: 1,
  status: "APPROVED",
  order_id: `order-${n}`,
  order_number: `WO-2026-000${n}`,
  customer_id: "cust-1",
  customer_name: "Muster Karosserie GmbH",
  vehicle_plate: "W-123AB",
  sent_at: "2026-10-01T08:00:00.000Z",
  valid_until: "2026-10-15T08:00:00.000Z",
  decided_at: "2026-10-02T08:00:00.000Z",
  total_gross: "331.20",
  current_total_gross: "331.20",
  deviation_pct: "0.0",
  deviates: false,
  ...overrides,
});

const deviating = estimate(5, {
  current_total_gross: "456.00",
  deviation_pct: "37.7",
  deviates: true,
});
const informed = estimate(6, {
  current_total_gross: "456.00",
  deviation_pct: "37.7",
  deviates: false,
});
const plain = estimate(7);

/** Console errors, page errors and failed responses of the flow; the AC wants none. */
function collectErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console: ${message.text()}`);
  });
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("response", (response) => {
    if (response.status() >= 400)
      errors.push(`${response.status()} ${response.url()}`);
  });
  return errors;
}

/** The shell requests every page makes; mocked so that an error in the collected list is the list's own. */
async function mockShell(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher("/api/me/sites"), (route) =>
    route.fulfill(json([])),
  );
  await page.route(AutoCorePage.apiRouteMatcher("/api/saved-views"), (route) =>
    route.fulfill(json({ data: [] })),
  );
}

async function mockEstimates(page: Page, requests: URL[]) {
  await mockShell(page);
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/workshop/estimates/capped-count"),
    (route) =>
      route.fulfill(
        json(
          e2eCappedCountBody(
            new URL(route.request().url()).searchParams.get("deviating") ===
              "true"
              ? 1
              : 3,
          ),
        ),
      ),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/workshop/estimates"),
    (route) => {
      const url = new URL(route.request().url());
      requests.push(url);
      const rows =
        url.searchParams.get("deviating") === "true"
          ? [deviating]
          : [deviating, informed, plain];
      return route.fulfill(json(e2eCursorPageBody(rows, { limit: 50 })));
    },
  );
}

test.describe("Estimates list deviation (AUT-1928)", () => {
  for (const width of [1280, 375]) {
    test(`approved estimates show current total, deviation and the badge at ${width}px`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const errors = collectErrors(page);
      await mockEstimates(page, []);
      await new AutoCorePage(page, "").navigate(
        "/workshop/estimates?status=APPROVED",
      );

      const cells = page.getByTestId("estimate-deviation-cell");
      await expect(cells).toHaveCount(3);
      await expect(cells.first()).toContainText("456,00");
      await expect(cells.first()).toContainText("+37,7 %");
      await expect(cells.first().getByText("Weicht ab")).toBeVisible();
      await expect(cells.nth(1).getByText("Weicht ab")).toHaveCount(0);
      if (width === 375) await expectNoPageScroll(page);
      await cells.first().scrollIntoViewIfNeeded();
      await expect(cells.first()).toBeInViewport();
      expect(errors).toEqual([]);
      await testInfo.attach(`estimate-list-deviation-column-de-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });
  }

  test("the Weicht-ab filter asks the server and lists only the deviating estimate at 375px", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 900 });
    const requests: URL[] = [];
    const errors = collectErrors(page);
    await mockEstimates(page, requests);
    await new AutoCorePage(page, "").navigate(
      "/workshop/estimates?status=APPROVED",
    );
    await expect(page.getByTestId("estimate-deviation-cell")).toHaveCount(3);

    const chip = page.getByTestId("estimate-deviating-chip");
    expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await chip.click();

    await expect(chip).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("estimate-deviation-cell")).toHaveCount(1);
    expect(requests.at(-1)!.searchParams.get("deviating")).toBe("true");
    expect(requests.at(-1)!.searchParams.get("status")).toBe("APPROVED");
    await expectNoPageScroll(page);
    await chip.click();
    await expect(page.getByTestId("estimate-deviation-cell")).toHaveCount(3);
    await chip.click();
    await expect(page.getByTestId("estimate-deviation-cell")).toHaveCount(1);
    expect(errors).toEqual([]);
    await testInfo.attach("estimate-list-deviating-filter-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });

  test("an estimate with warranty and goodwill lines shows the approved amount and no badge at 375px", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 900 });
    const errors = collectErrors(page);
    await mockShell(page);
    await page.route(
      AutoCorePage.apiRouteMatcher("/api/workshop/estimates/capped-count"),
      (route) => route.fulfill(json(e2eCappedCountBody(1))),
    );
    await page.route(
      AutoCorePage.apiRouteMatcher("/api/workshop/estimates"),
      (route) =>
        route.fulfill(
          json(
            e2eCursorPageBody(
              [
                estimate(8, {
                  total_gross: "337.64",
                  current_total_gross: "337.64",
                }),
              ],
              { limit: 50 },
            ),
          ),
        ),
    );
    await new AutoCorePage(page, "").navigate(
      "/workshop/estimates?status=APPROVED",
    );

    const cell = page.getByTestId("estimate-deviation-cell");
    await expect(cell).toContainText("337,64");
    await expect(cell.getByText("Weicht ab")).toHaveCount(0);
    await expectNoPageScroll(page);
    await cell.scrollIntoViewIfNeeded();
    expect(errors).toEqual([]);
    await testInfo.attach("estimate-list-warranty-no-deviation-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });

  test("the Weicht-ab filter shows the empty state when nothing deviates at 375px", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 900 });
    await page.route(
      AutoCorePage.apiRouteMatcher("/api/workshop/estimates/capped-count"),
      (route) => route.fulfill(json(e2eCappedCountBody(0))),
    );
    await page.route(
      AutoCorePage.apiRouteMatcher("/api/workshop/estimates"),
      (route) => route.fulfill(json(e2eCursorPageBody([], { limit: 50 }))),
    );
    await new AutoCorePage(page, "").navigate(
      "/workshop/estimates?deviating=1",
    );

    await expect(page.getByTestId("estimate-deviating-chip")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(
      page.getByText("Keine Kostenvoranschläge für diese Auswahl."),
    ).toBeVisible();
    await testInfo.attach("estimate-list-deviating-filter-empty-de-375", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });
});
