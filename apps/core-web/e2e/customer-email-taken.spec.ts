import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockCustomer, createMockListResponse } from './utils/mock-factories';
import { DE_CUSTOMERS } from './helpers/de-customers';
import { expectNoPageScroll } from './utils/phone-layout';
import deCommon from '../../../locales/de/common.json' with { type: 'json' };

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
    existingCustomerName: 'Petra Pendler',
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
  await page.getByRole('textbox', { name: DE_CUSTOMERS.dialog.email, exact: true }).fill(EMAIL);
  await page.getByRole('button', { name: DE_CUSTOMERS.dialog.moreDetails }).click();
  await page.getByLabel(DE_CUSTOMERS.dialog.street).fill('Hauptstraße 1');
  await page.getByRole('button', { name: DE_CUSTOMERS.dialog.createCustomer }).click();
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  test.describe(`Customer email taken at ${viewport.width}px (AUT-1238)`, () => {
    test.use({ viewport });

    test('WHEN the email is taken THEN the row says whose it is and links the existing customer', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      await mockCustomers(page, EMAIL_TAKEN);
      await submitPetra(page);

      const alert = page.getByRole('alert');
      await expect(alert).toContainText('Diese E-Mail gehört bereits zu Petra Pendler.');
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

    test('WHEN Edit is chosen THEN the dialog reopens with every entry', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      await mockCustomers(page, EMAIL_TAKEN);
      await submitPetra(page);

      await page.getByRole('alert').getByRole('button', { name: DE_CUSTOMERS.dialog.editEntries }).click();

      await expect(page.getByLabel(DE_CUSTOMERS.dialog.firstName)).toHaveValue('Petra');
      await expect(page.getByLabel(DE_CUSTOMERS.dialog.lastName)).toHaveValue('Pendler');
      await expect(page.getByRole('textbox', { name: DE_CUSTOMERS.dialog.email, exact: true })).toHaveValue(EMAIL);
      const street = page.getByLabel(DE_CUSTOMERS.dialog.street);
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

    test('WHEN a customer is created THEN the toast action is translated', async ({ page }, testInfo) => {
      const problems = watchForErrors(page);
      await mockCustomers(page, {
        status: 201,
        body: createMockCustomer({ id: 'cust-new', first_name: 'Petra', last_name: 'Pendler' }),
      });
      await submitPetra(page);

      const toast = page.locator('[data-sonner-toast]').filter({ hasText: DE_CUSTOMERS.dialog.created });
      await expect(toast).toBeVisible();
      await expect(toast.getByRole('button', { name: deCommon.actions.open, exact: true })).toBeVisible();
      // The toast slides in; the screenshot is only evidence once it has settled and nothing covers it.
      await expect(toast).toHaveCSS('opacity', '1');
      await expect(toast).toHaveAttribute('data-mounted', 'true');
      // Settled means its position stopped changing between two reads.
      let previous = '';
      await expect
        .poll(async () => {
          const current = JSON.stringify(await toast.boundingBox());
          const settled = current === previous;
          previous = current;
          return settled;
        })
        .toBe(true);
      const hit = await toast.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return el.contains(top);
      });
      expect(hit).toBe(true);
      await expect(page.getByRole('button', { name: 'Open', exact: true })).toHaveCount(0);
      expect(problems).toEqual([]);
      await testInfo.attach(`customer-created-toast-open-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });
}
