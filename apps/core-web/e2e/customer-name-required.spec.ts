import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockCustomer, createMockListResponse } from './utils/mock-factories';
import { DE_CUSTOMERS } from './helpers/de-customers';
import { expectNoPageScroll } from './utils/phone-layout';

/** AUT-1235: a customer needs a name; the form says so at the field and sends nothing. */

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

async function mockCustomers(page: Page, onCreate: (body: Record<string, unknown>) => void) {
  await mockJson(page, '/api/me/sites', []);
  await mockJson(page, '/api/saved-views', []);
  await mockJson(page, '/api/labor/price-groups', { data: [] });
  await mockJson(page, '/api/customers/capped-count', { count: 0, isCapped: false });
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), async (route) => {
    if (route.request().method() === 'POST') {
      onCreate(route.request().postDataJSON() as Record<string, unknown>);
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(createMockCustomer({ id: 'cust-new', first_name: '', last_name: 'Muster' })),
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

/** Collects console errors, page errors and failed or 4xx/5xx responses of the flow. */
function watchForErrors(page: Page) {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`));
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`);
  });
  return problems;
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  test.describe(`Customer name required at ${viewport.width}px (AUT-1235)`, () => {
    test.use({ viewport });

    test('WHEN the empty form is submitted THEN the last name field shows a message, the dialog stays open and no request is sent', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      let created: Record<string, unknown> | null = null;
      await mockCustomers(page, (body) => {
        created = body;
      });
      const corePage = new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer);
      await corePage.navigate('/customers');
      await corePage.createButton.first().click();

      await page.getByRole('button', { name: DE_CUSTOMERS.dialog.createCustomer }).click();

      await expect(page.getByText(DE_CUSTOMERS.dialog.errors.nameRequired)).toBeVisible();
      await expect(page.getByLabel(DE_CUSTOMERS.dialog.lastName)).toBeFocused();
      await expect(page.getByRole('button', { name: DE_CUSTOMERS.dialog.createCustomer })).toBeVisible();
      expect(created).toBeNull();
      await expectNoPageScroll(page);
      expect(problems).toEqual([]);
      await testInfo.attach(`customer-name-required-empty-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test('WHEN only a last name is entered THEN the private customer is saved', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      let created: Record<string, unknown> | null = null;
      await mockCustomers(page, (body) => {
        created = body;
      });
      const corePage = new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer);
      await corePage.navigate('/customers');
      await corePage.createButton.first().click();

      await page.getByLabel(DE_CUSTOMERS.dialog.lastName).fill('Muster');
      await page.getByRole('button', { name: DE_CUSTOMERS.dialog.createCustomer }).click();

      await expect.poll(() => created).toMatchObject({ last_name: 'Muster' });
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(page.getByText(DE_CUSTOMERS.dialog.created)).toBeVisible();
      await expect(page.getByText(DE_CUSTOMERS.dialog.errors.nameRequired)).toHaveCount(0);
      expect(problems).toEqual([]);
      await testInfo.attach(`customer-name-required-last-name-only-saved-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test('WHEN a company has no company name THEN the company name field shows a message and nothing is sent', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      let created: Record<string, unknown> | null = null;
      await mockCustomers(page, (body) => {
        created = body;
      });
      const corePage = new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer);
      await corePage.navigate('/customers');
      await corePage.createButton.first().click();

      await page.getByRole('combobox', { name: DE_CUSTOMERS.dialog.type }).click();
      await page.getByRole('option', { name: DE_CUSTOMERS.dialog.company }).click();
      await page.getByRole('button', { name: DE_CUSTOMERS.dialog.createCustomer }).click();

      await expect(page.getByText(DE_CUSTOMERS.dialog.errors.companyNameRequired)).toBeVisible();
      await expect(page.getByLabel(DE_CUSTOMERS.dialog.companyName)).toBeFocused();
      expect(created).toBeNull();
      expect(problems).toEqual([]);
      await testInfo.attach(`customer-name-required-company-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });
}
