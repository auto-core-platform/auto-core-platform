import { test, expect, type Locator, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockCustomerDetailResponse } from './utils/mock-factories';
import { DE_CUSTOMERS } from './helpers/de-customers';
import { openContactMore } from './utils/open-contact-more';

/**
 * AUT-2828: a refused ZIP or country names its reason at the field too; the address block moves AT to DE in one PATCH.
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

/** A null refusal accepts every PATCH and merges it into the customer. */
async function mockCustomer(page: Page, refusal: Refusal | null) {
  let detail: Record<string, unknown> = {
    ...createMockCustomerDetailResponse({
      id: CUSTOMER_ID,
      first_name: 'Klaus',
      last_name: 'Kombi',
      email: 'klaus@example.at',
      vat_id: 'ATU12345678',
      address_street: 'Mariahilfer Straße 1',
      address_zip: '1010',
      address_city: 'Wien',
      address_country: 'AT',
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
      const body = route.request().postDataJSON() as Record<string, unknown>;
      patches.push(body);
      if (!refusal) detail = { ...detail, ...body };
      await route.fulfill({ status: refusal?.status ?? 200, contentType: 'application/json', body: JSON.stringify(refusal?.body ?? detail) });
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

const ADDRESS_ISSUES = [
  { field: 'address_zip', code: 'invalid_zip' },
  { field: 'address_country', code: 'invalid_zip_for_country' },
];
const addressRefusal = (field_issues: unknown[]): Refusal => ({
  status: 400,
  body: { statusCode: 400, code: 'CUSTOMER_VALIDATION_FAILED', message: 'Validation failed', field_issues },
});

async function editInline(page: Page, display: string, label: string, value: string) {
  await page.getByRole('button', { name: display, exact: true }).click();
  const input = page.getByLabel(label);
  await expect(input).toBeFocused();
  await input.fill(value);
  await input.press('Enter');
  return input;
}

const ADDRESS_REFUSALS = [
  {
    name: 'an inline ZIP of another country',
    refusal: addressRefusal([ADDRESS_ISSUES[0]]),
    edit: (page: Page) => editInline(page, '1010', DE_CUSTOMERS.detail.aria.zip, '80331'),
    reason: 'PLZ passt nicht zu Österreich (4 Ziffern)',
    value: '80331',
    patch: { address_zip: '80331' },
    attachment: 'customer-zip-refused-reason',
  },
  {
    name: 'an inline country the ZIP does not fit',
    refusal: addressRefusal(ADDRESS_ISSUES),
    edit: (page: Page) => editInline(page, 'Österreich', DE_CUSTOMERS.detail.aria.country, 'DE'),
    reason: 'PLZ 1010 passt nicht zum neuen Land',
    value: 'DE',
    patch: { address_country: 'DE' },
    attachment: 'customer-country-refused-reason',
  },
  {
    name: 'a ZIP in the address block',
    refusal: addressRefusal([ADDRESS_ISSUES[0]]),
    edit: async (page: Page) => {
      await page.getByTestId('customer-address-block-open').click();
      const zip = page.getByLabel(DE_CUSTOMERS.detail.fields.zip, { exact: true });
      await zip.fill('80331');
      await page.getByRole('button', { name: DE_CUSTOMERS.detail.addressBlock.save }).click();
      return zip;
    },
    reason: 'PLZ passt nicht zu Österreich (4 Ziffern)',
    value: '80331',
    patch: { address_zip: '80331' },
    attachment: 'customer-address-block-refused',
  },
  {
    name: 'a country in the block whose UID does not fit',
    refusal: { status: 400, body: { statusCode: 400, code: 'CUSTOMER_VAT_ID_INVALID', message: 'vat_id is not valid', field: 'vat_id' } } as Refusal,
    edit: async (page: Page) => {
      await page.getByTestId('customer-address-block-open').click();
      await page.getByLabel(DE_CUSTOMERS.detail.fields.country, { exact: true }).fill('DE');
      await page.getByRole('button', { name: DE_CUSTOMERS.detail.addressBlock.save }).click();
      return page.getByLabel(DE_CUSTOMERS.detail.fields.vatId, { exact: true });
    },
    reason: 'Die UID ist ungültig',
    value: 'ATU12345678',
    patch: { address_country: 'DE' },
    attachment: 'customer-address-block-uid-refused',
  },
];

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
      expect(patches).toEqual([{ email: 'max@example.at', expected_values: { email: 'klaus@example.at' } }]);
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
      expect(patches).toEqual([{ email: 'kaputt', expected_values: { email: 'klaus@example.at' } }]);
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
      await openContactMore(page);

      await page.getByRole('button', { name: 'ATU12345678', exact: true }).click();
      const input = page.getByLabel(DE_CUSTOMERS.detail.aria.vatId);
      await expect(input).toBeFocused();
      await input.fill('123');
      await input.press('Enter');

      const alert = page.getByRole('alert').filter({ hasText: 'Die UID ist ungültig' });
      await expect(alert).toBeVisible();
      await expect(input).toHaveValue('123');
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
      expect(patches).toEqual([{ vat_id: '123', expected_values: { vat_id: 'ATU12345678' } }]);
      expect(problems).toEqual([]);
      await revealAlert(alert);
      await testInfo.attach(`customer-inline-vat-id-invalid-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test('WHEN a company moves from 1010 Wien to 80331 München THEN one PATCH with the UID saves the block', async ({ page }, testInfo) => {
      const patches = await mockCustomer(page, null);
      await page.goto(`/customers/${CUSTOMER_ID}`);

      await page.getByTestId('customer-address-block-open').click();
      await page.getByLabel(DE_CUSTOMERS.detail.fields.zip, { exact: true }).fill('80331');
      await page.getByLabel(DE_CUSTOMERS.detail.fields.city, { exact: true }).fill('München');
      await page.getByLabel(DE_CUSTOMERS.detail.fields.country, { exact: true }).fill('DE');
      await page.getByLabel(DE_CUSTOMERS.detail.fields.vatId, { exact: true }).fill('DE123456789');
      await page.getByRole('button', { name: DE_CUSTOMERS.detail.addressBlock.save }).click();

      await expect(page.getByTestId('customer-address-block')).toHaveCount(0);
      await expect(page.getByRole('button', { name: '80331', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'München', exact: true })).toBeVisible();
      expect(patches).toEqual([
        {
          address_zip: '80331',
          address_city: 'München',
          address_country: 'DE',
          vat_id: 'DE123456789',
          expected_values: { address_zip: '1010', address_city: 'Wien', address_country: 'AT', vat_id: 'ATU12345678' },
        },
      ]);
      await testInfo.attach(`customer-address-moved-at-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });
    });

    for (const refused of ADDRESS_REFUSALS) {
      test(`WHEN ${refused.name} is refused THEN the reason shows at the field, the input stays and no reload is offered`, async ({ page }, testInfo) => {
        const patches = await mockCustomer(page, refused.refusal);
        await page.goto(`/customers/${CUSTOMER_ID}`);

        const input = await refused.edit(page);

        const alert = page.getByRole('alert').filter({ hasText: refused.reason });
        await expect(alert).toBeVisible();
        await expect(input).toHaveValue(refused.value);
        await expect(page.getByRole('button', { name: /Erneut/ })).toHaveCount(0);
        await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
        expect(patches).toEqual([expect.objectContaining(refused.patch)]);
        await revealAlert(alert);
        await testInfo.attach(`${refused.attachment}-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });
      });
    }

    test('WHEN the API refuses without a specific code THEN the generic toast stays the fallback', async ({ page }, testInfo) => {
      const patches = await mockCustomer(page, { status: 500, body: { message: 'boom' } });
      await page.goto(`/customers/${CUSTOMER_ID}`);

      await editEmail(page, 'neu@example.at');

      const toast = page.locator('[data-sonner-toast][data-mounted="true"]').first();
      await expect(toast).toContainText(DE_CUSTOMERS.detail.updateFailed);
      await expect(page.getByRole('alert').filter({ hasText: /E-Mail/ })).toHaveCount(0);
      expect(patches).toEqual([{ email: 'neu@example.at', expected_values: { email: 'klaus@example.at' } }]);
      await testInfo.attach(`customer-inline-generic-toast-fallback-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });
}

test('WHEN someone else changed the phone meanwhile THEN both values are shown at 375px and the entry can be saved', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const patches = await mockCustomer(page, null);
  let stored = '0664 1000001';
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), async (route) => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as { expected_values?: { phone?: string } };
      if (body.expected_values?.phone === stored) return route.fallback();
      return route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: 409, code: 'CUSTOMER_FIELD_CONFLICT', message: 'Changed by someone else in the meantime.' }),
      });
    }
    const response = { ...createMockCustomerDetailResponse({ id: CUSTOMER_ID, first_name: 'Klaus', last_name: 'Kombi' }), phone: stored };
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(response) });
  });
  await page.goto(`/customers/${CUSTOMER_ID}`);
  await page.getByRole('button', { name: `${DE_CUSTOMERS.detail.aria.phone} ändern` }).click();
  const input = page.getByLabel(DE_CUSTOMERS.detail.aria.phone);
  await input.fill('0664 3000003');
  stored = '0664 2000002';
  await input.press('Enter');

  const dialog = page.getByTestId('customer-field-conflict');
  await expect(dialog).toContainText('0664 2000002');
  await expect(dialog).toContainText('0664 3000003');
  for (const name of [DE_CUSTOMERS.conflict.keepTheirs, DE_CUSTOMERS.conflict.keepMine]) {
    const button = dialog.getByRole('button', { name });
    await expect(button).toBeInViewport();
    await expect.poll(async () => Math.round((await button.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44);
  }
  await testInfo.attach('customer-field-conflict-de-375', { body: await page.screenshot(), contentType: 'image/png' });

  await dialog.getByRole('button', { name: DE_CUSTOMERS.conflict.keepMine }).click();
  await expect(dialog).toHaveCount(0);
  expect(patches).toEqual([{ phone: '0664 3000003', expected_values: { phone: '0664 2000002' } }]);
});
