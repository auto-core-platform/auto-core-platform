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
]) {
  test.describe(`Customer email taken at ${viewport.width}px (AUT-1238)`, () => {
    test.use({ viewport });

    test('WHEN the email is taken THEN the row says whose it is and links the existing customer', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      await mockCustomers(page, EMAIL_TAKEN);
      await submitPetra(page);

      await test.step('the refused row names the existing customer and links to it', async () => {
        const alert = page.getByRole('alert');
        await expect(alert).toContainText('Diese E-Mail gehört bereits zu Max Mustermann.');
        await expect(alert).not.toContainText('PRISMA');
        const link = alert.getByRole('link', { name: DE_CUSTOMERS.dialog.openExisting });
        await expect(link).toHaveAttribute('href', '/customers/cust-existing');
        expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
        await expectNoPageScroll(page);
        expect(problems).toEqual([]);
        await testInfo.attach(`customer-email-taken-row-de-${viewport.width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        });
      });

      await test.step('Edit reopens the dialog with every entry', async () => {
        await page.getByRole('alert').getByRole('button', { name: DE_CUSTOMERS.dialog.editEntries }).click();

        await expect(page.getByLabel(DE_CUSTOMERS.dialog.firstName)).toHaveValue('Petra');
        await expect(page.getByLabel(DE_CUSTOMERS.dialog.lastName)).toHaveValue('Pendler');
        await expect(page.getByRole('textbox', { name: DE_CUSTOMERS.dialog.email, exact: true })).toHaveValue(EMAIL);
        const street = page.getByLabel(DE_CUSTOMERS.dialog.street, { exact: true });
        if (!(await street.isVisible())) await page.getByRole('button', { name: DE_CUSTOMERS.dialog.moreDetails }).click();
        await expect(street).toHaveValue('Hauptstraße 1');
        // The screenshot has to show the street value that survived Edit, so bring it into view first.
        await street.scrollIntoViewIfNeeded();
        await expect(street).toBeInViewport();
        await expect(page.getByRole('alert')).toHaveCount(0);
        expect(problems).toEqual([]);
        await testInfo.attach(`customer-email-taken-edit-de-${viewport.width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        });
      });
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
      await page.getByLabel(DE_CUSTOMERS.dialog.vatId).fill('123');
      await page.getByLabel(DE_CUSTOMERS.dialog.companyName).press('Enter');

      const message = page.getByText(/Die UID ist ungültig/);
      await expect(message).toBeVisible();
      await expect(page.getByLabel(DE_CUSTOMERS.dialog.vatId)).toHaveValue('123');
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
