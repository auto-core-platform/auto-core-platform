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

/** AUT-1534: the amount on the paper bill is compared with the calculated total before posting. */
const BILL_ID = 'bill-document-total-1534';
const VENDOR_ID = 'vendor-mahle-1534';
const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
] as const;

const line = {
  id: 'line-1534',
  description: 'Mahle Oil Filter',
  quantity: '1',
  unit_price: '111',
  tax_rate: 20,
  purchase_order_item_id: null,
};

async function json(page: Page, path: string, body: unknown, status = 200) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

async function openDraft(page: Page, documentTotal: string | null) {
  const vendor = createMockVendor({ id: VENDOR_ID, name: 'Mahle' });
  const bill = {
    ...createMockPurchaseBill({ id: BILL_ID, vendor, lines: [line], total_amount: '133.20' }),
    document_total: documentTotal,
  };
  const saved: Array<Record<string, unknown>> = [];
  const posted: Array<Record<string, unknown>> = [];
  // Posting stamps who and when, like the server (AUT-3270); the detail then reads the posted bill.
  const booker = { id: 'u1', firstName: 'Anna', lastName: 'Buchhalter', email: 'anna@example.com' };
  let current: Record<string, unknown> = { ...bill, created_by_user: booker };
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}`), (route) => {
    if (route.request().method() === 'PATCH') {
      saved.push(route.request().postDataJSON() as Record<string, unknown>);
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(current) });
  });
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${BILL_ID}/post`), (route) => {
    posted.push(route.request().postDataJSON() as Record<string, unknown>);
    current = {
      ...current,
      status: 'POSTED',
      invoice_number: 'ER-2026-0001',
      posted_at: new Date().toISOString(),
      posted_by_user: booker,
    };
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(current) });
  });
  await json(page, `/api/vendors/${VENDOR_ID}`, vendor);
  await json(page, '/api/vendors', createMockListResponse([vendor]));
  await json(page, `/api/vendors/${VENDOR_ID}/unbilled-receipts`, []);
  await json(page, '/api/inventory', createMockListResponse([]));
  await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate(
    `/purchase-bills/${BILL_ID}`,
  );
  return { saved, posted };
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}

const tile = (page: Page) => page.getByTestId('bill-difference-tile');
const documentTotalInput = (page: Page) =>
  page.getByLabel(DE_FINANCE.purchaseBills.form.documentTotal);

for (const viewport of VIEWPORTS) {
  test.describe(`Bill document total (AUT-1534) ${viewport.width}px`, () => {
    test.use({ viewport });

    test('difference is red at 140,00 vs 133,20 and turns green when the amounts match', async ({ page }, testInfo) => {
      const flowErrors = trackFlowErrors(page);
      const { saved } = await openDraft(page, '140.00');
      await expect(documentTotalInput(page)).toHaveValue('140,00');
      await expect(tile(page)).toContainText('6,80');
      await expect(tile(page)).toHaveClass(/text-destructive/);
      await tile(page).scrollIntoViewIfNeeded();
      await attach(page, testInfo, `difference-red-de-${viewport.width}`);

      await documentTotalInput(page).fill('133,20');
      await expect(tile(page)).toContainText('0,00');
      await expect(tile(page)).toHaveClass(/text-success/);
      await expect.poll(() => saved.at(-1)?.documentTotal).toBe(133.2);
      await expectNoPageScroll(page);
      await tile(page).scrollIntoViewIfNeeded();
      await attach(page, testInfo, `difference-green-de-${viewport.width}`);
      expect(flowErrors.failedResponses).toEqual([]);
      expect(flowErrors.consoleErrors).toEqual([]);
    });

    test('empty document total shows a neutral dash and posts without a difference prompt', async ({ page }, testInfo) => {
      const flowErrors = trackFlowErrors(page);
      const { posted } = await openDraft(page, null);
      await expect(documentTotalInput(page)).toHaveValue('');
      await expect(tile(page)).toContainText('–');
      await tile(page).scrollIntoViewIfNeeded();
      await attach(page, testInfo, `difference-empty-de-${viewport.width}`);

      await page.getByRole('button', { name: DE_FINANCE.actions.postBill }).first().click();
      const dialog = page.getByRole('alertdialog');
      await expect(dialog).toContainText(DE_FINANCE.purchaseBills.form.postConfirmDescription);
      await dialog.getByRole('button', { name: DE_FINANCE.actions.postBill }).click();
      await expect.poll(() => posted.length).toBe(1);
      expect(posted[0]).toEqual({ acknowledgeTotalDifference: false });
      expect(flowErrors.failedResponses).toEqual([]);
      expect(flowErrors.consoleErrors).toEqual([]);
    });

    test('posting with a difference asks first and sends the acknowledgement', async ({ page }, testInfo) => {
      const flowErrors = trackFlowErrors(page);
      const { posted } = await openDraft(page, '140.00');
      const dialog = page.getByRole('alertdialog');

      await test.step('post asks first when the totals differ', async () => {
        await page.getByRole('button', { name: DE_FINANCE.actions.postBill }).first().click();
        await expect(dialog).toContainText('6,80');
        await expect(dialog.getByRole('button', { name: DE_FINANCE.purchaseBills.form.postAnyway })).toBeVisible();
        expect(posted).toHaveLength(0);
        await attach(page, testInfo, `post-difference-confirm-de-${viewport.width}`);
      });

      await test.step('cancel closes the confirmation without posting', async () => {
        await dialog.getByRole('button', { name: DE_FINANCE.actions.cancel }).click();
        await expect(page.getByRole('alertdialog')).toHaveCount(0);
        expect(posted).toHaveLength(0);
      });

      await test.step('post anyway sends the acknowledgement', async () => {
        await page.getByRole('button', { name: DE_FINANCE.actions.postBill }).first().click();
        await expect(dialog).toContainText('6,80');
        await dialog.getByRole('button', { name: DE_FINANCE.purchaseBills.form.postAnyway }).click();
        await expect.poll(() => posted.length).toBe(1);
        expect(posted[0]).toEqual({ acknowledgeTotalDifference: true });
      });

      await test.step('the history shows who created and posted the bill and the confirmed difference', async () => {
        const created = page.getByTestId('purchase-history-created');
        const postedStep = page.getByTestId('purchase-history-posted');
        await expect(created).toContainText('Anna Buchhalter');
        await expect(postedStep).toContainText('Anna Buchhalter');
        await expect(postedStep).toContainText('6,80');
        await postedStep.scrollIntoViewIfNeeded();
        // Only the history block: the success toast slides in from the edge and would count as page overflow.
        const history = page.getByTestId('purchase-bill-history');
        expect(await history.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
        await attach(page, testInfo, `bill-history-posted-de-${viewport.width}`);
        expect(flowErrors.failedResponses).toEqual([]);
        expect(flowErrors.consoleErrors).toEqual([]);
      });
    });

    test('backend mismatch rejection shows the error and keeps the draft', async ({ page }, testInfo) => {
      await openDraft(page, '133.20');
      await json(
        page,
        `/api/purchase-invoices/${BILL_ID}/post`,
        { code: 'PURCHASE_INVOICE_TOTAL_MISMATCH', message: 'mismatch', statusCode: 409 },
        409,
      );
      await page.getByRole('button', { name: DE_FINANCE.actions.postBill }).first().click();
      await page
        .getByRole('alertdialog')
        .getByRole('button', { name: DE_FINANCE.actions.postBill })
        .click();
      await expect(page.getByText(DE_FINANCE.purchaseBills.form.toast.postFailed)).toBeVisible();
      await expect(documentTotalInput(page)).toHaveValue('133,20');
      await page.waitForTimeout(600);
      await attach(page, testInfo, `post-mismatch-rejected-de-${viewport.width}`);
    });
  });
}
