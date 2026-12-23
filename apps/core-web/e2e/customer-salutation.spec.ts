import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockCustomerDetailResponse } from './utils/mock-factories';
import { DE_CUSTOMERS } from './helpers/de-customers';
import { expectNoPageScroll } from './utils/phone-layout';
import { openContactMore } from './utils/open-contact-more';

/**
 * AUT-1168: salutation, title, title suffix and letter greeting on the customer detail page.
 * API calls are mocked; the PATCH body is the contract with the API.
 */

const CUSTOMER_ID = 'cust-salutation-001';
const VIEWPORTS = [
  { name: '375', width: 375, height: 812 },
  { name: '1280', width: 1280, height: 800 },
] as const;

async function mockCustomer(page: Page, initial: Record<string, unknown> = {}) {
  let detail: Record<string, unknown> = {
    ...createMockCustomerDetailResponse({ id: CUSTOMER_ID, first_name: 'Max', last_name: 'Muster' }),
    ...initial,
  };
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
      detail = { ...detail, ...(route.request().postDataJSON() as Record<string, unknown>) };
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(detail) });
  });
}

for (const viewport of VIEWPORTS) {
  test.describe(`Customer salutation fields at ${viewport.name}px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
    });

    test('shows the stored salutation, title, suffix and letter greeting', async ({ page }, testInfo) => {
      await mockCustomer(page, {
        salutation: 'MR',
        title: 'Dr.',
        title_suffix: 'BSc',
        letter_salutation: 'Lieber Max',
      });
      await page.goto(`/customers/${CUSTOMER_ID}`);
      await openContactMore(page);

      await expect(page.getByRole('button', { name: 'Dr.', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'BSc', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Lieber Max', exact: true })).toBeVisible();
      await expect(page.getByRole('combobox', { name: DE_CUSTOMERS.salutation.aria.salutation })).toContainText(
        DE_CUSTOMERS.salutation.options.MR,
      );
      if (viewport.width < 768) await expectNoPageScroll(page);
      await testInfo.attach(`customer-salutation-detail-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test('edits the title and the salutation and persists them', async ({ page }, testInfo) => {
      await mockCustomer(page);
      await page.goto(`/customers/${CUSTOMER_ID}`);
      await openContactMore(page);

      const titlePatch = page.waitForRequest(
        (req) => req.method() === 'PATCH' && req.url().includes(`/api/customers/${CUSTOMER_ID}`),
      );
      await page
        .getByText(DE_CUSTOMERS.salutation.title, { exact: true })
        .locator('xpath=..')
        .getByRole('button')
        .click();
      const input = page.getByRole('textbox', { name: DE_CUSTOMERS.salutation.aria.title });
      await expect(input).toBeFocused();
      if (viewport.width < 768) expect((await input.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await input.fill('Dr.');
      await input.blur();
      expect((await titlePatch).postDataJSON()).toMatchObject({ title: 'Dr.' });
      await expect(page.getByRole('button', { name: 'Dr.', exact: true })).toBeVisible();

      const suffixPatch = page.waitForRequest(
        (req) => req.method() === 'PATCH' && req.url().includes(`/api/customers/${CUSTOMER_ID}`),
      );
      await page
        .getByText(DE_CUSTOMERS.salutation.titleSuffix, { exact: true })
        .locator('xpath=..')
        .getByRole('button')
        .click();
      const suffixInput = page.getByRole('textbox', { name: DE_CUSTOMERS.salutation.aria.titleSuffix });
      await expect(suffixInput).toBeFocused();
      await suffixInput.fill('BSc');
      await suffixInput.blur();
      expect((await suffixPatch).postDataJSON()).toMatchObject({ title_suffix: 'BSc' });
      await expect(page.getByRole('button', { name: 'BSc', exact: true })).toBeVisible();

      const salutationPatch = page.waitForRequest(
        (req) => req.method() === 'PATCH' && req.url().includes(`/api/customers/${CUSTOMER_ID}`),
      );
      await page.getByRole('combobox', { name: DE_CUSTOMERS.salutation.aria.salutation }).click();
      await page.getByRole('option', { name: DE_CUSTOMERS.salutation.options.MS }).click();
      expect((await salutationPatch).postDataJSON()).toMatchObject({ salutation: 'MS' });
      await expect(page.getByRole('combobox', { name: DE_CUSTOMERS.salutation.aria.salutation })).toContainText(
        DE_CUSTOMERS.salutation.options.MS,
      );
      await testInfo.attach(`customer-salutation-edited-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test('company customers show no personal salutation fields', async ({ page }, testInfo) => {
      await mockCustomer(page, { type: 'COMPANY', company_name: 'Muster GmbH' });
      await page.goto(`/customers/${CUSTOMER_ID}`);
      await expect(page.getByText('Muster GmbH').first()).toBeVisible();
      await expect(page.getByRole('combobox', { name: DE_CUSTOMERS.salutation.aria.salutation })).toHaveCount(0);
      await testInfo.attach(`customer-salutation-company-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });
}
