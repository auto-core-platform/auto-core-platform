import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import {
  createMockCustomer,
  createMockFinanceSettings,
  createMockWorkshopOrder,
} from "./utils/mock-factories";
import { controlsShorterThan44 } from "./utils/phone-layout";
import deWorkshop from "../../../locales/de/workshop.json" with { type: "json" };
import enWorkshop from "../../../locales/en/workshop.json" with { type: "json" };

/** AUT-4047: an order with four cost bearers shows who pays what, with every invoice and open draft. */
const ORDER_ID = "wo-bearers";
const BEARERS = [
  ["CUSTOMER", 100],
  ["WARRANTY", 200],
  ["GOODWILL", 300],
  ["INTERNAL", 100],
] as const;

type Stage = "none" | "drafts" | "customerIssued";

const invoicesAt = (stage: Stage) =>
  stage === "none"
    ? []
    : (["CUSTOMER", "WARRANTY", "GOODWILL"] as const).map((bearer, index) => ({
        id: `inv-${bearer.toLowerCase()}`,
        draft_number: `RE-D-${83 + index}`,
        invoice_number:
          stage === "customerIssued" && bearer === "CUSTOMER" ? "RE-2026-0083" : null,
        status:
          stage === "customerIssued" && bearer === "CUSTOMER" ? "ISSUED" : "DRAFT",
        cost_bearer: bearer,
      }));

function order(stage: Stage, onlyCustomer: boolean) {
  const bearers = onlyCustomer ? BEARERS.slice(0, 1) : BEARERS;
  return {
    ...createMockWorkshopOrder({
      id: ORDER_ID,
      order_number: "WO-2026-4047",
      status: "COMPLETED",
      customer: createMockCustomer({ id: "cust-4047", first_name: "Max", last_name: "Muster" }),
    }),
    customer_id: "cust-4047",
    tasks: bearers.map(([bearer, net], index) => ({
      id: `TASK-${index + 1}`,
      title: `Task ${index + 1}`,
      done: true,
      status: "DONE",
      cost_bearer: bearer,
      mechanicNotes: "",
      lineItems: [
        { id: `line-${index + 1}`, type: "LABOR", itemNo: `LAB-${index + 1}`, description: `Labor ${index + 1}`, qty: 1, unitPrice: net },
      ],
    })),
    invoices: invoicesAt(stage),
    invoice: invoicesAt(stage)[0] ?? null,
  };
}

const group = (cost_bearer: string, net: number) => ({
  cost_bearer,
  total_net: net.toFixed(2),
  total_tax: (net * 0.2).toFixed(2),
  total_gross: (net * 1.2).toFixed(2),
  payer_missing: false,
});

const SUMMARY = {
  split_invoicing: true,
  internal_net: "100.00",
  groups: [group("CUSTOMER", 100), group("WARRANTY", 200), group("GOODWILL", 300)],
};

const PROPOSALS = ["WARRANTY", "GOODWILL"].map((cost_bearer, index) => ({
  task_id: `TASK-${index + 2}`,
  cost_bearer,
  payer_customer_id: "cust-maker",
  payer_name: "Hersteller GmbH",
  source: "SETTING",
}));
const PAYER_OPTIONS = { task_proposals: PROPOSALS, task_payers: [], possible_payers: [] };

async function mockJson(page: Page, path: string | RegExp, body: unknown, status = 200) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  });
}

/** Collects script errors and failed answers of the billing flow; other page sections are not mocked here. */
function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (message) => {
    // Failed requests are judged by their URL below.
    if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) {
      errors.push(message.text());
    }
  });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", (response) => {
    if (/\/api\/(invoices|sales)\//.test(response.url()) && response.status() >= 400) {
      errors.push(`${response.status()} ${response.url()}`);
    }
  });
  return errors;
}

async function openOrder(
  page: Page,
  options: { stage: Stage; onlyCustomer?: boolean; summaryStatus?: number; language?: "de" | "en" },
) {
  await page.addInitScript((language) => {
    window.localStorage.setItem("e2e-active-role", "ADMIN");
    window.localStorage.setItem("acp:ui-language", language);
  }, options.language ?? "de");
  const summaryCalls: string[] = [];
  await mockJson(page, "/api/finance/settings", { ...createMockFinanceSettings(), split_invoicing_enabled: true });
  await mockJson(page, `/api/workshop/orders/${ORDER_ID}`, order(options.stage, options.onlyCustomer ?? false));
  await mockJson(page, `/api/invoices/workshop-orders/${ORDER_ID}/payer-options`, PAYER_OPTIONS);
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/invoices/workshop-orders/${ORDER_ID}/cost-bearers`),
    (route) => {
      summaryCalls.push(route.request().url());
      const status = options.summaryStatus ?? 200;
      return route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify(status === 200 ? SUMMARY : { message: "boom" }),
      });
    },
  );
  const [customer] = invoicesAt(options.stage);
  if (customer) {
    const issued = customer.status === "ISSUED";
    await mockJson(page, `/api/sales/invoices/${customer.id}`, {
      ...customer,
      total_net: "100.00",
      total_tax: "20.00",
      total_gross: "120.00",
      tax_breakdown: issued ? [{ rate: 20, net: "100.00", tax: "20.00" }] : [],
      items: [],
    });
  }
  await mockJson(page, `/api/workshop/orders/${ORDER_ID}/estimates`, { data: [] });
  await mockJson(page, `/api/workshop/orders/${ORDER_ID}/communications`, { data: [] });
  await mockJson(page, "/api/workshop/resources", { mechanics: [], bays: [] });
  await mockJson(page, "/api/me/sites", []);
  await mockJson(page, /\/api\/tyre-sets\/by-(vehicle|customer)\/.*/, []);
  await new AutoCorePage(page, "Order").navigate(`/workshop/orders/${ORDER_ID}`);
  return { summaryCalls };
}

const openBilling = (page: Page, label: string) =>
  page.getByRole("button", { name: label, exact: true }).click();

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: "image/png" });
}

const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
] as const;

test.describe("Billing per cost bearer (AUT-4047)", () => {
  for (const viewport of VIEWPORTS) {
    test(`${viewport.width}px: before the drafts every payer's sum and the customer amount show (DE)`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);
      const errors = watchErrors(page);
      await openOrder(page, { stage: "none" });

      await expect(page.getByTestId("checkout-gross")).toContainText("120,00");
      await expect(page.getByTestId("checkout-gross")).not.toContainText("840,00");
      await openBilling(page, deWorkshop.checkout.primaryAction);
      const totals = page.getByTestId("cost-bearer-totals");
      await expect(totals.getByTestId("cost-bearer-CUSTOMER")).toContainText(deWorkshop.costBearers.customerPays);
      await expect(totals.getByTestId("cost-bearer-CUSTOMER")).toContainText("120,00");
      await expect(totals.getByTestId("cost-bearer-WARRANTY")).toContainText("240,00");
      await expect(totals.getByTestId("cost-bearer-GOODWILL")).toContainText("360,00");
      await expect(totals.getByTestId("cost-bearer-INTERNAL")).toContainText(deWorkshop.costBearers.internal);
      // The card itself: on a phone it is taller than what the sticky bars leave visible.
      await testInfo.attach(`cost-bearers-before-draft-de-${viewport.width}`, {
        body: await totals.screenshot(),
        contentType: "image/png",
      });
      expect(errors).toEqual([]);
    });

    test(`${viewport.width}px: all drafts are listed on the order with number, status and link (DE)`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);
      const errors = watchErrors(page);
      await openOrder(page, { stage: "drafts" });

      const list = page.getByTestId("order-invoices");
      for (const [bearer, number] of [["customer", "RE-D-83"], ["warranty", "RE-D-84"], ["goodwill", "RE-D-85"]]) {
        const link = list.getByTestId(`order-invoice-inv-${bearer}`);
        await expect(link).toContainText(number);
        await expect(link).toHaveAttribute("href", `/sales/invoices/inv-${bearer}`);
      }
      await expect(list.getByText("Entwurf", { exact: true })).toHaveCount(3);
      if (viewport.width < 600) expect(await controlsShorterThan44(list)).toEqual([]);
      await list.scrollIntoViewIfNeeded();
      await attach(page, testInfo, `cost-bearers-drafts-listed-de-${viewport.width}`);
      expect(errors).toEqual([]);
    });

    test(`${viewport.width}px: after the customer invoice the footer names the open drafts and the order lists them (DE)`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);
      const errors = watchErrors(page);
      await openOrder(page, { stage: "customerIssued" });

      await expect(page.locator("#workshop-order-main-reason")).toHaveText("2 Entwürfe noch offen");
      const list = page.getByTestId("order-invoices");
      await expect(list).toContainText("RE-D-84");
      await expect(list).toContainText("RE-D-85");
      await expect(page.getByTestId("checkout-gross")).toContainText("120,00");
      await attach(page, testInfo, `cost-bearers-next-step-open-drafts-de-${viewport.width}`);
      expect(errors).toEqual([]);
    });
  }

  test("the same billing view in English", async ({ page }, testInfo) => {
    await page.setViewportSize(VIEWPORTS[1]);
    await openOrder(page, { stage: "drafts", language: "en" });
    await openBilling(page, enWorkshop.checkout.primaryAction);
    const totals = page.getByTestId("cost-bearer-totals");
    await expect(totals).toContainText(enWorkshop.costBearers.customerPays);
    await expect(totals).toContainText(enWorkshop.costBearers.internal);
    await totals.scrollIntoViewIfNeeded();
    await attach(page, testInfo, "cost-bearers-billing-en-1280");
  });

  test("a failed read shows no order total as the price and offers a reload", async ({ page }, testInfo) => {
    await page.setViewportSize(VIEWPORTS[0]);
    await openOrder(page, { stage: "none", summaryStatus: 500 });
    await openBilling(page, deWorkshop.checkout.primaryAction);
    const retry = page.getByRole("button", { name: deWorkshop.costBearers.retry });
    await expect(retry).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("checkout-gross")).not.toContainText("840,00");
    await retry.scrollIntoViewIfNeeded();
    await attach(page, testInfo, "cost-bearers-load-error-de-375");
  });

  test("an order only the customer pays stays as before, without an invoice list", async ({ page }, testInfo) => {
    await page.setViewportSize(VIEWPORTS[1]);
    const errors = watchErrors(page);
    const { summaryCalls } = await openOrder(page, { stage: "none", onlyCustomer: true });
    await openBilling(page, deWorkshop.checkout.primaryAction);
    await expect(page.getByTestId("checkout-gross")).toContainText("120,00");
    await expect(page.getByTestId("cost-bearer-totals")).toHaveCount(0);
    await expect(page.getByTestId("order-invoices")).toHaveCount(0);
    expect(summaryCalls).toEqual([]);
    await attach(page, testInfo, "cost-bearers-customer-only-de-1280");
    expect(errors).toEqual([]);
  });
});
