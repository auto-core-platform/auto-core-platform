import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockCustomerDetailResponse } from './utils/mock-factories';
import { DE_CUSTOMERS } from './helpers/de-customers';

/**
 * AUT-2228: clearing the last remaining name inline names the reason at the field.
 * API calls are mocked; the PATCH log proves that the refused edit is never sent.
 */

const CUSTOMER_ID = 'cust-name-inline-001';
const VIEWPORTS = [
  { name: '375', width: 375, height: 812 },
  { name: '1280', width: 1280, height: 800 },
] as const;

async function mockCustomer(page: Page) {
  let detail: Record<string, unknown> = {
    ...createMockCustomerDetailResponse({ id: CUSTOMER_ID, first_name: 'Klaus', last_name: 'Kombi' }),
    type: 'PRIVATE',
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
      detail = { ...detail, ...body };
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(detail) });
  });
  return patches;
}

for (const viewport of VIEWPORTS) {
  test.describe(`Customer name cleared inline at ${viewport.name}px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
    });

    test('clearing the first or the last name shows the reason at the field, without toast or reload offer', async ({ page }, testInfo) => {
      const patches = await mockCustomer(page);
      const consoleErrors: string[] = [];
      const pageErrors: string[] = [];
      page.on('console', (message) => {
        // The unmocked dev proxy (ECONNREFUSED) is not part of this flow; only app-side errors count.
        if (message.type() === 'error' && !message.text().includes('Failed to load resource')) consoleErrors.push(message.text());
      });
      page.on('pageerror', (error) => pageErrors.push(error.message));
      await page.goto(`/customers/${CUSTOMER_ID}`);

      await page.getByRole('button', { name: 'Klaus', exact: true }).click();
      const first = page.getByLabel(DE_CUSTOMERS.detail.aria.firstName);
      await first.fill('');
      await first.press('Enter');
      await expect(page.getByRole('alert').filter({ hasText: DE_CUSTOMERS.dialog.errors.firstNameRequired })).toBeVisible();
      await first.press('Escape');

      await page.getByRole('button', { name: 'Kombi', exact: true }).click();
      const last = page.getByLabel(DE_CUSTOMERS.detail.aria.lastName);
      await last.fill(' ');
      await last.press('Enter');

      const alert = page.getByRole('alert').filter({ hasText: DE_CUSTOMERS.dialog.errors.nameRequired });
      await expect(alert).toBeVisible();
      await expect(page.getByText(DE_CUSTOMERS.detail.updateFailed)).toHaveCount(0);
      await expect(page.getByRole('button', { name: /Erneut/ })).toHaveCount(0);
      expect(patches).toEqual([]);
      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
      await testInfo.attach(`customer-last-name-clear-refused-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });
}
