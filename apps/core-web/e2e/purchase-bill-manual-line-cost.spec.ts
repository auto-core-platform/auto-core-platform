import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import {
  createMockListResponse,
  createMockPurchaseBill,
  createMockVendor,
} from './utils/mock-factories';
import { DE_FINANCE } from './helpers/de-finance';
import { trackFlowErrors } from './helpers/flow-errors';

/** AUT-1523: a manually added bill line starts from the purchase cost (EK), never the retail price. */
const BILL_ID = 'bill-manual-cost-1523';
const VENDOR_ID = 'vendor-mahle-1523';
const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
] as const;

const item = (overrides: Record<string, unknown>) => ({
  id: 'cat-oil-filter',
  sku: 'OF-1007-MAH',
  name: 'Oil Filter',
  brand: 'Mahle',
  price: 67,
  cost_price: 17,
  status: 'IN_STOCK',
  quantity_available: 4,
  warehouse_location: 'A1',
  revision: 1,
  ...overrides,
});

async function json(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

async function openDraft(page: Page, inventoryItem: Record<string, unknown>) {
  const vendor = createMockVendor({
    id: VENDOR_ID,
    name: 'Mahle',
    supportedBrands: [{ id: 1, name: 'Mahle' }],
  });
  const bill = createMockPurchaseBill({ id: BILL_ID, vendor, lines: [], total_amount: '100.00' });
  await json(page, `/api/purchase-invoices/${BILL_ID}`, bill);
  await json(page, `/api/vendors/${VENDOR_ID}`, vendor);
  await json(page, '/api/vendors', createMockListResponse([vendor]));
  await json(page, `/api/vendors/${VENDOR_ID}/unbilled-receipts`, []);
  await json(page, '/api/inventory', createMockListResponse([inventoryItem]));
  await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate(
    `/purchase-bills/${BILL_ID}`,
  );
}

async function search(page: Page) {
  const input = page.getByPlaceholder(DE_FINANCE.purchaseBills.form.searchPartsPlaceholder);
  await input.fill('OF-1007');
  await expect(page.getByText('OF-1007-MAH')).toBeVisible();
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}

for (const viewport of VIEWPORTS) {
  test.describe(`Manual bill line cost (AUT-1523) ${viewport.width}px`, () => {
    test.use({ viewport });

    test('suggestion shows EK and the new line takes the purchase cost', async ({ page }, testInfo) => {
      const flowErrors = trackFlowErrors(page);
      await openDraft(page, item({}));
      await search(page);
      await expect(page.getByText('EK', { exact: false }).first()).toBeVisible();
      await expect(page.getByText('67,00')).toHaveCount(0);
      await page.getByText('OF-1007-MAH').scrollIntoViewIfNeeded();
      await attach(page, testInfo, `manual-line-suggestion-ek-de-${viewport.width}`);

      await page.getByText('OF-1007-MAH').click();
      await page.getByRole('button', { name: DE_FINANCE.purchaseOrders.detail.addButton }).click();
      const cost = page.getByLabel(DE_FINANCE.columns.unitCost).last();
      await expect(cost).toHaveValue('17');
      await attach(page, testInfo, `manual-line-cost-17-de-${viewport.width}`);
      expect(flowErrors.failedResponses).toEqual([]);
      expect(flowErrors.consoleErrors).toEqual([]);
    });

    test('unknown purchase cost stays empty and required', async ({ page }, testInfo) => {
      const flowErrors = trackFlowErrors(page);
      let postRequests = 0;
      page.on('request', (req) => {
        if (req.method() === 'POST' && req.url().includes('/post')) postRequests += 1;
      });
      await openDraft(page, item({ cost_price: null }));
      await search(page);
      await page.getByText('OF-1007-MAH').click();
      await page.getByRole('button', { name: DE_FINANCE.purchaseOrders.detail.addButton }).click();
      const cost = page.getByLabel(DE_FINANCE.columns.unitCost).last();
      await expect(cost).toHaveValue('');
      await expect(cost).toHaveAttribute('aria-invalid', 'true');
      await cost.scrollIntoViewIfNeeded();
      await attach(page, testInfo, `manual-line-cost-required-de-${viewport.width}`);

      await page.getByRole('button', { name: DE_FINANCE.actions.postBill }).first().click();
      await page
        .getByRole('alertdialog')
        .getByRole('button', { name: DE_FINANCE.actions.postBill })
        .click();
      await expect(page.getByText(DE_FINANCE.purchaseBills.form.unitCostRequired)).toBeVisible();
      expect(postRequests).toBe(0);
      expect(flowErrors.failedResponses).toEqual([]);
      expect(flowErrors.consoleErrors).toEqual([]);
    });
  });
}
