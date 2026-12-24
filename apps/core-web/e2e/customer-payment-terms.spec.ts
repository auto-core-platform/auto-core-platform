import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockCustomer, createMockCustomerDetailResponse, createMockListResponse } from './utils/mock-factories';
import { DE_CUSTOMERS } from './helpers/de-customers';
import { expectNoPageScroll } from './utils/phone-layout';
import { openContactMore } from './utils/open-contact-more';

async function fillRequiredAddress(page: Page) {
  await page.getByLabel(DE_CUSTOMERS.dialog.street, { exact: true }).fill('Hauptstraße 1');
  await page.getByLabel(DE_CUSTOMERS.dialog.zip, { exact: true }).fill('1010');
  await page.getByLabel(DE_CUSTOMERS.dialog.city, { exact: true }).fill('Wien');
}


const TERMS = DE_CUSTOMERS.dialog.paymentTerms;

async function mockCustomers(page: Page, onCreate: (body: Record<string, unknown>) => void) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), async (route) => {
    if (route.request().method() === 'POST') {
      onCreate(route.request().postDataJSON() as Record<string, unknown>);
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(createMockCustomer({ id: 'cust-new', first_name: 'Ada', last_name: 'Lovelace' })),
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

async function mockDetail(page: Page, id: string, terms: { days: number | null; text: string | null }) {
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${id}`), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        createMockCustomerDetailResponse({ id, payment_terms_days: terms.days, payment_terms_text: terms.text }),
      ),
    }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${id}/activity`)), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } }),
    }),
  );
}

for (const viewport of [
  { width: 375, height: 812 },
  { width: 1280, height: 900 },
]) {
  test.describe(`Customer payment terms form at ${viewport.width}px (AUT-1170)`, () => {
    test.use({ viewport });

    test('WHEN Zahlungsziel is empty THEN the company default is only a placeholder, no helper line (AUT-2472, AUT-2629)', async ({ page }, testInfo) => {
      await mockCustomers(page, () => {});
      const corePage = new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer);
      await corePage.navigate('/customers');
      await corePage.createButton.first().click();
      await page.getByRole('button', { name: DE_CUSTOMERS.dialog.moreDetails }).click();
      const days = page.getByLabel(TERMS.days);
      await days.scrollIntoViewIfNeeded();
      await expect(days).toBeVisible();
      await expect(days).toHaveAttribute('placeholder', TERMS.daysPlaceholder);
      expect(TERMS.daysPlaceholder.length).toBeLessThanOrEqual(60);
      await expect(page.getByRole('dialog').getByText(TERMS.daysPlaceholder)).toHaveCount(0);
      await expect(page.getByText('Leer: Standard der Firma')).toHaveCount(0);
      await expect(page.getByLabel(TERMS.text)).toBeVisible();
      // No sentence under the e-mail checkbox; the checkbox keeps its label.
      const dialog = page.getByRole('dialog');
      const checkbox = dialog.getByRole('checkbox', { name: DE_CUSTOMERS.dialog.contactEmailOkLabel });
      await expect(checkbox).toBeVisible();
      await expect(dialog.getByText(DE_CUSTOMERS.dialog.contactEmailOkDescriptionEstimate)).toHaveCount(0);
      await testInfo.attach(`customer-payment-terms-placeholder-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      await checkbox.scrollIntoViewIfNeeded();
      await expect(checkbox).toBeInViewport();
      await testInfo.attach(`customer-email-checkbox-no-sentence-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test('WHEN Zahlungsziel is empty in the customer detail THEN placeholder only, label kept, no helper line (AUT-2472, AUT-2629)', async ({ page }, testInfo) => {
      const CUSTOMER_ID = 'cust-terms-detail';
      await mockDetail(page, CUSTOMER_ID, { days: null, text: null });
      await page.goto(`/customers/${CUSTOMER_ID}`);
      await openContactMore(page);
      const days = page.getByLabel(TERMS.days);
      await days.scrollIntoViewIfNeeded();
      await expect(days).toBeVisible();
      await expect(days).toHaveAttribute('placeholder', TERMS.daysPlaceholder);
      await expect(page.getByLabel(TERMS.text)).toBeVisible();
      await expect(page.getByText('Leer: Standard der Firma')).toHaveCount(0);
      await expect(page.getByText(TERMS.daysPlaceholder)).toHaveCount(0);
      await expect(days).toBeEditable();
      await testInfo.attach(`customer-payment-terms-detail-placeholder-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test('WHEN the terms are negative or not whole THEN a field error shows and nothing is sent; WHEN valid THEN they are sent', async ({ page }, testInfo) => {
      let created: Record<string, unknown> | null = null;
      await mockCustomers(page, (body) => {
        created = body;
      });
      const corePage = new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer);
      await corePage.navigate('/customers');
      await corePage.createButton.first().click();

      await page.getByLabel(DE_CUSTOMERS.dialog.firstName).fill('Ada');
      await page.getByLabel(DE_CUSTOMERS.dialog.lastName).fill('Lovelace');
      await fillRequiredAddress(page);
      await page.getByRole('button', { name: DE_CUSTOMERS.dialog.moreDetails }).click();
      const days = page.getByLabel(TERMS.days);
      await days.scrollIntoViewIfNeeded();
      if (viewport.width < 640) {
        expect((await days.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }

      await days.fill('-3');
      await page.getByRole('button', { name: DE_CUSTOMERS.dialog.createCustomer }).click();
      await expect(page.getByText(TERMS.errors.range.replace('{{max}}', '365'))).toBeVisible();
      expect(created).toBeNull();
      await testInfo.attach(`customer-payment-terms-error-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await days.fill('14');
      await page.getByLabel(TERMS.text).fill('Zahlbar binnen 14 Tagen.');
      await expectNoPageScroll(page);
      await testInfo.attach(`customer-payment-terms-valid-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      await page.getByRole('button', { name: DE_CUSTOMERS.dialog.createCustomer }).click();
      await expect.poll(() => created).toMatchObject({
        payment_terms_days: 14,
        payment_terms_text: 'Zahlbar binnen 14 Tagen.',
      });
    });
  });
}

test.describe('Payment terms without the permission at 375px (AUT-2827)', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('WHEN Verkauf opens a customer THEN the terms are readable and cannot be changed', async ({ page }, testInfo) => {
    const ID = 'cust-terms-role';
    await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'SALES'));
    await mockDetail(page, ID, { days: 30, text: 'Netto 30 Tage' });
    await page.goto(`/customers/${ID}`);
    await openContactMore(page);
    const section = page.getByTestId('customer-payment-terms-readonly');
    await section.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await expect(section.getByText('30', { exact: true })).toBeVisible();
    await expect(section.getByText('Netto 30 Tage')).toBeVisible();
    await expect(section.getByRole('button', { name: TERMS.save })).toHaveCount(0);
    const hint = section.getByRole('button', { name: TERMS.readOnlyHintLabel });
    await expect(async () => {
      const box = await hint.boundingBox();
      expect(Math.round(Math.min(box?.width ?? 0, box?.height ?? 0))).toBeGreaterThanOrEqual(44);
    }).toPass();
    await expectNoPageScroll(page);
    await testInfo.attach('customer-payment-terms-sales-readonly-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});
