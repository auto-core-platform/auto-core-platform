import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockCustomerDetailResponse } from './utils/mock-factories';
import { DE_CUSTOMERS } from './helpers/de-customers';

/**
 * AUT-2828: a move from Austria to Germany is one step, and a refused ZIP or country names its reason at the field.
 * API calls are mocked with the same ZIP rule as the API (AT 4 digits, DE 5 digits).
 */

const CUSTOMER_ID = 'cust-address-move-001';
const VIEWPORTS = [
  { name: '375', width: 375, height: 812 },
  { name: '1280', width: 1280, height: 800 },
] as const;

const ZIP_RULE: Record<string, RegExp> = { AT: /^\d{4}$/, DE: /^\d{5}$/ };

async function mockCustomer(page: Page) {
  let detail: Record<string, unknown> = {
    ...createMockCustomerDetailResponse({ id: CUSTOMER_ID, first_name: 'Klaus', last_name: 'Kombi' }),
    type: 'PRIVATE',
    address_street: 'Mariahilfer Straße 1',
    address_zip: '1050',
    address_city: 'Wien',
    address_country: 'AT',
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
      const body = route.request().postDataJSON() as Record<string, string>;
      patches.push(body);
      const merged = { ...detail, ...body } as Record<string, string>;
      const rule = ZIP_RULE[merged.address_country];
      if (rule && !rule.test(merged.address_zip)) {
        const countryChanged = 'address_country' in body;
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({
            statusCode: 400,
            code: 'CUSTOMER_VALIDATION_FAILED',
            message: 'Validation failed',
            field_issues: [
              { field: 'address_zip', code: 'invalid_zip' },
              ...(countryChanged ? [{ field: 'address_country', code: 'invalid_zip_for_country' }] : []),
            ],
          }),
        });
        return;
      }
      detail = merged;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(detail) });
  });
  return patches;
}

for (const viewport of VIEWPORTS) {
  test.describe(`Customer address move at ${viewport.name}px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
    });

    test('1050 Wien to 80331 München saves in one step from the address block', async ({ page }, testInfo) => {
      const patches = await mockCustomer(page);
      await page.goto(`/customers/${CUSTOMER_ID}`);

      await page.getByTestId('customer-address-block-open').click();
      await page.getByLabel(DE_CUSTOMERS.detail.fields.zip, { exact: true }).fill('80331');
      await page.getByLabel(DE_CUSTOMERS.detail.fields.city, { exact: true }).fill('München');
      await page.getByLabel(DE_CUSTOMERS.detail.fields.country, { exact: true }).fill('DE');
      await page.getByRole('button', { name: DE_CUSTOMERS.detail.addressBlock.save }).click();

      await expect(page.getByTestId('customer-address-block')).toHaveCount(0);
      await expect(page.getByRole('button', { name: '80331', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'München', exact: true })).toBeVisible();
      expect(patches).toEqual([{ address_zip: '80331', address_city: 'München', address_country: 'DE' }]);
      await testInfo.attach(`customer-address-moved-at-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });
    });

    test('a refused inline ZIP names the reason at the field and keeps the input', async ({ page }, testInfo) => {
      const patches = await mockCustomer(page);
      await page.goto(`/customers/${CUSTOMER_ID}`);

      await page.getByRole('button', { name: '1050', exact: true }).click();
      const zip = page.getByLabel(DE_CUSTOMERS.detail.aria.zip);
      await zip.fill('80331');
      await zip.press('Enter');

      await expect(page.getByRole('alert').filter({ hasText: 'PLZ passt nicht zu Österreich (4 Ziffern)' })).toBeVisible();
      await expect(zip).toHaveValue('80331');
      await expect(page.getByRole('button', { name: /Erneut/ })).toHaveCount(0);
      await expect(page.getByText(DE_CUSTOMERS.detail.updateFailed)).toHaveCount(0);
      expect(patches).toEqual([{ address_zip: '80331' }]);
      await testInfo.attach(`customer-zip-refused-reason-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });
    });

    test('a refused inline country names the reason at the field and keeps the input', async ({ page }, testInfo) => {
      const patches = await mockCustomer(page);
      await page.goto(`/customers/${CUSTOMER_ID}`);

      await page.getByRole('button', { name: 'Österreich', exact: true }).click();
      const country = page.getByLabel(DE_CUSTOMERS.detail.aria.country);
      await country.fill('DE');
      await country.press('Enter');

      await expect(page.getByRole('alert').filter({ hasText: 'PLZ 1050 passt nicht zum neuen Land' })).toBeVisible();
      await expect(country).toHaveValue('DE');
      await expect(page.getByRole('button', { name: /Erneut/ })).toHaveCount(0);
      expect(patches).toEqual([{ address_country: 'DE' }]);
      await testInfo.attach(`customer-country-refused-reason-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });
    });

    test('a refused block shows the ZIP reason at the field and keeps all input', async ({ page }, testInfo) => {
      await mockCustomer(page);
      await page.goto(`/customers/${CUSTOMER_ID}`);

      await page.getByTestId('customer-address-block-open').click();
      const zip = page.getByLabel(DE_CUSTOMERS.detail.fields.zip, { exact: true });
      await zip.fill('80331');
      await page.getByRole('button', { name: DE_CUSTOMERS.detail.addressBlock.save }).click();

      const alert = page.getByRole('alert').filter({ hasText: 'PLZ passt nicht zu Österreich (4 Ziffern)' });
      await expect(alert).toBeVisible();
      await expect(zip).toHaveValue('80331');
      await expect(zip).toHaveAttribute('aria-invalid', 'true');
      await testInfo.attach(`customer-address-block-refused-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  });
}
