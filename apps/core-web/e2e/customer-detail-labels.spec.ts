import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockCustomerDetailResponse } from './utils/mock-factories';
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' };

/** AUT-2676: customer detail shows a label per value, the country as a name, and history cards with field names only. */

const CUSTOMER_ID = 'cust-labels-001';
const OLD_VALUE = 'OLD-PRIVATE-VALUE';

async function mockJson(page: Page, path: string | RegExp, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

async function mockDetail(page: Page) {
  await mockJson(page, /\/api\/tyre-sets\/by-customer\/.*/, []);
  await mockJson(
    page,
    `/api/customers/${CUSTOMER_ID}`,
    createMockCustomerDetailResponse({
      id: CUSTOMER_ID,
      first_name: 'Jane',
      last_name: 'Smith',
      phone: '+43 1 234 5678',
      address_street: 'Hauptstraße 1',
      address_zip: '1010',
      address_city: 'Wien',
      address_country: 'AT',
    }),
  );
  await mockJson(page, new RegExp(`/api/customers/${CUSTOMER_ID}/activity`), {
    data: [
      {
        id: 'aud-1',
        type: 'audit',
        occurred_at: '2026-11-05T11:00:00.000Z',
        title: 'UPDATE',
        ref_id: 'aud-1',
        ref_link: null,
        summary: {
          action: 'UPDATE',
          changed_fields: ['phone', 'phone_digits', 'address_country', 'updatedAt'],
          diff: { phone: { before: OLD_VALUE, after: 'x' } },
        },
      },
      {
        id: 'aud-2',
        type: 'audit',
        occurred_at: '2026-11-05T10:00:00.000Z',
        title: 'UPDATE',
        ref_id: 'aud-2',
        ref_link: null,
        summary: { action: 'UPDATE', changed_fields: ['updatedAt', 'search_key'], diff: null },
      },
    ],
    meta: { nextCursor: null, hasNextPage: false, limit: 25 },
  });
  await mockJson(page, new RegExp(`/api/customers/${CUSTOMER_ID}/notes`), { data: [] });
  await mockJson(page, '/api/legacy-documents', { data: [], next_cursor: null });
}

for (const width of [375, 1280]) {
  test.describe(`Customer detail labels (AUT-2676) at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test('WHEN the detail opens with phone and address THEN every value has a label and the country is a name', async ({ page }, testInfo) => {
      await mockDetail(page);
      await page.goto(`/customers/${CUSTOMER_ID}`);

      const card = page.getByTestId('customer-contact-card');
      for (const label of [
        deCustomers.detail.fields.email,
        deCustomers.detail.fields.phone,
        deCustomers.detail.fields.street,
        deCustomers.detail.fields.zip,
        deCustomers.detail.fields.city,
        deCustomers.detail.fields.country,
      ]) {
        await expect(card.getByText(label, { exact: true })).toBeVisible();
      }
      await expect(card.getByRole('button', { name: 'Österreich' })).toBeVisible();
      await expect(card.getByText('AT', { exact: true })).toHaveCount(0);
      // The fixed bottom nav covers the lower card at 375px: hide it for the shot only.
      await page.addStyleTag({ content: 'nav[data-phone-nav] { visibility: hidden !important; }' });
      const country = card.getByRole('button', { name: 'Österreich' });
      await country.scrollIntoViewIfNeeded();
      await page.evaluate(() => window.scrollBy(0, 120));
      await testInfo.attach(`customer-detail-labels-country-name-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test('WHEN the history shows a change THEN the card names the changed fields, never old values, and empty cards are hidden', async ({ page }, testInfo) => {
      await mockDetail(page);
      await page.goto(`/customers/${CUSTOMER_ID}`);

      await expect(page.getByText('Telefon · Land', { exact: true })).toBeVisible();
      await expect(page.getByText(/Unbekannt/)).toHaveCount(0);
      await expect(page.getByText(OLD_VALUE)).toHaveCount(0);
      // The filter chip carries the same text; count only the cards in the list.
      await expect(page.getByRole('listitem').filter({ hasText: deCustomers.activity.types.audit })).toHaveCount(1);
      const card = page.getByRole('listitem').filter({ hasText: deCustomers.activity.types.audit });
      await card.scrollIntoViewIfNeeded();
      await testInfo.attach(`customer-history-changed-fields-de-${width}`, {
        body: await card.screenshot(),
        contentType: 'image/png',
      });
    });
  });
}
