import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockListResponse, createMockPurchaseBill, createMockVendor } from './utils/mock-factories';
import { DE_FINANCE } from './helpers/de-finance';
import { DE_COMMON } from './helpers/de-common';
import { trackFlowErrors } from './helpers/flow-errors';

/** AUT-1542: a due date before the bill date is flagged at the field and never auto-saved. */
const BILL_ID = 'bill-due-date-1542';
const VENDOR_ID = 'vendor-due-date-1542';
const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
] as const;

async function json(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

for (const viewport of VIEWPORTS) {
  test.describe(`Bill due date before bill date (AUT-1542) ${viewport.width}px`, () => {
    test.use({ viewport });

    test('hint at the due date field, no save request', async ({ page }, testInfo) => {
      const flowErrors = trackFlowErrors(page);
      const writes: string[] = [];
      page.on('request', (req) => {
        if (['PUT', 'PATCH'].includes(req.method()) && req.url().includes('/purchase-invoices/')) {
          writes.push(req.postData() ?? '');
        }
      });
      const vendor = createMockVendor({ id: VENDOR_ID, name: 'Mahle' });
      const bill = createMockPurchaseBill({ id: BILL_ID, vendor, lines: [] });
      await json(page, `/api/purchase-invoices/${BILL_ID}`, bill);
      await json(page, `/api/vendors/${VENDOR_ID}`, vendor);
      await json(page, '/api/vendors', createMockListResponse([vendor]));
      await json(page, `/api/vendors/${VENDOR_ID}/unbilled-receipts`, []);
      await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate(
        `/purchase-bills/${BILL_ID}`,
      );

      await page.locator('#invoiceDate').fill('2026-12-06');
      await page.locator('#dueDate').fill('2025-01-01');

      const hint = page.getByTestId('due-before-invoice-hint');
      await expect(hint).toHaveText(DE_FINANCE.purchaseBills.form.dueBeforeInvoiceDate);
      await expect(page.locator('#dueDate')).toHaveAttribute('aria-invalid', 'true');
      await hint.scrollIntoViewIfNeeded();
      await testInfo.attach(`due-before-invoice-hint-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await expect(page.getByText(DE_COMMON.documentSave.invalid)).toBeVisible();
      await expect(page.getByText(DE_COMMON.documentSave.saved)).toHaveCount(0);
      await page.waitForTimeout(1200);
      expect(writes.some((body) => body.includes('2025-01-01'))).toBe(false);

      await page.locator('#dueDate').fill('2026-12-20');
      await expect(hint).toHaveCount(0);
      expect(flowErrors.failedResponses).toEqual([]);
      expect(flowErrors.consoleErrors).toEqual([]);
    });
  });
}
