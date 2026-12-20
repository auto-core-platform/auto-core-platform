import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockCustomer, createMockListResponse } from './utils/mock-factories';
import { DE_CUSTOMERS } from './helpers/de-customers';
import navDe from '../../../locales/de/nav.json' with { type: 'json' };

/** AUT-3220: a save from a page that shows another tenant than the active one is refused and keeps the inputs. */

const SHOWN_TENANT_ID = 'e2e-tenant-id';

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

async function mockCustomers(page: Page, state: { tenantHeaders: Array<string | undefined>; switched: boolean; staleActive: boolean }) {
  await mockJson(page, '/api/me/sites', []);
  await mockJson(page, '/api/saved-views', []);
  await mockJson(page, '/api/labor/price-groups', { data: [] });
  await mockJson(page, '/api/customers/capped-count', { count: 0, isCapped: false });
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/switch-tenant'), (route) => {
    state.switched = true;
    state.staleActive = false;
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), async (route) => {
    const request = route.request();
    if (request.method() !== 'POST') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) });
      return;
    }
    state.tenantHeaders.push(request.headers()['x-acp-tenant-id']);
    if (state.staleActive) {
      await route.fulfill({
        status: 412,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: 412, code: 'TENANT_CONTEXT_MISMATCH', message: 'x', activeTenantId: 'other-tenant-id' }),
      });
      return;
    }
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify(createMockCustomer({ id: 'cust-new', first_name: 'Petra', last_name: 'Pendler' })),
    });
  });
}

async function openFilledDialog(page: Page) {
  const corePage = new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer);
  await corePage.navigate('/customers');
  await corePage.createButton.first().click();
  await page.getByLabel(DE_CUSTOMERS.dialog.firstName).fill('Petra');
  await page.getByLabel(DE_CUSTOMERS.dialog.lastName).fill('Pendler');
  await page.getByLabel(DE_CUSTOMERS.dialog.street, { exact: true }).fill('Hauptstraße 1');
  await page.getByLabel(DE_CUSTOMERS.dialog.zip, { exact: true }).fill('1010');
  await page.getByLabel(DE_CUSTOMERS.dialog.city, { exact: true }).fill('Wien');
}

for (const viewport of [
  { width: 375, height: 800 },
  { width: 1280, height: 800 },
]) {
  test.describe(`Stale tenant write at ${viewport.width}px (AUT-3220)`, () => {
    test.use({ viewport });

    test('WHEN the active tenant changed in another tab THEN the save is refused with a notice and the inputs stay', async ({ page }, testInfo) => {
      const state = { tenantHeaders: [] as Array<string | undefined>, switched: false, staleActive: true };
      await mockCustomers(page, state);
      await openFilledDialog(page);
      await page.getByRole('button', { name: DE_CUSTOMERS.dialog.createCustomer, exact: true }).click();

      const notice = page.getByRole('alertdialog', { name: navDe.tenantContextMismatch.title });
      await expect(notice).toBeVisible();
      await expect(notice).toContainText('Nichts wurde gespeichert');
      expect(state.tenantHeaders).toEqual([SHOWN_TENANT_ID]);
      await testInfo.attach(`tenant-context-mismatch-notice-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await notice.getByRole('button', { name: navDe.tenantContextMismatch.close }).click();
      await expect(page.getByLabel(DE_CUSTOMERS.dialog.firstName)).toHaveValue('Petra');
      await expect(page.getByLabel(DE_CUSTOMERS.dialog.city, { exact: true })).toHaveValue('Wien');
      await testInfo.attach(`tenant-context-mismatch-inputs-kept-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test('WHEN the user goes back to the shown tenant THEN the same form saves', async ({ page }, testInfo) => {
      const state = { tenantHeaders: [] as Array<string | undefined>, switched: false, staleActive: true };
      await mockCustomers(page, state);
      await openFilledDialog(page);
      const save = page.getByRole('button', { name: DE_CUSTOMERS.dialog.createCustomer, exact: true });
      await save.click();

      const notice = page.getByRole('alertdialog', { name: navDe.tenantContextMismatch.title });
      await notice.getByRole('button', { name: /^Zurück zu / }).click();
      await expect(notice).toBeHidden();
      expect(state.switched).toBe(true);
      await expect(page.getByLabel(DE_CUSTOMERS.dialog.firstName)).toHaveValue('Petra');

      await save.click();
      await expect(page.getByLabel(DE_CUSTOMERS.dialog.firstName)).toBeHidden();
      expect(state.tenantHeaders).toEqual([SHOWN_TENANT_ID, SHOWN_TENANT_ID]);
      await testInfo.attach(`tenant-context-back-saved-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });
}
