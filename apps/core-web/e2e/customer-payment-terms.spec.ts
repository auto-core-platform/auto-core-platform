import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockCustomer, createMockCustomerDetailResponse, createMockListResponse } from './utils/mock-factories';
import { DE_CUSTOMERS } from './helpers/de-customers';
import { expectNoPageScroll } from './utils/phone-layout';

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

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  test.describe(`Customer payment terms form at ${viewport.width}px (AUT-1170)`, () => {
    test.use({ viewport });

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

const DETAIL_ID = 'cust-terms-001';

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  test(`WHEN an existing customer's terms are edited on the detail page at ${viewport.width}px THEN invalid values are refused and the saved values show (AUT-1170)`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${DETAIL_ID}/activity`)), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } }),
      }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${DETAIL_ID}/notes`)), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
    );
    let detail = createMockCustomerDetailResponse({ id: DETAIL_ID, first_name: 'Jane', last_name: 'Smith' });
    const patches: Record<string, unknown>[] = [];
    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${DETAIL_ID}`), async (route) => {
      if (route.request().method() === 'PATCH') {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        patches.push(body);
        detail = { ...detail, ...body };
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(detail) });
    });

    await page.goto(`/customers/${DETAIL_ID}`);
    const days = page.getByLabel(TERMS.days);
    await days.scrollIntoViewIfNeeded();
    if (viewport.width < 640) {
      expect((await days.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }

    await days.fill('-2');
    await page.getByRole('button', { name: TERMS.save, exact: true }).click();
    await expect(page.getByText(TERMS.errors.range.replace('{{max}}', '365'))).toBeVisible();
    expect(patches).toHaveLength(0);
    await testInfo.attach(`customer-payment-terms-detail-error-de-${viewport.width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await days.fill('14');
    await page.getByLabel(TERMS.text).fill('Zahlbar binnen 14 Tagen.');
    await page.getByRole('button', { name: TERMS.save, exact: true }).click();
    await expect.poll(() => patches[0]).toMatchObject({
      payment_terms_days: 14,
      payment_terms_text: 'Zahlbar binnen 14 Tagen.',
    });

    await page.reload();
    await expect(page.getByLabel(TERMS.days)).toHaveValue('14');
    await expect(page.getByLabel(TERMS.text)).toHaveValue('Zahlbar binnen 14 Tagen.');
    await page.getByLabel(TERMS.days).scrollIntoViewIfNeeded();
    await expectNoPageScroll(page);
    await testInfo.attach(`customer-payment-terms-detail-saved-de-${viewport.width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
}
