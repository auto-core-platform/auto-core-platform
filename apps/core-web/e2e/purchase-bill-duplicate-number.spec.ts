import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import {
  createMockListResponse,
  createMockPurchaseBill,
  createMockVendor,
} from './utils/mock-factories';
import { DE_FINANCE } from './helpers/de-finance';
import { trackFlowErrors } from './helpers/flow-errors';
import { expectNoPageScroll } from './utils/phone-layout';

const VENDOR_ID = 'vendor-dup-bosch';
const EXISTING_ID = 'bill-dup-existing';
const NUMBER = 'UIA-ER-03';

type Check = { duplicate: object | null; similar: object | null };
type Answer = Check | ((query: URLSearchParams) => Check);

async function mockForm(page: Page, result: Answer) {
  const vendor = createMockVendor({ id: VENDOR_ID, name: 'Bosch Parts Direct' });
  const existing = createMockPurchaseBill({
    id: EXISTING_ID,
    vendor_invoice_number: NUMBER,
    vendor,
    lines: [],
  });
  const checks: string[] = [];
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/duplicate-check'), async (route) => {
    const url = new URL(route.request().url());
    checks.push(url.search);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(typeof result === 'function' ? result(url.searchParams) : result),
    });
  });
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${EXISTING_ID}`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(existing) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/unbilled-receipts`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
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
  return { checks, vendor };
}

async function pickVendorAndLeaveNumber(page: Page, number = NUMBER) {
  await page.getByRole('combobox').first().click();
  await page.getByRole('option', { name: 'Bosch Parts Direct' }).click();
  const input = page.getByLabel(DE_FINANCE.purchaseBills.form.vendorBillNumber);
  await input.fill(number);
  await input.blur();
  return input;
}

async function addFreeLine(page: Page) {
  const search = page.getByPlaceholder(DE_FINANCE.purchaseBills.form.searchPartsPlaceholder);
  await search.fill('Fracht');
  await expect(page.getByText('„Fracht“ als freie Position hinzufügen (Enter)')).toBeVisible();
  await search.press('Enter');
  const row = page.getByRole('row').filter({ has: page.locator('input[value="Fracht"]') });
  await row.getByRole('textbox', { name: DE_FINANCE.columns.unitCost }).fill('100');
}

test.describe('AUT-1524: duplicate vendor bill number', () => {
  test('shows a hint with a link to the existing bill', async ({ page }, testInfo) => {
    const consoleErrors: string[] = [];
    const failedRequests: string[] = [];
    const isFlowApi = (url: string) => /\/api\/(purchase-invoices|vendors)/.test(url);
    page.on('response', (res) => {
      if (isFlowApi(res.url()) && res.status() >= 400) {
        failedRequests.push(`${res.request().method()} ${res.url()} ${res.status()}`);
      }
    });
    page.on('requestfailed', (req) => {
      if (isFlowApi(req.url())) failedRequests.push(`${req.method()} ${req.url()} failed`);
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource')) {
        consoleErrors.push(msg.text());
      }
    });
    const { checks } = await mockForm(page, {
      duplicate: { id: EXISTING_ID, vendorInvoiceNumber: NUMBER },
      similar: null,
    });
    await test.step('desktop hint links to the existing bill', async () => {
      await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate('/purchase-bills/new');
      await pickVendorAndLeaveNumber(page);

      const hint = page.getByTestId('vendor-bill-duplicate-hint');
      await expect(hint).toBeVisible();
      await expect(hint.getByRole('link')).toHaveAttribute('href', `/purchase-bills/${EXISTING_ID}`);
      expect(checks[0]).toContain(`vendorId=${VENDOR_ID}`);
      expect(consoleErrors).toEqual([]);
      expect(failedRequests).toEqual([]);
      await testInfo.attach('purchase-bill-duplicate-number-hint-de-desktop', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    await test.step('hint stays usable at 375px', async () => {
      await page.setViewportSize({ width: 375, height: 812 });
      await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate('/purchase-bills/new');
      await pickVendorAndLeaveNumber(page);

      const link = page.getByTestId('vendor-bill-duplicate-hint').getByRole('link');
      await expect(link).toBeVisible();
      expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await expectNoPageScroll(page);
      await testInfo.attach('purchase-bill-duplicate-number-hint-de-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });

  for (const width of [1280, 375]) {
    test(`AUT-3253: a similar number shows date and amount and is created only after confirming (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 });
      const errors = trackFlowErrors(page);
      const { vendor } = await mockForm(page, {
        duplicate: null,
        similar: { id: EXISTING_ID, vendorInvoiceNumber: 'RE-2026/001', invoiceDate: '2026-03-02T00:00:00.000Z', totalAmount: 120 },
      });
      let created = 0;
      await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices'), async (route) => {
        if (route.request().method() !== 'POST') return route.fallback();
        created += 1;
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify(createMockPurchaseBill({ id: EXISTING_ID, vendor, lines: [] })),
        });
      });
      await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate('/purchase-bills/new');
      await pickVendorAndLeaveNumber(page, 'RE 2026 001');

      const hint = page.getByTestId('vendor-bill-similar-hint');
      await expect(hint).toContainText('RE-2026/001 vom 02.03.2026');
      await expect(hint).toContainText('120,00');
      await expect(hint.getByRole('link')).toHaveAttribute('href', `/purchase-bills/${EXISTING_ID}`);
      await expectNoPageScroll(page);
      await hint.scrollIntoViewIfNeeded();
      await testInfo.attach(`purchase-bill-similar-hint-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      // Free lines need the article search of the vendor to answer empty.
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) }),
      );
      await addFreeLine(page);
      await page.getByRole('button', { name: DE_FINANCE.actions.createDraft }).click();
      const dialog = page.getByRole('alertdialog');
      await expect(dialog).toContainText('RE-2026/001');
      const confirm = dialog.getByRole('button', { name: DE_FINANCE.purchaseBills.form.similarBillConfirm });
      expect((await dialog.getByRole('link').boundingBox())!.height).toBeGreaterThanOrEqual(44);
      if (width === 375) expect((await confirm.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await testInfo.attach(`purchase-bill-similar-confirm-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      await dialog.getByRole('button', { name: DE_FINANCE.actions.cancel }).click();
      await expect(dialog).toBeHidden();
      expect(created).toBe(0);

      await page.getByRole('button', { name: DE_FINANCE.actions.createDraft }).click();
      await dialog.getByRole('button', { name: DE_FINANCE.purchaseBills.form.similarBillConfirm }).click();
      await expect.poll(() => created).toBe(1);
      expect(errors.consoleErrors).toEqual([]);
      expect(errors.failedResponses).toEqual([]);
    });
  }

  for (const width of [1280, 375]) {
    test(`AUT-3253: the same date and amount under another number shows the hint (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 });
      const errors = trackFlowErrors(page);
      // The bill date defaults to today of the browser.
      const today = await page.evaluate(() => {
        const now = new Date();
        const two = (part: number) => String(part).padStart(2, '0');
        return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
      });
      await mockForm(page, (query) => ({
        duplicate: null,
        similar:
          query.get('invoiceDate') === today && query.get('amount') === '120'
            ? { id: EXISTING_ID, vendorInvoiceNumber: 'RE-2026/001', invoiceDate: `${today}T00:00:00.000Z`, totalAmount: 120 }
            : null,
      }));
      await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate('/purchase-bills/new');
      await pickVendorAndLeaveNumber(page, 'GANZ-ANDERS-77');
      const hint = page.getByTestId('vendor-bill-similar-hint');
      await expect(hint).toBeHidden();

      await page.getByLabel(DE_FINANCE.purchaseBills.form.documentTotal).fill('120,00');

      await expect(hint).toContainText('RE-2026/001');
      await expect(hint).toContainText('120,00');
      await expectNoPageScroll(page);
      await hint.scrollIntoViewIfNeeded();
      await testInfo.attach(`purchase-bill-similar-date-amount-hint-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      expect(errors.consoleErrors).toEqual([]);
      expect(errors.failedResponses).toEqual([]);
    });
  }
});
