import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import {
  createMockCustomer,
  createMockFinanceSettings,
  createMockWorkshopOrder,
} from "./utils/mock-factories";
import { controlsShorterThan44 } from "./utils/phone-layout";
import deWorkshop from "../../../locales/de/workshop.json" with { type: "json" };
import deEnums from "../../../locales/de/enums.json" with { type: "json" };

/** AUT-640: cost bearer per task on the workshop order, only visible when split invoicing is on. */
const ORDER_ID = "wo-split";
const TASK_ID = "TASK-SPLIT-1";

async function mockJson(page: Page, path: string | RegExp, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  });
}

function order(costBearer: string, lineItems?: object[]) {
  const base = createMockWorkshopOrder({
    id: ORDER_ID,
    order_number: "WO-2026-0640",
    status: "INTAKE",
    customer: createMockCustomer({
      id: "cust-split",
      first_name: "Max",
      last_name: "Muster",
    }),
  });
  return {
    ...base,
    customer_id: "cust-split",
    tasks: base.tasks.map((task) => ({
      ...task,
      id: TASK_ID,
      cost_bearer: costBearer,
      ...(lineItems ? { lineItems, lineItemsVersion: 1 } : {}),
    })),
  };
}

async function openOrderTask(
  page: Page,
  options: {
    flag: boolean;
    costBearer?: string;
    onPatch?: (body: unknown) => void;
    /** AUT-4749: lines whose price would change; none = no question. */
    priceLines?: unknown[];
    lineItems?: object[];
  },
) {
  let current = options.costBearer ?? "CUSTOMER";
  await page.addInitScript(() =>
    window.localStorage.setItem("e2e-active-role", "ADMIN"),
  );
  await mockJson(page, "/api/finance/settings", {
    ...createMockFinanceSettings(),
    split_invoicing_enabled: options.flag,
  });
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`),
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(order(current, options.lineItems)),
      }),
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(
      `/api/workshop/orders/${ORDER_ID}/tasks/${TASK_ID}`,
    ),
    async (route) => {
      const body = route.request().postDataJSON() as { costBearer?: string };
      options.onPatch?.(body);
      if (body.costBearer) current = body.costBearer;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(order(current, options.lineItems)),
      });
    },
  );
  await page.route(
    AutoCorePage.apiRouteMatcher(
      `/api/workshop/orders/${ORDER_ID}/tasks/${TASK_ID}/price-change/preview`,
    ),
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          state: "state-1",
          lines: options.priceLines ?? [],
          oldTotal: "300.00",
          newTotal: "232.00",
          unresolved: [],
        newTotalWithManual: "232.00",
        }),
      }),
  );
  await mockJson(page, `/api/workshop/orders/${ORDER_ID}/estimates`, {
    data: [],
  });
  await mockJson(page, `/api/workshop/orders/${ORDER_ID}/communications`, {
    data: [],
  });
  await mockJson(page, "/api/workshop/resources", { mechanics: [], bays: [] });
  await mockJson(page, "/api/me/sites", []);
  await mockJson(page, /\/api\/tyre-sets\/by-(vehicle|customer)\/.*/, []);
  await new AutoCorePage(page, "Order").navigate(
    `/workshop/orders/${ORDER_ID}`,
  );
  await page
    .locator('[data-workshop-task-row="true"]')
    .first()
    .getByText("General Inspection")
    .click();
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, {
    body: await page.screenshot(),
    contentType: "image/png",
  });
}

const PRICE_LINES = [
  {
    lineId: "PAD",
    itemNo: "PAD",
    description: "Bremsbelag vorne, Originalteil",
    manual: false,
    oldUnitPrice: "100.00",
    newUnitPrice: "92.00",
    oldDiscountPercent: null,
    newDiscountPercent: null,
  },
  {
    lineId: "LAB",
    itemNo: "LAB",
    description: "Bremsbeläge erneuern",
    manual: false,
    oldUnitPrice: "100.00",
    newUnitPrice: "70.00",
    oldDiscountPercent: null,
    newDiscountPercent: null,
  },
];

const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
] as const;

test.describe("Cost bearer per task (AUT-640)", () => {
  for (const viewport of VIEWPORTS) {
    test(`${viewport.width}px: flag ON shows the cost bearer and a change is saved (DE)`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      const patches: unknown[] = [];
      await openOrderTask(page, {
        flag: true,
        onPatch: (body) => patches.push(body),
      });

      const control = page.getByTestId(`task-cost-bearer-${TASK_ID}`);
      await expect(
        control.getByText(deWorkshop.taskList.costBearer),
      ).toBeVisible();
      const select = control.getByRole("combobox", {
        name: deWorkshop.taskList.costBearer,
      });
      await expect(select).toHaveText(deEnums.costBearer.CUSTOMER);

      await select.click();
      await page
        .getByRole("option", { name: deEnums.costBearer.WARRANTY })
        .click();
      await expect(select).toHaveText(deEnums.costBearer.WARRANTY);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      expect(patches).toContainEqual(
        expect.objectContaining({ costBearer: "WARRANTY" }),
      );
      await attach(
        page,
        testInfo,
        `task-cost-bearer-warranty-de-${viewport.width}`,
      );
      if (viewport.width < 600) {
        expect(await controlsShorterThan44(control)).toEqual([]);
      }
    });
  }

  test("375px: a changed price is asked about with old and new amount before the payer changes (DE)", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(VIEWPORTS[0]);
    const patches: unknown[] = [];
    await openOrderTask(page, {
      flag: true,
      priceLines: PRICE_LINES,
      onPatch: (body) => patches.push(body),
    });

    await page
      .getByTestId(`task-cost-bearer-${TASK_ID}`)
      .getByRole("combobox", { name: deWorkshop.taskList.costBearer })
      .click();
    await page
      .getByRole("option", { name: deEnums.costBearer.WARRANTY })
      .click();

    const dialog = page.getByRole("dialog");
    const take = dialog.getByRole("button", {
      name: deWorkshop.payerPrices.take,
    });
    await expect(take).toBeFocused();
    await expect(dialog.getByTestId("payer-prices-lines")).toContainText(
      "Bremsbelag vorne, Originalteil",
    );
    expect(patches).toEqual([]);
    expect(await controlsShorterThan44(dialog)).toEqual([]);
    await attach(page, testInfo, "payer-prices-dialog-de-375");

    await take.click();
    await expect(dialog).toHaveCount(0);
    expect(patches).toContainEqual(
      expect.objectContaining({
        costBearer: "WARRANTY",
        priceDecision: expect.objectContaining({
          choice: "NEW",
          state: "state-1",
        }),
      }),
    );
  });

  test("375px: a 50 % customer share on one line shows both amounts and is saved (DE)", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(VIEWPORTS[0]);
    const line = {
      id: "LINE-OIL",
      type: "PART",
      itemNo: "OIL-1",
      description: "Motoröl",
      qty: 1,
      unitPrice: 100,
    };
    let saved: Record<string, unknown> | undefined;
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("response", (response) => {
      if (/\/(line-items|finance\/settings)/.test(response.url()) && response.status() >= 400) {
        errors.push(`${response.status()} ${response.url()}`);
      }
    });
    const lineItems = [line];
    await page.route(
      AutoCorePage.apiRouteMatcher(
        `/api/workshop/orders/${ORDER_ID}/tasks/${TASK_ID}/line-items`,
      ),
      async (route) => {
        saved = (route.request().postDataJSON() as { items: Record<string, unknown>[] }).items[0];
        lineItems[0] = { ...line, ...saved };
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(order("CUSTOMER", lineItems)),
        });
      },
    );
    await openOrderTask(page, { flag: true, lineItems });
    const editor = page.locator(`[data-workshop-task-editor="${TASK_ID}"]`);
    await editor
      .getByRole("button", { name: deWorkshop.taskLineEditor.lineMenu.replace("{{name}}", "Motoröl") })
      .click();
    await page.getByRole("menuitem", { name: deWorkshop.taskLineEditor.showDetails }).click();

    const row = editor.locator('[data-line-item-id="LINE-OIL"]');
    await row
      .getByRole("combobox", { name: deWorkshop.taskLineEditor.bearer.aria.replace("{{name}}", "Motoröl") })
      .selectOption("GOODWILL");
    const share = row.getByRole("textbox", {
      name: deWorkshop.taskLineEditor.bearer.shareAria.replace("{{name}}", "Motoröl"),
    });
    await share.fill("50");
    await share.press("Enter");

    await expect(row.getByTestId("line-split-LINE-OIL")).toHaveText(
      /Kunde €\s50,00 · Kulanz €\s50,00 netto/,
    );
    await expect.poll(() => saved).toMatchObject({ costBearer: "GOODWILL", customerSharePct: 50 });
    expect(await controlsShorterThan44(row.getByTestId("line-split-LINE-OIL").locator(".."))).toEqual([]);
    await row.getByTestId("line-split-LINE-OIL").scrollIntoViewIfNeeded();
    await attach(page, testInfo, "line-cost-bearer-share-de-375");
    expect(errors).toEqual([]);
  });

  test("flag OFF keeps today's screen without the cost bearer", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openOrderTask(page, { flag: false });
    await expect(page.getByTestId(`task-details-${TASK_ID}`)).toBeVisible();
    await expect(page.getByTestId(`task-cost-bearer-${TASK_ID}`)).toHaveCount(
      0,
    );
    await attach(page, testInfo, "task-cost-bearer-flag-off-de-1280");
  });
});
