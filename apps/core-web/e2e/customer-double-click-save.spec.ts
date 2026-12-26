import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockCustomer, createMockCustomerDetailResponse, createMockListResponse } from './utils/mock-factories';
import { DE_CUSTOMERS } from './helpers/de-customers';

/** AUT-2621: a double click on the save button of the customer dialog creates exactly one customer. */

async function mockJson(page: Page, path: string | RegExp, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

async function mockCustomers(page: Page, onCreate: () => void) {
  await mockJson(page, '/api/me/sites', []);
  await mockJson(page, '/api/saved-views', []);
  await mockJson(page, '/api/labor/price-groups', { data: [] });
  await mockJson(page, '/api/parts-price-groups', []);
  await mockJson(page, '/api/customers/capped-count', { count: 0, isCapped: false });
  await mockJson(page, '/api/customers/cust-new', createMockCustomerDetailResponse({ id: 'cust-new', first_name: 'Petra', last_name: 'Pendler' }));
  await mockJson(page, '/api/customers/cust-new/notes', { data: [] });
  await mockJson(page, '/api/customers/cust-new/activity', { data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } });
  await mockJson(page, '/api/finance/receivables/summary', {
    referenceDate: '2026-01-01',
    totalOutstanding: '0.00',
    totalOverdue: '0.00',
    invoiceCount: 0,
    nonEurInvoiceCount: 0,
    buckets: [],
  });
  await mockJson(page, '/api/finance/legacy-open-items/customers/cust-new/summary', { count: 0, overdue_count: 0, net_open_amount: '0.00', currency: 'EUR' });
  await mockJson(page, /\/api\/tyre-sets\/by-customer\/.*/, []);
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), async (route) => {
    if (route.request().method() === 'POST') {
      onCreate();
      // A slow server leaves room for the second click.
      await new Promise((resolve) => setTimeout(resolve, 600));
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(createMockCustomer({ id: 'cust-new', first_name: 'Petra', last_name: 'Pendler' })),
      });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) });
  });
}

async function openFilledDialog(page: Page) {
  const corePage = new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer);
  await corePage.navigate('/customers');
  await corePage.createButton.first().click();
  await page.getByLabel(DE_CUSTOMERS.dialog.firstName).fill('Petra');
  await page.getByLabel(DE_CUSTOMERS.dialog.lastName).fill('Pendler');
  await page.getByLabel(DE_CUSTOMERS.dialog.street, { exact: true }).fill('Hauptstraße 1');
  await page.getByLabel(DE_CUSTOMERS.dialog.zip, { exact: true }).fill('1010');
  await page.getByLabel(DE_CUSTOMERS.dialog.city, { exact: true }).fill('Wien');
}

for (const viewport of [
  { width: 375, height: 800 },
  { width: 1280, height: 800 },
]) {
  test.describe(`Customer dialog double click at ${viewport.width}px (AUT-2621)`, () => {
    test.use({ viewport });

    test('WHEN the user double-clicks "Anlegen und öffnen" THEN exactly one customer is created', async ({ page }, testInfo) => {
      let posts = 0;
      await mockCustomers(page, () => {
        posts += 1;
      });
      await openFilledDialog(page);
      const save = page.getByRole('button', { name: DE_CUSTOMERS.dialog.createAndOpen });
      await save.dblclick();

      await expect(page).toHaveURL(/\/customers\/cust-new$/);
      await expect(page.getByRole('heading', { name: 'Petra Pendler' })).toBeVisible();
      expect(posts).toBe(1);
      await testInfo.attach(`customer-double-click-single-create-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test('WHEN the user double-clicks "Anlegen" THEN exactly one customer is created and the dialog closes', async ({ page }, testInfo) => {
      let posts = 0;
      await mockCustomers(page, () => {
        posts += 1;
      });
      await openFilledDialog(page);
      await page.getByRole('button', { name: DE_CUSTOMERS.dialog.createCustomer, exact: true }).dblclick();

      await expect(page.getByRole('dialog')).toBeHidden();
      expect(posts).toBe(1);
      await testInfo.attach(`customer-double-click-create-only-closed-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });
}
