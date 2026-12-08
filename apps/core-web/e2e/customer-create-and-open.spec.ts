import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockCustomer, createMockCustomerDetailResponse, createMockListResponse } from './utils/mock-factories';
import { DE_CUSTOMERS } from './helpers/de-customers';

/** AUT-1241: "Anlegen und öffnen" waits for the server and lands on the new customer's page. */

async function mockJson(page: Page, path: string | RegExp, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

/** Collects console errors, page errors, failed requests and 4xx/5xx responses, except the statuses a test provokes on purpose. */
function watchForErrors(page: Page, expectedStatus?: number) {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    if (expectedStatus && message.text().includes(`status of ${expectedStatus}`)) return;
    problems.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`));
  page.on('response', (response) => {
    if (response.status() >= 400 && response.status() !== expectedStatus) problems.push(`${response.status()}: ${response.url()}`);
  });
  return problems;
}

async function mockNewCustomerPage(page: Page) {
  await mockJson(
    page,
    '/api/customers/cust-new',
    createMockCustomerDetailResponse({ id: 'cust-new', first_name: 'Petra', last_name: 'Pendler' }),
  );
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
  await mockJson(page, '/api/finance/legacy-open-items/customers/cust-new/summary', {
    count: 0,
    overdue_count: 0,
    net_open_amount: '0.00',
    currency: 'EUR',
  });
  await mockJson(page, /\/api\/tyre-sets\/by-customer\/.*/, []);
}

async function mockCustomers(page: Page, createStatus: number, onCreate: (body: Record<string, unknown>) => void) {
  await mockJson(page, '/api/me/sites', []);
  await mockJson(page, '/api/saved-views', []);
  await mockJson(page, '/api/labor/price-groups', { data: [] });
  await mockJson(page, '/api/customers/capped-count', { count: 0, isCapped: false });
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), async (route) => {
    if (route.request().method() === 'POST') {
      onCreate(route.request().postDataJSON() as Record<string, unknown>);
      await route.fulfill({
        status: createStatus,
        contentType: 'application/json',
        body: JSON.stringify(
          createStatus === 201
            ? createMockCustomer({ id: 'cust-new', first_name: 'Petra', last_name: 'Pendler' })
            : { message: 'Conflict' },
        ),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(createMockListResponse([])),
    });
  });
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  test.describe(`Customer create and open at ${viewport.width}px (AUT-1241)`, () => {
    test.use({ viewport });

    test('WHEN the form is filled and Enter is pressed THEN the customer page of the new customer opens', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      await mockNewCustomerPage(page);
      let created: Record<string, unknown> | null = null;
      await mockCustomers(page, 201, (body) => {
        created = body;
      });
      const corePage = new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer);
      await corePage.navigate('/customers');
      await corePage.createButton.first().click();
      await page.getByLabel(DE_CUSTOMERS.dialog.firstName).fill('Petra');
      await page.getByLabel(DE_CUSTOMERS.dialog.lastName).fill('Pendler');
      await expect(page.getByRole('button', { name: DE_CUSTOMERS.dialog.createAndOpen })).toBeVisible();
      await testInfo.attach(`customer-create-and-open-dialog-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await page.getByLabel(DE_CUSTOMERS.dialog.lastName).press('Enter');

      await expect.poll(() => created).toMatchObject({ last_name: 'Pendler' });
      await expect(page).toHaveURL(/\/customers\/cust-new$/);
      await expect(page.getByRole('heading', { name: 'Petra Pendler' })).toBeVisible();
      await page.waitForLoadState('networkidle');
      expect(problems).toEqual([]);
      await testInfo.attach(`customer-create-and-open-landed-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test('WHEN the server refuses with 409 THEN the dialog stays open with all input', async ({ page }, testInfo) => {
      const problems = watchForErrors(page, 409);
      await mockCustomers(page, 409, () => undefined);
      const corePage = new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer);
      await corePage.navigate('/customers');
      await corePage.createButton.first().click();
      await page.getByLabel(DE_CUSTOMERS.dialog.firstName).fill('Petra');
      await page.getByLabel(DE_CUSTOMERS.dialog.lastName).fill('Pendler');

      await page.getByRole('button', { name: DE_CUSTOMERS.dialog.createAndOpen }).click();

      await expect(page.getByText(DE_CUSTOMERS.dialog.saveFailed)).toBeVisible();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expect(page.getByLabel(DE_CUSTOMERS.dialog.firstName)).toHaveValue('Petra');
      await expect(page.getByLabel(DE_CUSTOMERS.dialog.lastName)).toHaveValue('Pendler');
      await expect(page).toHaveURL(/\/customers(\?.*)?$/);
      expect(problems).toEqual([]);
      await testInfo.attach(`customer-create-and-open-conflict-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test('WHEN "Anlegen" is used THEN the dialog closes and the list stays', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      await mockCustomers(page, 201, () => undefined);
      const corePage = new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer);
      await corePage.navigate('/customers');
      await corePage.createButton.first().click();
      await page.getByLabel(DE_CUSTOMERS.dialog.lastName).fill('Pendler');

      await page.getByRole('button', { name: DE_CUSTOMERS.dialog.createCustomer, exact: true }).click();

      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(page).toHaveURL(/\/customers(\?.*)?$/);
      expect(problems).toEqual([]);
      await testInfo.attach(`customer-create-plain-stays-in-list-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });
}
