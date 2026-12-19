import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import {
  createMockListResponse,
  createMockPurchaseBill,
  createMockVendor,
} from './utils/mock-factories';
import { DE_FINANCE } from './helpers/de-finance';
import { trackFlowErrors } from './helpers/flow-errors';

/** AUT-1535: receipt lines show the order price and the deviation; the post dialog sums them up. */
const BILL_ID = 'bill-price-deviation-1535';
const VENDOR_ID = 'vendor-mahle-1535';
const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
] as const;

const billLine = (id: string, quantity: string, unitPrice: string, orderCost: string) => ({
  id,
  purchase_invoice_id: BILL_ID,
  purchase_order_item_id: `poi-${id}`,
  purchase_order_item: {
    id: `poi-${id}`,
    purchase_order_id: 'po-1535',
    unit_cost: orderCost,
    purchase_order: { id: 'po-1535', order_number: 'PO-2026-0002' },
  },
  description: `Teil ${id}`,
  quantity,
  unit_price: unitPrice,
  tax_rate: 20,
  line_total: (Number(quantity) * Number(unitPrice)).toFixed(2),
});

async function json(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

async function openDraft(page: Page, lines: ReturnType<typeof billLine>[]) {
  const vendor = createMockVendor({ id: VENDOR_ID, name: 'Mahle' });
  const bill = createMockPurchaseBill({ id: BILL_ID, vendor, lines });
  await json(page, `/api/purchase-invoices/${BILL_ID}`, bill);
  await json(page, `/api/vendors/${VENDOR_ID}`, vendor);
  await json(page, '/api/vendors', createMockListResponse([vendor]));
  await json(page, `/api/vendors/${VENDOR_ID}/unbilled-receipts`, []);
  await json(page, '/api/inventory', createMockListResponse([]));
  await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate(
    `/purchase-bills/${BILL_ID}`,
  );
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}

for (const viewport of VIEWPORTS) {
  test.describe(`Bill price deviation (AUT-1535) ${viewport.width}px`, () => {
    test.use({ viewport });

    test('line shows order price and deviation, post dialog sums them', async ({ page }, testInfo) => {
      const flowErrors = trackFlowErrors(page);
      await openDraft(page, [
        billLine('a', '4', '18.50', '17.00'),
        billLine('b', '3', '11.00', '10.00'),
      ]);
      const hints = page.getByTestId('price-deviation');
      await expect(hints).toHaveCount(2);
      await expect(hints.first()).toContainText('Bestellung € 17,00');
      await expect(hints.first()).toContainText('+€ 1,50');
      await expect(hints.first()).toContainText('+8,8');
      await expect(hints.first()).toContainText('ggü. Bestellung');
      await hints.first().scrollIntoViewIfNeeded();
      await attach(page, testInfo, `bill-price-deviation-line-de-${viewport.width}`);

      await page.getByRole('button', { name: DE_FINANCE.actions.postBill }).first().click();
      const summary = page.getByRole('alertdialog').getByTestId('post-price-deviation-summary');
      await expect(summary).toContainText('2 Positionen teurer als bestellt');
      await expect(summary).toContainText('+€ 9,00');
      await attach(page, testInfo, `bill-price-deviation-post-dialog-de-${viewport.width}`);
      expect(flowErrors.failedResponses).toEqual([]);
      expect(flowErrors.consoleErrors).toEqual([]);
    });

    test('post dialog names cheaper lines too', async ({ page }, testInfo) => {
      const flowErrors = trackFlowErrors(page);
      await openDraft(page, [
        billLine('a', '4', '18.50', '17.00'),
        billLine('b', '4', '16.00', '17.00'),
      ]);
      await page.getByRole('button', { name: DE_FINANCE.actions.postBill }).first().click();
      const summary = page.getByRole('alertdialog').getByTestId('post-price-deviation-summary');
      await expect(summary).toContainText('1 Position teurer als bestellt, +€ 6,00');
      await expect(summary).toContainText('1 Position günstiger, -€ 4,00');
      await attach(page, testInfo, `bill-price-cheaper-post-dialog-de-${viewport.width}`);
      expect(flowErrors.failedResponses).toEqual([]);
      expect(flowErrors.consoleErrors).toEqual([]);
    });

    test('equal price shows no deviation and no dialog summary', async ({ page }, testInfo) => {
      const flowErrors = trackFlowErrors(page);
      await openDraft(page, [billLine('a', '4', '17.00', '17.00')]);
      const hint = page.getByTestId('price-deviation');
      await expect(hint).toContainText('Bestellung € 17,00');
      await expect(hint).not.toContainText('ggü. Bestellung');
      await page.getByRole('button', { name: DE_FINANCE.actions.postBill }).first().click();
      await expect(page.getByRole('alertdialog')).toBeVisible();
      await expect(page.getByTestId('post-price-deviation-summary')).toHaveCount(0);
      await attach(page, testInfo, `bill-price-equal-post-dialog-de-${viewport.width}`);
      expect(flowErrors.failedResponses).toEqual([]);
      expect(flowErrors.consoleErrors).toEqual([]);
    });
  });
}
