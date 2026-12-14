import { test, expect, type Locator, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockCustomerDetailResponse } from './utils/mock-factories';
import { DE_CUSTOMERS } from './helpers/de-customers';

/**
 * AUT-2371: an inline e-mail or UID edit the API refuses with a specific code names the reason at the field,
 * keeps the editor open with the entry, sends exactly one PATCH and shows no generic toast.
 * API calls are mocked; the PATCH log counts the requests.
 */

const CUSTOMER_ID = 'cust-inline-refusal-001';
const VIEWPORTS = [
  { name: '375', width: 375, height: 812 },
  { name: '1280', width: 1280, height: 800 },
] as const;

type Refusal = { status: number; body: Record<string, unknown> };

async function mockCustomer(page: Page, refusal: Refusal) {
  const detail = {
    ...createMockCustomerDetailResponse({
      id: CUSTOMER_ID,
      first_name: 'Klaus',
      last_name: 'Kombi',
      email: 'klaus@example.at',
      vat_id: 'ATU12345678',
    }),
    type: 'COMPANY',
    company_name: 'Kombi GmbH',
  };
  const patches: Record<string, unknown>[] = [];
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/activity`)), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } }),
    }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), async (route) => {
    if (route.request().method() === 'PATCH') {
      patches.push(route.request().postDataJSON() as Record<string, unknown>);
      await route.fulfill({ status: refusal.status, contentType: 'application/json', body: JSON.stringify(refusal.body) });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(detail) });
  });
  return patches;
}

function watchForErrors(page: Page) {
  const problems: string[] = [];
  page.on('console', (message) => {
    // The refusal itself shows up as a failed resource; only app-side errors count.
    if (message.type() === 'error' && !message.text().includes('Failed to load resource')) problems.push(message.text());
  });
  page.on('pageerror', (error) => problems.push(error.message));
  return problems;
}

/** Centres the reason and fails while something (such as the fixed phone nav) covers it. */
async function revealAlert(alert: Locator) {
  await alert.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await expect(alert).toBeInViewport();
  await expect
    .poll(() =>
      alert.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return top !== null && el.contains(top);
      }),
    )
    .toBe(true);
}

async function editEmail(page: Page, value: string) {
  await page.getByRole('button', { name: `${DE_CUSTOMERS.detail.aria.email} ändern` }).click();
  const input = page.getByLabel(DE_CUSTOMERS.detail.aria.email);
  await input.fill(value);
  await input.press('Enter');
  return input;
}

for (const viewport of VIEWPORTS) {
  test.describe(`Customer inline refusals at ${viewport.name}px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
    });

    test('WHEN the e-mail is taken THEN the field names the customer with a link, one PATCH, no toast', async ({ page }, testInfo) => {
      const patches = await mockCustomer(page, {
        status: 409,
        body: {
          code: 'CUSTOMER_EMAIL_TAKEN',
          message: 'Another customer already uses this email address.',
          existingCustomerId: 'cust-max',
          existingCustomerName: 'Max Mustermann',
        },
      });
      const problems = watchForErrors(page);
      await page.goto(`/customers/${CUSTOMER_ID}`);

      const input = await editEmail(page, 'max@example.at');

      const alert = page.getByRole('alert').filter({ hasText: 'Diese E-Mail gehört bereits zu Max Mustermann.' });
      await expect(alert).toBeVisible();
      const link = alert.getByRole('link', { name: DE_CUSTOMERS.dialog.openExisting });
      await expect(link).toHaveAttribute('href', '/customers/cust-max');
      await link.scrollIntoViewIfNeeded();
      await link.click({ trial: true });
      if (viewport.width === 375) expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await expect(input).toHaveValue('max@example.at');
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
      expect(patches).toEqual([{ email: 'max@example.at' }]);
      expect(problems).toEqual([]);
      await revealAlert(alert);
      await testInfo.attach(`customer-inline-email-taken-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test('WHEN the e-mail is "kaputt" THEN the field shows a German error and exactly one PATCH is sent', async ({ page }, testInfo) => {
      const patches = await mockCustomer(page, {
        status: 400,
        body: { statusCode: 400, message: ['email must be an email'], error: 'Bad Request' },
      });
      const problems = watchForErrors(page);
      await page.goto(`/customers/${CUSTOMER_ID}`);

      const input = await editEmail(page, 'kaputt');

      const alert = page.getByRole('alert').filter({ hasText: DE_CUSTOMERS.dialog.errors.email });
      await expect(alert).toBeVisible();
      await expect(input).toHaveValue('kaputt');
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
      await expect(page.getByText('must be an email')).toHaveCount(0);
      expect(patches).toEqual([{ email: 'kaputt' }]);
      expect(problems).toEqual([]);
      await revealAlert(alert);
      await testInfo.attach(`customer-inline-email-invalid-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test('WHEN the UID "123" is saved THEN the field shows "UID ungültig" and stays open', async ({ page }, testInfo) => {
      const patches = await mockCustomer(page, {
        status: 400,
        body: { statusCode: 400, code: 'CUSTOMER_VAT_ID_INVALID', message: 'vat_id is not a valid AT VAT identifier format', field: 'vat_id' },
      });
      const problems = watchForErrors(page);
      await page.goto(`/customers/${CUSTOMER_ID}`);

      await page.getByRole('button', { name: 'ATU12345678', exact: true }).click();
      const input = page.getByLabel(DE_CUSTOMERS.detail.aria.vatId);
      await input.fill('123');
      await input.press('Enter');

      const alert = page.getByRole('alert').filter({ hasText: 'Die UID ist ungültig' });
      await expect(alert).toBeVisible();
      await expect(input).toHaveValue('123');
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
      expect(patches).toEqual([{ vat_id: '123' }]);
      expect(problems).toEqual([]);
      await revealAlert(alert);
      await testInfo.attach(`customer-inline-vat-id-invalid-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test('WHEN the API refuses without a specific code THEN the generic toast stays the fallback', async ({ page }, testInfo) => {
      const patches = await mockCustomer(page, { status: 500, body: { message: 'boom' } });
      await page.goto(`/customers/${CUSTOMER_ID}`);

      await editEmail(page, 'neu@example.at');

      const toast = page.locator('[data-sonner-toast][data-mounted="true"]').first();
      await expect(toast).toContainText(DE_CUSTOMERS.detail.updateFailed);
      await expect(page.getByRole('alert').filter({ hasText: /E-Mail/ })).toHaveCount(0);
      expect(patches).toEqual([{ email: 'neu@example.at' }]);
      await testInfo.attach(`customer-inline-generic-toast-fallback-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });
}
