import { test, expect, type Page } from './fixtures/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockListResponse } from './utils/mock-factories';
import { DE_CUSTOMERS } from './helpers/de-customers';
import { expectNoPageScroll } from './utils/phone-layout';

/**
 * AUT-2477: the API answers a refused DTO with `VALIDATION_FAILED` and `field_issues`; the create dialog marks the
 * named field (e-mail) with its German text, keeps all entries and shows no raw validator text.
 */

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

for (const viewport of [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
]) {
  test.describe(`Customer VALIDATION_FAILED at ${viewport.width}px (AUT-2477)`, () => {
    test.use({ viewport });

    test('WHEN the API refuses the e-mail with field_issues THEN the e-mail field shows the German text and the entries stay', async ({ page }, testInfo) => {
      await mockJson(page, '/api/me/sites', []);
      await mockJson(page, '/api/saved-views', []);
      await mockJson(page, '/api/labor/price-groups', { data: [] });
      await mockJson(page, '/api/parts-price-groups', []);
      await mockJson(page, '/api/customers/capped-count', { count: 0, isCapped: false });
      let posts = 0;
      await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), async (route) => {
        if (route.request().method() === 'POST') {
          posts += 1;
          await route.fulfill({
            status: 400,
            contentType: 'application/json',
            body: JSON.stringify({
              statusCode: 400,
              code: 'VALIDATION_FAILED',
              message: 'Validation failed',
              field_issues: [{ field: 'email', code: 'invalid_email' }],
            }),
          });
          return;
        }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) });
      });

      const corePage = new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer);
      await corePage.navigate('/customers');
      await corePage.createButton.first().click();
      await page.getByLabel(DE_CUSTOMERS.dialog.firstName).fill('Petra');
      await page.getByLabel(DE_CUSTOMERS.dialog.lastName).fill('Pendler');
      await page.getByLabel(DE_CUSTOMERS.dialog.street, { exact: true }).fill('Hauptstraße 1');
      await page.getByLabel(DE_CUSTOMERS.dialog.zip, { exact: true }).fill('1010');
      await page.getByLabel(DE_CUSTOMERS.dialog.city, { exact: true }).fill('Wien');
      await page.getByRole('textbox', { name: DE_CUSTOMERS.dialog.email, exact: true }).fill('petra@example.at');
      await page.getByRole('button', { name: DE_CUSTOMERS.dialog.createCustomer }).click();

      await expect(page.getByText(DE_CUSTOMERS.dialog.errors.email)).toBeVisible();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expect(page.getByLabel(DE_CUSTOMERS.dialog.lastName)).toHaveValue('Pendler');
      await expect(page.getByText(/must be an email|Validation failed/)).toHaveCount(0);
      expect(posts).toBe(1);
      await expectNoPageScroll(page);
      await testInfo.attach(`customer-validation-failed-email-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });
}
