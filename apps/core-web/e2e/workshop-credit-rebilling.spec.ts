import { test, expect, type Page } from "@playwright/test";
import { AutoCorePage } from "./pom/AutoCorePage";
import { createMockWorkshopOrder } from "./utils/mock-factories";
import { flowErrors, json } from "./utils/stale-draft-world";
import { pageOverflow } from "./utils/phone-layout";
import deWorkshop from "../../../locales/de/workshop.json" with { type: "json" };
import deErrors from "../../../locales/de/errors.json" with { type: "json" };

const orderId = "wo-aut-4049";
const invoice = {
  id: "inv-old",
  invoice_number: "RE-2026-0088",
  status: "ISSUED",
  fully_credited_at: null,
  creditNotes: [] as unknown[],
};
const creditNotes = [{ id: "cn-1", credit_number: "GS-2026-0003" }];
const credited = `Rechnung ${invoice.invoice_number} gutgeschrieben`;
const issued = `Rechnung ${invoice.invoice_number}`;
const creditNoteLabel = `Gutschrift ${creditNotes[0].credit_number}`;

type Order = Record<string, unknown> & { status: string };

function order(overrides: Record<string, unknown>): Order {
  return {
    ...createMockWorkshopOrder({
      id: orderId,
      order_number: "WO-2026-4049",
      status: "COMPLETED",
    }),
    ...overrides,
  } as Order;
}

/** The order as the server holds it; a successful supplementary billing reopens it. */
async function mockOrder(page: Page, state: { order: Order }) {
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${orderId}`),
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(state.order),
      }),
  );
  await json(page, `/api/workshop/orders/${orderId}/estimates`, []);
}

async function open(page: Page) {
  await new AutoCorePage(page, deWorkshop.checkout.primaryAction).navigate(
    `/workshop/orders/${orderId}`,
  );
}

const notice = (page: Page) => page.getByTestId("order-billing-notice");

async function shot(
  page: Page,
  testInfo: import("@playwright/test").TestInfo,
  name: string,
) {
  await notice(page).scrollIntoViewIfNeeded();
  await testInfo.attach(name, {
    body: await page.screenshot(),
    contentType: "image/png",
  });
}

async function expectPhoneLayout(page: Page, width: number) {
  if (width >= 768) return;
  expect(await pageOverflow(page)).toBe(0);
  for (const link of await notice(page).getByRole("link").all()) {
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
}

for (const width of [375, 1280]) {
  test.describe(`Billing after a credit note (AUT-4049) at ${width}px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 812 });
    });

    test("WHEN the invoice was credited in full THEN the order shows both documents and offers Neu abrechnen", async ({
      page,
    }, testInfo) => {
      const errors = flowErrors(page);
      await mockOrder(page, {
        order: order({
          billing_round: 1,
          invoice: null,
          invoices: [
            {
              ...invoice,
              fully_credited_at: "2026-01-20T10:00:00.000Z",
              creditNotes,
            },
          ],
        }),
      });
      await open(page);

      await expect(
        notice(page).getByRole("link", { name: credited }),
      ).toHaveAttribute("href", "/sales/invoices/inv-old");
      await expect(
        notice(page).getByRole("link", { name: creditNoteLabel }),
      ).toHaveAttribute("href", "/finance/credit-notes/cn-1");
      await expect(
        page.getByRole("button", {
          name: deWorkshop.checkout.rebill,
          exact: true,
        }),
      ).toBeEnabled();
      await expectPhoneLayout(page, width);
      await shot(page, testInfo, `aut-4049-credited-rebill-de-${width}`);
      expect(errors()).toEqual([]);
    });

    test("WHEN the invoice was credited in part THEN the order stays invoiced and shows the credit note", async ({
      page,
    }, testInfo) => {
      const errors = flowErrors(page);
      await mockOrder(page, {
        order: order({
          status: "INVOICED",
          invoice,
          invoices: [{ ...invoice, creditNotes }],
        }),
      });
      await open(page);

      await expect(
        notice(page).getByRole("link", { name: issued, exact: true }),
      ).toBeVisible();
      await expect(
        notice(page).getByRole("link", { name: creditNoteLabel }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", {
          name: deWorkshop.checkout.rebill,
          exact: true,
        }),
      ).toHaveCount(0);
      await expectPhoneLayout(page, width);
      await shot(
        page,
        testInfo,
        `aut-4049-partial-credit-stays-invoiced-de-${width}`,
      );
      expect(errors()).toEqual([]);
    });

    test("WHEN Nachberechnen is confirmed THEN the order reopens and only new lines are invoiced", async ({
      page,
    }, testInfo) => {
      const errors = flowErrors(page);
      const state = {
        order: order({ status: "INVOICED", invoice, invoices: [invoice] }),
      };
      await mockOrder(page, state);
      await page.route(
        AutoCorePage.apiRouteMatcher(
          `/api/workshop/orders/${orderId}/supplementary-billing`,
        ),
        (route) => {
          const lines = createMockWorkshopOrder({
            id: orderId,
          }).tasks[0].lineItems.map((line: { id: string }) => line.id);
          const reopened = order({
            billing_round: 1,
            invoice: null,
            invoices: [invoice],
            billedLineItemIds: lines,
          });
          reopened.tasks = (
            reopened.tasks as Array<{ lineItems: unknown[] }>
          ).map((task, index) =>
            index === 0
              ? {
                  ...task,
                  lineItems: [
                    ...task.lineItems,
                    {
                      id: "line-new",
                      type: "LABOR",
                      itemNo: "LAB-9",
                      description: "Forgotten hour",
                      qty: 1,
                      unitPrice: 90,
                    },
                  ],
                }
              : task,
          );
          state.order = reopened;
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ id: orderId, status: "COMPLETED" }),
          });
        },
      );
      await open(page);

      await notice(page)
        .getByRole("button", { name: deWorkshop.billingNotice.supplementary })
        .click();
      const dialog = page.getByRole("alertdialog");
      await expect(
        dialog.getByText(deWorkshop.billingNotice.supplementaryDescription),
      ).toBeVisible();
      await testInfo.attach(`aut-4049-supplementary-confirm-de-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      await dialog
        .getByRole("button", {
          name: deWorkshop.billingNotice.supplementaryConfirm,
        })
        .click();

      await expect(
        notice(page).getByText(deWorkshop.billingNotice.onlyNew),
      ).toBeVisible();
      // One new hour at 90 net; the billed lines are left out.
      await expect(page.getByTestId("checkout-net")).toContainText("90,00");
      await expectPhoneLayout(page, width);
      await shot(page, testInfo, `aut-4049-supplementary-only-new-de-${width}`);
      expect(errors()).toEqual([]);
    });

    test("WHEN there is nothing new to bill THEN creating the draft says so", async ({
      page,
    }, testInfo) => {
      const errors = flowErrors(page);
      const lines = createMockWorkshopOrder({ id: orderId }).tasks.flatMap(
        (task: { lineItems: Array<{ id: string }> }) =>
          task.lineItems.map((line) => line.id),
      );
      await mockOrder(page, {
        order: order({
          billing_round: 1,
          invoice: null,
          invoices: [invoice],
          billedLineItemIds: lines,
        }),
      });
      await page.route(
        AutoCorePage.apiRouteMatcher("/api/invoices/drafts"),
        (route) =>
          route.fulfill({
            status: 409,
            contentType: "application/json",
            body: JSON.stringify({
              code: "WORKSHOP_ORDER_NOTHING_NEW_TO_BILL",
              message: "Every line of this order is already invoiced.",
            }),
          }),
      );
      await open(page);
      await page
        .getByRole("button", {
          name: deWorkshop.checkout.primaryAction,
          exact: true,
        })
        .click();
      await page
        .getByRole("button", {
          name: deWorkshop.checkoutSummary.createDraft,
          exact: true,
        })
        .click();

      await expect(
        page
          .getByText(deErrors.codes.WORKSHOP_ORDER_NOTHING_NEW_TO_BILL)
          .first(),
      ).toBeVisible();
      // The toast fades in; capture it once it is fully opaque.
      await expect(page.locator("[data-sonner-toast]").first()).toHaveCSS(
        "opacity",
        "1",
      );
      await testInfo.attach(`aut-4049-nothing-new-to-bill-de-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
      expect(errors()).toEqual([]);
    });
  });
}
