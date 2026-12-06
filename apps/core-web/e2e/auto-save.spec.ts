import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import {
  createMockCustomer,
  createMockListResponse,
  createMockPurchaseBill,
  createMockSalesOrder,
  createMockVendor,
} from './utils/mock-factories';
import { DE_FINANCE } from './helpers/de-finance';
import { DE_STATUS } from './helpers/de-enums';

/** Prisma Decimal columns reach the browser as JSON strings. */
const decimalStringLines = [
  {
    id: 'line-decimal-1',
    purchase_invoice_id: 'bill-save-test-123',
    purchase_order_item_id: null,
    description: 'Oil Filter',
    quantity: '6.00',
    unit_price: '18.50',
    tax_rate: '20',
    line_total: '111.00',
  },
];

/** Collects console errors and failing purchase-invoice responses of a flow. */
function trackFlowErrors(page: Page) {
  const consoleErrors: string[] = [];
  const failedResponses: string[] = [];
  page.on('console', (msg) => {
    // Resource-load errors of unmocked endpoints are not part of this flow;
    // failing purchase-invoice calls are tracked via failedResponses below.
    if (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource')) {
      consoleErrors.push(msg.text());
    }
  });
  page.on('response', (res) => {
    if (res.url().includes('/api/purchase-invoices') && res.status() >= 400) {
      failedResponses.push(`${res.request().method()} ${res.url()} ${res.status()}`);
    }
  });
  return { consoleErrors, failedResponses };
}

function expectNumericItems(body: { items: Array<Record<string, unknown>> }) {
  const [item] = body.items;
  expect(typeof item.taxRate).toBe('number');
  expect(typeof item.quantity).toBe('number');
  expect(typeof item.unitPrice).toBe('number');
  expect(item).toMatchObject({ taxRate: 20, quantity: 6, unitPrice: 18.5 });
}

/**
 * Auto-Save Hardening Suite
 *
 * Golden Rule: Complex document forms (Purchase Bills, Sales Orders, etc.) MUST
 * use a Debounced Form-Level Auto-Save (750 ms) and show a "Saving…" → "Saved"
 * visual indicator to confirm the save cycle.
 *
 * Pattern enforced here:
 *   1. Mock API BEFORE navigating (network isolation — mock-first-then-navigate).
 *   2. Trigger a field change to start the debounce timer.
 *   3. Use `AutoCorePage.waitForAutoSave` to verify the complete Saving → network
 *      round-trip → Saved cycle.
 */
test.describe('Blueprint: Auto-Save Hardening', () => {
  const BILL_ID = 'bill-save-test-123';
  const VENDOR_ID = 'vendor-auto-save-123';

  test('should auto-save a Purchase Bill field change after the debounce', async ({
    page,
  }, testInfo) => {
    const flowErrors = trackFlowErrors(page);
    const patchBodies: Array<{ items: Array<Record<string, unknown>> }> = [];
    const corePage = new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create);

    const initialBill = createMockPurchaseBill({
      id: BILL_ID,
      vendor_invoice_number: 'B-OLD-123',
      vendor: createMockVendor({ id: VENDOR_ID, name: 'Bosch Automotive' }),
      lines: decimalStringLines,
    });
    const vendor = createMockVendor({
      id: VENDOR_ID,
      name: 'Bosch Automotive',
      supportedBrands: [{ id: 1, name: 'Bosch' }],
    });

    // ── Step 1: Register all mocks BEFORE navigating ────────────────────────

    // GET /api/purchase-invoices/:id  →  return the initial DRAFT bill
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}`),
      async (route) => {
        if (route.request().method() === 'PATCH') {
          patchBodies.push(route.request().postDataJSON());
          await new Promise((resolve) => setTimeout(resolve, 150));

          // PATCH: auto-save — return the updated bill
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              ...initialBill,
              vendor_invoice_number: 'B-NEW-789',
            }),
          });
        } else {
          // GET: initial load
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(initialBill),
          });
        }
      },
    );

    // GET /api/vendors/:id  →  vendor detail (loaded by the bill form)
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(vendor),
        });
      },
    );

    // GET /api/vendors  →  vendor combobox list
    await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([vendor])),
      });
    });

    // GET /api/vendors/:id/unbilled-receipts  →  no pending receipts for this bill
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([]),
        });
      },
    );

    // ── Step 2: Navigate (network-idle is handled by corePage.navigate) ──────
    await corePage.navigate(`/purchase-bills/${BILL_ID}`);

    // ── Step 3: Confirm the form loaded with the initial value ──────────────
    const input = page.getByLabel(DE_FINANCE.purchaseBills.form.vendorBillNumber);
    await expect(input).toBeVisible();
    await expect(input).toHaveValue('B-OLD-123');

    // ── Step 4: Start the auto-save listener BEFORE filling the field ────────
    // waitForAutoSave registers a network response listener internally, so we
    // must create the promise BEFORE triggering the fill.  Filling the field
    // starts the 750 ms debounce; the listener will catch the PATCH request
    // that fires after the debounce elapses.
    const autoSavePromise = corePage.waitForAutoSave('/api/purchase-invoices');
    await input.fill('B-NEW-789');

    // ── Step 5: Verify the complete Saving → network round-trip → Saved cycle
    await autoSavePromise;

    // Extra assertion: the field should reflect the saved value
    await expect(input).toHaveValue('B-NEW-789');

    // AUT-1519: the Decimal-string tax rate of the loaded draft is sent as a number.
    expect(patchBodies.length).toBeGreaterThan(0);
    expectNumericItems(patchBodies[patchBodies.length - 1]);
    expect(flowErrors.failedResponses).toEqual([]);
    expect(flowErrors.consoleErrors).toEqual([]);
    await testInfo.attach('purchase-bill-autosave-decimal-lines-saved-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('should book a reopened draft with Decimal-string lines', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page);
    const vendor = createMockVendor({
      id: VENDOR_ID,
      name: 'Bosch Automotive',
      supportedBrands: [{ id: 1, name: 'Bosch' }],
    });
    const draftBill = createMockPurchaseBill({
      id: BILL_ID,
      vendor_invoice_number: 'B-BOOK-1',
      vendor,
      lines: decimalStringLines,
    });
    let posted = false;
    const sentItems: Array<{ items: Array<Record<string, unknown>> }> = [];

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}/post`),
      async (route) => {
        posted = true;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ...draftBill, status: 'POSTED' }),
        });
      },
    );
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}`),
      async (route) => {
        if (route.request().method() === 'PATCH') {
          sentItems.push(route.request().postDataJSON());
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ...draftBill, status: posted ? 'POSTED' : 'DRAFT' }),
        });
      },
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(vendor) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([vendor])),
      }),
    );
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`),
      (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) }),
    );

    const corePage = new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create);
    await corePage.navigate(`/purchase-bills/${BILL_ID}`);
    await page.getByRole('button', { name: DE_FINANCE.actions.postBill }).click();
    await expect(page.getByText(DE_FINANCE.purchaseBills.form.postConfirmTitle)).toBeVisible();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: DE_FINANCE.actions.postBill })
      .click();

    await expect(page.getByText(DE_STATUS.POSTED).first()).toBeVisible();
    expect(sentItems.length).toBeGreaterThan(0);
    expectNumericItems(sentItems[0]);
    expect(flowErrors.failedResponses).toEqual([]);
    expect(flowErrors.consoleErrors).toEqual([]);
    await testInfo.attach('purchase-bill-booked-status-gebucht-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('should auto-save a draft Sales Order after the debounce', async ({ page }) => {
    const corePage = new AutoCorePage(page, 'Sales Order');
    const customer = createMockCustomer({
      id: 'cust-auto-save-123',
      first_name: 'Ada',
      last_name: 'Lovelace',
    });
    const createdOrder = createMockSalesOrder({
      id: 'so-save-test-123',
      order_number: 'SO-2026-0500',
      status: 'DRAFT',
      customer,
    });

    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([customer])),
      });
    });

    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([])),
      });
    });

    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), async (route) => {
      if (route.request().method() === 'POST') {
        await new Promise((resolve) => setTimeout(resolve, 150));
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify(createdOrder),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([])),
      });
    });

    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/sales-orders/${createdOrder.id}`),
      async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 150));
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(createdOrder),
        });
      },
    );

    await corePage.navigate('/sales-orders/new');

    const autoSavePromise = corePage.waitForAutoSave('/api/sales-orders');
    await page.getByRole('combobox').click();
    await page.getByRole('option', { name: /Ada Lovelace/i }).click();
    await autoSavePromise;
  });
});
