import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockCustomer, createMockListResponse } from './utils/mock-factories';
import { DE_CUSTOMERS } from './helpers/de-customers';

/** AUT-2672: after a company is switched to private the list shows the person name only. */

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

for (const viewport of [
  { width: 375, height: 812 },
  { width: 1280, height: 900 },
]) {
  test.describe(`Customer list after type switch at ${viewport.width}px (AUT-2672)`, () => {
    test.use({ viewport });

    test('WHEN a company customer was switched to private THEN the list row shows the person name without company name', async ({ page }, testInfo) => {
      await mockJson(page, '/api/me/sites', []);
      await mockJson(page, '/api/saved-views', []);
      await mockJson(page, '/api/customers/capped-count', { count: 1, isCapped: false });
      await mockJson(
        page,
        '/api/customers',
        createMockListResponse([
          createMockCustomer({ id: 'cust-pilot', type: 'PRIVATE', first_name: 'Max', last_name: 'Muster', company_name: null, vat_id: null } as never),
        ]),
      );
      const corePage = new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer);
      await corePage.navigate('/customers');

      await expect(page.getByText('Max Muster').first()).toBeVisible();
      await expect(page.getByText('Pilot GmbH')).toHaveCount(0);
      await testInfo.attach(`customer-list-after-type-switch-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });
}
