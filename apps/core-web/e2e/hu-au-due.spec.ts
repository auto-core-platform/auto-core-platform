import { expect, test, type Page, type TestInfo } from "./fixtures/test";
import deVehicles from "../../../locales/de/vehicles.json" with { type: "json" };
import { AutoCorePage } from "./pom/AutoCorePage";
import { createMockListResponse } from "./utils/mock-factories";
import { mockScopeContextHandshake } from "./utils/scope-context-handshake";

/** AUT-4309: the German HU/AU due list and the conversion of imported SERVICE dates on a phone. */
const convert = deVehicles.huAu.convert;

const LIST_ROW = {
  id: "v-hu",
  make: "VW",
  model: "Golf",
  plate: "M-HU 100",
  customer: { first_name: "Erika", last_name: "Muster", type: "PRIVATE" },
  pickerl_due: {
    status: "DUE_SOON",
    due_month: "2027-01",
    rule_id: "de-hu-au",
    warnings: [],
  },
  phone_consent_allowed: false,
};

const SERVICE_DATE = (index: number) => ({
  notice_id: `notice-${index}`,
  vehicle_id: `vehicle-${index}`,
  plate: `M-SE ${index}`,
  vehicle: "VW Passat",
  customer_name: "Max Beispiel",
  due_date: "2027-03-31",
  due_mileage: null,
  external_ref: `ALT-${index}`,
  note: "HU laut Altsystem",
});

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, {
    body: await page.screenshot(),
    contentType: "image/png",
  });
}

test("WHEN a German site converts imported service dates on a phone THEN the picked dates are sent", async ({
  page,
}, testInfo) => {
  const converted: unknown[] = [];
  await page.setViewportSize({ width: 375, height: 812 });
  await mockScopeContextHandshake(page);
  await page.addInitScript(() =>
    window.localStorage.setItem("e2e-hu-au", "true"),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/vehicles/pickerl-due"),
    (route) => {
      const unknown =
        new URL(route.request().url()).searchParams.get("status") === "UNKNOWN";
      const rows = unknown ? [] : [LIST_ROW];
      return route.fulfill({ json: createMockListResponse(rows, rows.length) });
    },
  );
  await page.route(
    AutoCorePage.apiRouteMatcher("/api/vehicles/hu-au/service-dates"),
    (route) =>
      route.fulfill({
        json: { data: [SERVICE_DATE(1), SERVICE_DATE(2)], total: 2 },
      }),
  );
  await page.route("**/api/vehicles/hu-au/service-dates/convert", (route) => {
    converted.push(route.request().postDataJSON());
    return route.fulfill({ json: { converted: 2, skipped: 0 } });
  });

  await page.goto("/vehicles/pickerl-due");
  await expect(
    page.getByRole("heading", { name: deVehicles.pickerlDue.title_huAu }),
  ).toBeVisible();
  await expect(page.getByText("M-HU 100")).toBeVisible();
  await page
    .getByText("M-HU 100")
    .evaluate((element) => element.scrollIntoView({ block: "center" }));
  await attach(page, testInfo, "hu-au-due-list-de-375");

  await page.getByRole("button", { name: convert.open }).click();
  const dialog = page.getByRole("dialog", { name: convert.title });
  await dialog.getByRole("checkbox", { name: convert.selectAll }).click();
  const submit = dialog.getByRole("button", {
    name: convert.submit_other.replace("{{count}}", "2"),
  });
  await expect(submit).toBeEnabled();
  await expect
    .poll(async () => (await submit.boundingBox())?.height ?? 0)
    .toBeGreaterThanOrEqual(44);
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
  await attach(page, testInfo, "hu-au-convert-service-dates-de-375");

  await submit.click();
  await expect(
    page.getByText(convert.converted_other.replace("{{count}}", "2")),
  ).toBeVisible();
  await expect(dialog).toBeHidden();
  expect(converted).toEqual([{ notice_ids: ["notice-1", "notice-2"] }]);
});
