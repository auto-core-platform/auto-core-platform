import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockListResponse } from './utils/mock-factories';
import { DE_CUSTOMERS } from './helpers/de-customers';
import { expectNoPageScroll } from './utils/phone-layout';

async function fillRequiredAddress(page: Page) {
  await page.getByLabel(DE_CUSTOMERS.dialog.street, { exact: true }).fill('Hauptstraße 1');
  await page.getByLabel(DE_CUSTOMERS.dialog.zip, { exact: true }).fill('1010');
  await page.getByLabel(DE_CUSTOMERS.dialog.city, { exact: true }).fill('Wien');
}


/** AUT-1238: a create refused because the email is taken names the existing customer and keeps the entries. */

const EMAIL = 'petra.pendler@example.at';

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

async function mockCustomers(page: Page, createResponse: { status: number; body: unknown }) {
  await mockJson(page, '/api/me/sites', []);
  await mockJson(page, '/api/saved-views', []);
  await mockJson(page, '/api/labor/price-groups', { data: [] });
  await mockJson(page, '/api/parts-price-groups', []);
  await mockJson(page, '/api/customers/capped-count', { count: 0, isCapped: false });
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), async (route) => {
    if (route.request().method() === 'POST') {
      await route.fulfill({
        status: createResponse.status,
        contentType: 'application/json',
        body: JSON.stringify(createResponse.body),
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

const EMAIL_TAKEN = {
  status: 409,
  body: {
    code: 'CUSTOMER_EMAIL_TAKEN',
    message: 'Another customer already uses this email address.',
    existingCustomerId: 'cust-existing',
    existingCustomerName: 'Max Mustermann',
  },
};

/** Console, page and network errors of the flow; the expected 409 is not one of them. */
function watchForErrors(page: Page) {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('409')) problems.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`));
  page.on('response', (response) => {
    if (response.status() >= 400 && response.status() !== 409) problems.push(`${response.status()}: ${response.url()}`);
  });
  return problems;
}

async function submitPetra(page: Page) {
  const corePage = new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer);
  await corePage.navigate('/customers');
  await corePage.createButton.first().click();
  await page.getByLabel(DE_CUSTOMERS.dialog.firstName).fill('Petra');
  await page.getByLabel(DE_CUSTOMERS.dialog.lastName).fill('Pendler');
  await fillRequiredAddress(page);
  await page.getByRole('textbox', { name: DE_CUSTOMERS.dialog.email, exact: true }).fill(EMAIL);
  await page.getByRole('button', { name: DE_CUSTOMERS.dialog.moreDetails }).click();
  await page.getByLabel(DE_CUSTOMERS.dialog.street, { exact: true }).fill('Hauptstraße 1');
  await page.getByRole('button', { name: DE_CUSTOMERS.dialog.createCustomer }).click();
}

for (const viewport of [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
]) {
  test.describe(`Customer email taken at ${viewport.width}px (AUT-1238)`, () => {
    test.use({ viewport });

    test('WHEN "Kunde anlegen" hits a taken email THEN the dialog stays with all inputs and the email field links the customer (AUT-2469)', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      await mockCustomers(page, EMAIL_TAKEN);
      await submitPetra(page);

      const dialog = page.getByRole('dialog');
      await expect(dialog.getByText('Diese E-Mail gehört bereits zu Max Mustermann.')).toBeVisible();
      const link = dialog.getByRole('link', { name: DE_CUSTOMERS.dialog.openExisting });
      await expect(link).toHaveAttribute('href', '/customers/cust-existing');
      expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await expect(page.getByLabel(DE_CUSTOMERS.dialog.firstName)).toHaveValue('Petra');
      await expect(page.getByLabel(DE_CUSTOMERS.dialog.lastName)).toHaveValue('Pendler');
      await expect(page.getByRole('textbox', { name: DE_CUSTOMERS.dialog.email, exact: true })).toHaveValue(EMAIL);
      // No placeholder or error row appears in the list behind the dialog.
      await expect(page.getByRole('alert').filter({ hasText: DE_CUSTOMERS.dialog.saveFailed })).toHaveCount(0);
      await expect(page.getByText('Petra Pendler')).toHaveCount(0);
      await expectNoPageScroll(page);
      expect(problems).toEqual([]);
      await testInfo.attach(`customer-email-taken-create-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test('WHEN the email is invalid or the phone too short THEN both buttons show inline errors, keep the inputs and send nothing (AUT-2469)', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      let posts = 0;
      await mockCustomers(page, { status: 201, body: { id: 'cust-new', type: 'PRIVATE', first_name: 'Max', last_name: 'Muster' } });
      await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), async (route) => {
        if (route.request().method() === 'POST') posts += 1;
        await route.fallback();
      });
      const corePage = new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer);
      await corePage.navigate('/customers');
      await corePage.createButton.first().click();
      await page.getByLabel(DE_CUSTOMERS.dialog.firstName).fill('Max');
      await page.getByLabel(DE_CUSTOMERS.dialog.lastName).fill('Muster');
      await fillRequiredAddress(page);
      const email = page.getByRole('textbox', { name: DE_CUSTOMERS.dialog.email, exact: true });
      await email.fill('kein-email');
      await page.getByLabel(DE_CUSTOMERS.dialog.phone).fill('abc');
      for (const name of [DE_CUSTOMERS.dialog.createCustomer, DE_CUSTOMERS.dialog.createAndOpen]) {
        await page.getByRole('button', { name }).click();
        await expect(page.getByText(DE_CUSTOMERS.dialog.errors.email)).toBeVisible();
        await expect(page.getByText(DE_CUSTOMERS.dialog.errors.phone)).toBeVisible();
        await expect(page.getByRole('dialog')).toBeVisible();
        await expect(page.getByLabel(DE_CUSTOMERS.dialog.lastName)).toHaveValue('Muster');
      }
      await page.getByLabel(DE_CUSTOMERS.dialog.phone).fill('123');
      await page.getByRole('button', { name: DE_CUSTOMERS.dialog.createCustomer }).click();
      await expect(page.getByText(DE_CUSTOMERS.dialog.errors.phone)).toBeVisible();
      expect(posts).toBe(0);
      expect(problems).toEqual([]);
      await testInfo.attach(`customer-invalid-email-phone-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      // Fixing both fields and submitting again creates the customer once and closes the dialog.
      await email.fill('max.muster@example.at');
      await page.getByLabel(DE_CUSTOMERS.dialog.phone).fill('+43 660 1234567');
      await page.getByRole('button', { name: DE_CUSTOMERS.dialog.createCustomer }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      expect(posts).toBe(1);
      await testInfo.attach(`customer-fixed-and-created-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test('WHEN the server answers 500 THEN the dialog stays with one message, then a fixed retry creates the customer (AUT-2469)', async ({ page }, testInfo) => {
      let attempt = 0;
      await mockJson(page, '/api/me/sites', []);
      await mockJson(page, '/api/saved-views', []);
      await mockJson(page, '/api/labor/price-groups', { data: [] });
      await mockJson(page, '/api/parts-price-groups', []);
      await mockJson(page, '/api/customers/capped-count', { count: 0, isCapped: false });
      await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), async (route) => {
        if (route.request().method() !== 'POST') {
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) });
          return;
        }
        attempt += 1;
        await route.fulfill(
          attempt === 1
            ? { status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'boom' }) }
            : { status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'cust-new', type: 'PRIVATE', first_name: 'Petra', last_name: 'Pendler' }) },
        );
      });
      const corePage = new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer);
      await corePage.navigate('/customers');
      await corePage.createButton.first().click();
      await page.getByLabel(DE_CUSTOMERS.dialog.firstName).fill('Petra');
      await page.getByLabel(DE_CUSTOMERS.dialog.lastName).fill('Pendler');
      await fillRequiredAddress(page);
      await page.getByRole('button', { name: DE_CUSTOMERS.dialog.createCustomer }).click();

      const dialog = page.getByRole('dialog');
      // AUT-2701: the refused create keeps the dialog open; no placeholder row replaces it.
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('alert')).toBeInViewport();
      await expect(page.getByLabel(DE_CUSTOMERS.dialog.lastName)).toHaveValue('Pendler');
      await expect(page.getByText('Petra Pendler')).toHaveCount(0);
      await testInfo.attach(`customer-create-500-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await page.getByRole('button', { name: DE_CUSTOMERS.dialog.createCustomer }).click();
      await expect(dialog).toHaveCount(0);
      expect(attempt).toBe(2);
    });

    test('WHEN Enter (Anlegen und öffnen) hits a taken email THEN the email field names the customer and links it (AUT-2369)', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      await mockCustomers(page, EMAIL_TAKEN);
      const corePage = new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer);
      await corePage.navigate('/customers');
      await corePage.createButton.first().click();
      await page.getByLabel(DE_CUSTOMERS.dialog.firstName).fill('Petra');
      await page.getByLabel(DE_CUSTOMERS.dialog.lastName).fill('Pendler');
      await page.getByRole('textbox', { name: DE_CUSTOMERS.dialog.email, exact: true }).fill(EMAIL);
      await fillRequiredAddress(page);
      await page.getByLabel(DE_CUSTOMERS.dialog.lastName).press('Enter');

      const dialog = page.getByRole('dialog');
      await expect(dialog.getByText('Diese E-Mail gehört bereits zu Max Mustermann.')).toBeVisible();
      const link = dialog.getByRole('link', { name: DE_CUSTOMERS.dialog.openExisting });
      await expect(link).toHaveAttribute('href', '/customers/cust-existing');
      expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await expect(page.getByText(DE_CUSTOMERS.dialog.saveFailed)).toHaveCount(0);
      await expect(page.getByLabel(DE_CUSTOMERS.dialog.firstName)).toHaveValue('Petra');
      await expect(page.getByRole('textbox', { name: DE_CUSTOMERS.dialog.email, exact: true })).toHaveValue(EMAIL);
      expect(problems).toEqual([]);
      await testInfo.attach(`customer-email-taken-dialog-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test('WHEN the UID is invalid THEN the UID field shows the reason, not the generic toast (AUT-2369)', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      await mockCustomers(page, {
        status: 400,
        body: { statusCode: 400, code: 'CUSTOMER_VAT_ID_INVALID', message: 'vat_id is not valid', field: 'vat_id' },
      });
      const corePage = new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer);
      await corePage.navigate('/customers');
      await corePage.createButton.first().click();
      await page.getByRole('combobox', { name: DE_CUSTOMERS.dialog.type }).click();
      await page.getByRole('option', { name: DE_CUSTOMERS.dialog.company }).click();
      await page.getByLabel(DE_CUSTOMERS.dialog.companyName).fill('Firma');
      await fillRequiredAddress(page);
      await page.getByRole('button', { name: DE_CUSTOMERS.dialog.moreDetails }).click();
      await page.getByLabel(DE_CUSTOMERS.dialog.vatId).fill('ATU123');
      await page.getByLabel(DE_CUSTOMERS.dialog.companyName).press('Enter');

      const message = page.getByText(/Die UID ist ungültig/);
      await expect(message).toBeVisible();
      await expect(page.getByLabel(DE_CUSTOMERS.dialog.vatId)).toHaveValue('ATU123');
      await expect(page.getByText(DE_CUSTOMERS.dialog.saveFailed)).toHaveCount(0);
      await message.scrollIntoViewIfNeeded();
      expect(problems.filter((p) => !p.includes('400'))).toEqual([]);
      await testInfo.attach(`customer-vat-invalid-dialog-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });
}
