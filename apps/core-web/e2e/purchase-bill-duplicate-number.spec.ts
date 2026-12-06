import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import {
  createMockListResponse,
  createMockPurchaseBill,
  createMockVendor,
} from './utils/mock-factories';
import { DE_FINANCE } from './helpers/de-finance';
import { expectNoPageScroll } from './utils/phone-layout';

const VENDOR_ID = 'vendor-dup-bosch';
const EXISTING_ID = 'bill-dup-existing';
const NUMBER = 'UIA-ER-03';

async function mockForm(page: Page, duplicate: { id: string; vendorInvoiceNumber: string } | null) {
  const vendor = createMockVendor({ id: VENDOR_ID, name: 'Bosch Parts Direct' });
  const existing = createMockPurchaseBill({
    id: EXISTING_ID,
    vendor_invoice_number: NUMBER,
    vendor,
    lines: [],
  });
  const checks: string[] = [];
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/duplicate-check'), async (route) => {
    checks.push(new URL(route.request().url()).search);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ duplicate }),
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

async function pickVendorAndLeaveNumber(page: Page) {
  await page.getByRole('combobox').first().click();
  await page.getByRole('option', { name: 'Bosch Parts Direct' }).click();
  const input = page.getByLabel(DE_FINANCE.purchaseBills.form.vendorBillNumber);
  await input.fill(NUMBER);
  await input.blur();
  return input;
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
    const { checks } = await mockForm(page, { id: EXISTING_ID, vendorInvoiceNumber: NUMBER });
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

  test('hint stays usable at 375px (44px link, no page scroll)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await mockForm(page, { id: EXISTING_ID, vendorInvoiceNumber: NUMBER });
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

  test('shows no hint when the number is unique for this vendor', async ({ page }, testInfo) => {
    await mockForm(page, null);
    await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate('/purchase-bills/new');
    const input = await pickVendorAndLeaveNumber(page);

    await expect(input).toHaveValue(NUMBER);
    await expect(page.getByTestId('vendor-bill-duplicate-hint')).toHaveCount(0);
    await testInfo.attach('purchase-bill-unique-number-no-hint-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});
