import { test, expect, type Page } from './fixtures/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { mockDetailPageSections } from './utils/detail-page-defaults';
import { createMockCustomerDetailResponse } from './utils/mock-factories';
import { DE_CUSTOMERS } from './helpers/de-customers';
import { openContactMore } from './utils/open-contact-more';
import { mockScopeContextHandshake } from './utils/scope-context-handshake';

/**
 * AUT-2228/AUT-2372: clearing a name of a private customer inline names the reason at the field.
 * API calls are mocked; the PATCH log proves that the refused edit is never sent.
 */

const CUSTOMER_ID = 'cust-name-inline-001';
const VIEWPORTS = [
  { name: '375', width: 375, height: 812 },
  { name: '1280', width: 1280, height: 800 },
] as const;

type PatchReply = (attempt: number) => { status: number; body: unknown } | null;

async function mockCustomer(page: Page, reply: PatchReply = () => null) {
  let detail: Record<string, unknown> = {
    ...createMockCustomerDetailResponse({ id: CUSTOMER_ID, first_name: 'Klaus', last_name: 'Kombi' }),
    type: 'PRIVATE',
  };
  const patches: Record<string, unknown>[] = [];
  await mockScopeContextHandshake(page);
  // An unmocked side section fails and shows its own "Erneut versuchen".
  await mockDetailPageSections(page, `/customers/${CUSTOMER_ID}`);
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), async (route) => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      patches.push(body);
      const refused = reply(patches.length);
      if (refused) {
        await route.fulfill({ status: refused.status, contentType: 'application/json', body: JSON.stringify(refused.body) });
        return;
      }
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

    test('clearing the first name shows the reason at the field, without toast or reload offer', async ({ page }, testInfo) => {
      const patches = await mockCustomer(page);
      const consoleErrors: string[] = [];
      const pageErrors: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error') consoleErrors.push(message.text());
      });
      page.on('pageerror', (error) => pageErrors.push(error.message));
      await page.goto(`/customers/${CUSTOMER_ID}`);
      await openContactMore(page);

      await page.getByRole('button', { name: 'Klaus', exact: true }).click();
      const first = page.getByLabel(DE_CUSTOMERS.detail.aria.firstName);
      await expect(first).toBeFocused();
      await first.fill('');
      await first.press('Enter');

      const alert = page.getByRole('alert').filter({ hasText: DE_CUSTOMERS.dialog.errors.namesRequired });
      await expect(alert).toBeVisible();
      await expect(first).toBeFocused();
      await expect(page.getByText(DE_CUSTOMERS.detail.updateFailed)).toHaveCount(0);
      await expect(page.getByRole('button', { name: /Erneut/ })).toHaveCount(0);
      expect(patches).toEqual([]);
      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
      await testInfo.attach(`customer-first-name-clear-refused-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test('a 4xx for a name edit gives the reason at the field, no reload offer, focus stays in the field', async ({ page }, testInfo) => {
      const patches = await mockCustomer(page, () => ({
        status: 400,
        body: { statusCode: 400, code: 'CUSTOMER_NAME_REQUIRED', message: 'first_name and last_name are required', field: 'last_name' },
      }));
      await page.goto(`/customers/${CUSTOMER_ID}`);
      await openContactMore(page);

      await page.getByRole('button', { name: 'Kombi', exact: true }).click();
      const last = page.getByLabel(DE_CUSTOMERS.detail.aria.lastName);
      await last.fill('Neu');
      await last.press('Enter');

      await expect(page.getByRole('alert').filter({ hasText: DE_CUSTOMERS.dialog.errors.namesRequired })).toBeVisible();
      await expect(page.getByRole('button', { name: /Erneut/ })).toHaveCount(0);
      await expect(last).toBeFocused();
      expect(patches).toEqual([expect.objectContaining({ last_name: 'Neu' })]);
      await testInfo.attach(`customer-name-4xx-at-field-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test('a successful save closes the earlier failure toast', async ({ page }, testInfo) => {
      await mockCustomer(page, (attempt) => (attempt === 1 ? { status: 500, body: { statusCode: 500, message: 'boom' } } : null));
      await page.goto(`/customers/${CUSTOMER_ID}`);
      await openContactMore(page);

      await page.getByRole('button', { name: 'Kombi', exact: true }).click();
      const last = page.getByLabel(DE_CUSTOMERS.detail.aria.lastName);
      await last.fill('Eins');
      await last.press('Enter');
      await expect(page.getByText(DE_CUSTOMERS.detail.updateFailed)).toBeVisible();

      await last.fill('Zwei');
      await last.press('Enter');
      await expect(page.getByText(DE_CUSTOMERS.detail.updated)).toBeVisible();
      await expect(page.getByText(DE_CUSTOMERS.detail.updateFailed)).toHaveCount(0);
      await testInfo.attach(`customer-failure-toast-closed-after-save-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });
}
