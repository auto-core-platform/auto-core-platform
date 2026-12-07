import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockCustomer, createMockListResponse } from './utils/mock-factories';
import { DE_CUSTOMERS } from './helpers/de-customers';
import { expectNoPageScroll } from './utils/phone-layout';

/** AUT-1240: creating a customer shows only the core fields; the rest sits in "Weitere Angaben". */

const D = DE_CUSTOMERS.dialog;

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
        body: JSON.stringify(createMockCustomer({ id: 'cust-new', first_name: 'Anna', last_name: 'Muster' })),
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

async function openDialog(page: Page) {
  const corePage = new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer);
  await corePage.navigate('/customers');
  await corePage.createButton.first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
}

async function expectInView(page: Page, locator: ReturnType<Page['getByLabel']>) {
  await expect(locator).toBeInViewport({ ratio: 1 });
}

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 768, height: 1024 },
  { width: 375, height: 812 },
]) {
  test.describe(`Customer create core fields at ${viewport.width}px (AUT-1240)`, () => {
    test.use({ viewport });

    test('WHEN the dialog opens THEN only the core fields, the required marker and the first name focus show without scrolling', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      await mockCustomers(page, () => undefined);
      await openDialog(page);

      for (const label of [D.type, D.firstName, D.lastName, D.phone, D.email]) {
        await expectInView(page, page.getByLabel(label).first());
      }
      await expect(page.getByLabel(D.firstName)).toBeFocused();
      await expect(page.getByLabel(D.lastName)).toHaveAttribute('aria-required', 'true');
      await expect(page.getByText(D.requiredHint)).toBeVisible();
      await expect(page.getByRole('button', { name: D.moreDetails })).toHaveAttribute('aria-expanded', 'false');
      for (const label of [D.street, D.zip, D.city, D.paymentTerms.days, D.paymentTerms.text]) {
        await expect(page.getByRole('dialog').getByLabel(label, { exact: true })).toBeHidden();
      }
      await expect(page.getByRole('button', { name: D.createCustomer })).toBeInViewport();
      await expectNoPageScroll(page);
      expect(problems).toEqual([]);
      await testInfo.attach(`customer-create-core-fields-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test('WHEN "Weitere Angaben" is opened THEN every former field is reachable and a hidden error opens the section', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      let created: Record<string, unknown> | null = null;
      await mockCustomers(page, (body) => {
        created = body;
      });
      await openDialog(page);

      const more = page.getByRole('button', { name: D.moreDetails });
      expect((await more.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await more.click();
      await expect(more).toHaveAttribute('aria-expanded', 'true');
      for (const label of [D.street, D.zip, D.city, D.country, D.paymentTerms.days, D.paymentTerms.text]) {
        await expect(page.getByRole('dialog').getByLabel(label, { exact: true })).toBeVisible();
      }
      for (const label of [DE_CUSTOMERS.salutation.title, DE_CUSTOMERS.salutation.titleSuffix, DE_CUSTOMERS.salutation.letterSalutation]) {
        await expect(page.getByRole('dialog').getByLabel(label, { exact: true })).toBeAttached();
      }
      await expect(page.getByRole('dialog').getByTestId('customer-price-group-select')).toBeAttached();
      await expect(page.getByRole('dialog').getByRole('combobox', { name: DE_CUSTOMERS.block.label })).toBeAttached();
      await testInfo.attach(`customer-create-more-details-open-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await page.getByLabel(D.lastName).fill('Muster');
      await page.getByLabel(D.paymentTerms.days).fill('-3');
      await more.click();
      await expect(more).toHaveAttribute('aria-expanded', 'false');
      await page.getByRole('button', { name: D.createCustomer }).click();
      await expect(more).toHaveAttribute('aria-expanded', 'true');
      await expect(page.getByText(D.paymentTerms.errors.range.replace('{{max}}', '365'))).toBeVisible();
      expect(created).toBeNull();
      expect(problems).toEqual([]);
      await testInfo.attach(`customer-create-hidden-error-opens-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test('WHEN the type is company THEN only the company name is required, not the last name', async ({ page }, testInfo) => {
      await mockCustomers(page, () => undefined);
      await openDialog(page);
      await page.getByRole('combobox', { name: D.type }).click();
      await page.getByRole('option', { name: D.company }).click();
      await expect(page.getByLabel(D.companyName)).toHaveAttribute('aria-required', 'true');
      await expect(page.getByLabel(D.lastName)).toHaveAttribute('aria-required', 'false');
      await testInfo.attach(`customer-create-company-required-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test('WHEN the core fields are filled with the keyboard only THEN Enter in the e-mail field creates the customer', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      let created: Record<string, unknown> | null = null;
      await mockCustomers(page, (body) => {
        created = body;
      });
      await openDialog(page);

      await expect(page.getByLabel(D.firstName)).toBeFocused();
      await page.keyboard.type('Anna');
      await page.keyboard.press('Tab');
      await page.keyboard.type('Muster');
      await page.keyboard.press('Tab');
      await page.keyboard.type('+43 660 1234567');
      await page.keyboard.press('Tab');
      await page.keyboard.type('anna@example.test');
      await testInfo.attach(`customer-create-keyboard-filled-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      await page.keyboard.press('Enter');

      await expect.poll(() => created).toMatchObject({
        first_name: 'Anna',
        last_name: 'Muster',
        phone: '+43 660 1234567',
        email: 'anna@example.test',
      });
      await expect(page.getByRole('dialog')).toHaveCount(0);
      expect(problems).toEqual([]);
      await testInfo.attach(`customer-create-keyboard-saved-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });
}
