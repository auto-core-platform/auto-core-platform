import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import {
  createMockListResponse,
  createMockPurchaseBill,
  createMockVendor,
} from './utils/mock-factories';
import { DE_FINANCE } from './helpers/de-finance';
import { trackFlowErrors } from './helpers/flow-errors';
import { expectNoPageScroll } from './utils/phone-layout';

/** AUT-2571: a bill with a total <= 0 cannot be posted; the reason is visible under the button. */
const BILL_ID = 'bill-post-total-2571';
const VENDOR_ID = 'vendor-post-total-2571';
const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
] as const;

const mockLine = (id: string, quantity: string, unitPrice: string, taxRate: number) => ({
  id,
  description: 'Oil filter',
  quantity,
  unit_price: unitPrice,
  tax_rate: taxRate,
  purchase_order_item_id: null,
});

/** Lines that really sum to the stored total (server rule: Σ rounded line totals). */
const LINES_BY_TOTAL: Record<string, ReturnType<typeof mockLine>[]> = {
  '-36.00': [mockLine('l-1', '2', '10', 20), mockLine('l-2', '-5', '10', 20)],
  '0.00': [mockLine('l-1', '1', '10', 0), mockLine('l-2', '-1', '10', 0)],
  '10.00': [mockLine('l-1', '1', '10', 0)],
};

async function json(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

async function openDraft(page: Page, totalAmount: string) {
  const vendor = createMockVendor({ id: VENDOR_ID, name: 'Mahle' });
  const bill = createMockPurchaseBill({ id: BILL_ID, vendor, lines: LINES_BY_TOTAL[totalAmount], total_amount: totalAmount });
  await json(page, `/api/purchase-invoices/${BILL_ID}`, bill);
  await json(page, `/api/vendors/${VENDOR_ID}`, vendor);
  await json(page, '/api/vendors', createMockListResponse([vendor]));
  await json(page, `/api/vendors/${VENDOR_ID}/unbilled-receipts`, []);
  await json(page, '/api/inventory', createMockListResponse([]));
  await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate(`/purchase-bills/${BILL_ID}`);
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}

for (const viewport of VIEWPORTS) {
  test.describe(`Bill post needs a positive total (AUT-2571) ${viewport.width}px`, () => {
    test.use({ viewport });

    for (const total of ['0.00', '-36.00']) {
      test(`post is disabled with a visible reason at total ${total}`, async ({ page }, testInfo) => {
        const flowErrors = trackFlowErrors(page);
        await openDraft(page, total);
        const post = page.getByRole('button', { name: DE_FINANCE.actions.postBill });
        await expect(post).toBeDisabled();
        const reason = page.getByTestId('disabled-reason');
        await expect(reason).toHaveText(DE_FINANCE.purchaseBills.form.postDisabledTotal);
        await expect(post).toHaveAttribute('aria-describedby', 'post-bill-disabled-reason');
        await expectNoPageScroll(page);
        await post.scrollIntoViewIfNeeded();
        await attach(page, testInfo, `post-disabled-total-${total === '0.00' ? 'zero' : 'negative'}-de-${viewport.width}`);
        expect(flowErrors.failedResponses).toEqual([]);
        expect(flowErrors.consoleErrors).toEqual([]);
      });
    }

    test('post is enabled without a reason at a positive total', async ({ page }, testInfo) => {
      await openDraft(page, '10.00');
      await expect(page.getByRole('button', { name: DE_FINANCE.actions.postBill })).toBeEnabled();
      await expect(page.getByTestId('disabled-reason')).toHaveCount(0);
      await attach(page, testInfo, `post-enabled-positive-total-de-${viewport.width}`);
    });
  });
}
