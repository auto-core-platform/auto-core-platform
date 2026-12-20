import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockListResponse, createMockPurchaseBill, createMockVendor } from './utils/mock-factories';
import { DE_FINANCE } from './helpers/de-finance';
import { trackFlowErrors } from './helpers/flow-errors';

/** AUT-2878: posting a bill dated in a locked month is rejected; the toast names the lock date and the next step. */
const BILL_ID = 'bill-post-locked-2878';
const VENDOR_ID = 'vendor-post-locked-2878';
const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
] as const;

async function json(page: Page, path: string, body: unknown, status = 200) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

for (const viewport of VIEWPORTS) {
  test.describe(`Bill post in a locked month (AUT-2878) ${viewport.width}px`, () => {
    test.use({ viewport });

    test('422 FISCAL_PERIOD_LOCKED shows lock date and next step in the toast', async ({ page }, testInfo) => {
      const flowErrors = trackFlowErrors(page);
      const vendor = createMockVendor({ id: VENDOR_ID, name: 'Mahle' });
      const bill = {
        ...createMockPurchaseBill({
          id: BILL_ID,
          vendor,
          total_amount: '10.00',
          lines: [{ id: 'l-1', description: 'Oil filter', quantity: '1', unit_price: '10', tax_rate: 0, purchase_order_item_id: null }],
        }),
        invoice_date: '2026-11-14',
      };
      await json(page, `/api/purchase-invoices/${BILL_ID}`, bill);
      await json(page, `/api/purchase-invoices/${BILL_ID}/post`, {
        code: 'FISCAL_PERIOD_LOCKED',
        message: 'locked',
        lockDay: '2026-11-30',
        statusCode: 422,
      }, 422);
      await json(page, `/api/vendors/${VENDOR_ID}`, vendor);
      await json(page, '/api/vendors', createMockListResponse([vendor]));
      await json(page, `/api/vendors/${VENDOR_ID}/unbilled-receipts`, []);
      await json(page, '/api/inventory', createMockListResponse([]));
      await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate(`/purchase-bills/${BILL_ID}`);

      await page.getByRole('button', { name: DE_FINANCE.actions.postBill }).first().click();
      await page.getByRole('alertdialog').getByRole('button', { name: DE_FINANCE.actions.postBill }).click();

      const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'Sperrdatum 30.11.2026' });
      await expect(toast).toContainText('Rechnungsdatum im offenen Monat wählen');
      // Let the toast finish sliding in so the capture shows it fully opaque and inside the viewport.
      await expect(toast).toBeInViewport({ ratio: 1 });
      await page.waitForTimeout(800);
      await testInfo.attach(`purchase-bill-post-period-locked-de-${viewport.width}`, {
        body: await page.screenshot({ animations: 'disabled' }),
        contentType: 'image/png',
      });
      // The rejected post is the expected 422; nothing else may fail.
      expect(flowErrors.failedResponses.filter((r) => !String(r).includes('/post'))).toEqual([]);
      expect(flowErrors.consoleErrors).toEqual([]);
    });
  });
}
