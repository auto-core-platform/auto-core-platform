import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockCustomer, createMockListResponse } from './utils/mock-factories';
import { DE_CUSTOMERS } from './helpers/de-customers';
import navDe from '../../../locales/de/nav.json' with { type: 'json' };

/**
 * AUT-3221: the tenant was switched in another tab and this tab's live connection is down. The API refuses the next
 * request of this tab, which then loads the new tenant instead of staying on "Laden…" or showing its data under the
 * old name.
 */

const OTHER_TENANT_ID = 'e2e-tenant-two-id';

type Code = 'TENANT_CONTEXT_MISMATCH' | 'CONTEXT_MISMATCH';

/** Console and page errors; the refused reads (412) of the stale tab are the point of the flow. */
function watchErrors(page: Page) {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('status of 412')) problems.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  page.on('response', (response) => {
    if (response.status() >= 400 && response.status() !== 412) problems.push(`${response.status()}: ${response.url()}`);
  });
  return problems;
}

async function openCustomers(page: Page) {
  const server = { switched: false, code: 'TENANT_CONTEXT_MISMATCH' as Code };
  await page.addInitScript(() => window.localStorage.setItem('e2e-two-tenants', 'true'));
  /** Like the API: once the user works elsewhere, every read that names the old tenant is refused. */
  const mockRead = (path: string, body: () => unknown) =>
    page.route(AutoCorePage.apiRouteMatcher(path), async (route) => {
      const shown = route.request().headers()['x-acp-tenant-id'];
      if (server.switched && shown && shown !== OTHER_TENANT_ID) {
        await route.fulfill({
          status: 412,
          contentType: 'application/json',
          body: JSON.stringify({ statusCode: 412, code: server.code, message: 'x', params: { activeTenantId: OTHER_TENANT_ID } }),
        });
        return;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body()) });
    });
  await mockRead('/api/me/sites', () => []);
  await mockRead('/api/saved-views', () => []);
  await mockRead('/api/labor/price-groups', () => ({ data: [] }));
  await mockRead('/api/parts-price-groups', () => ([]));
  await mockRead('/api/customers/capped-count', () => ({ count: 1, isCapped: false }));
  await mockRead('/api/customers', () => {
    const name = server.switched ? 'Zweitkunde' : 'Erstkunde';
    return createMockListResponse([createMockCustomer({ id: `cust-${name}`, first_name: 'Petra', last_name: name })]);
  });
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/me'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ activeTenant: { id: OTHER_TENANT_ID, name: 'Autohaus Zwei' }, activeSiteId: 'e2e-site-id' }),
    }),
  );
  const corePage = new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer);
  await corePage.navigate('/customers');
  await expect(page.getByText('Erstkunde').first()).toBeVisible();

  const switchElsewhere = async (code: Code = 'TENANT_CONTEXT_MISMATCH') => {
    server.switched = true;
    server.code = code;
    await page.evaluate((id) => window.localStorage.setItem('e2e-active-tenant', id), OTHER_TENANT_ID);
  };
  return { corePage, switchElsewhere };
}

async function attach(page: Page, testInfo: import('@playwright/test').TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}

async function expectOtherTenantLoaded(page: Page) {
  await expect(page.getByText('Zweitkunde').first()).toBeVisible();
  await expect(page.getByText('Erstkunde')).toHaveCount(0);
  await expect(page.getByText('Laden…')).toHaveCount(0);
}

for (const viewport of [
  { width: 375, height: 800 },
  { width: 1280, height: 800 },
]) {
  test.describe(`Tenant switched in another tab at ${viewport.width}px (AUT-3221)`, () => {
    test.use({ viewport });

    for (const code of ['TENANT_CONTEXT_MISMATCH', 'CONTEXT_MISMATCH'] as const) {
      test(`WHEN the next request answers ${code} THEN the tab loads the new tenant`, async ({ page }, testInfo) => {
        const problems = watchErrors(page);
        const { switchElsewhere } = await openCustomers(page);
        await switchElsewhere(code);

        await page.getByPlaceholder(/Name, Telefon/).fill('Petra');

        await expectOtherTenantLoaded(page);
        if (viewport.width >= 768) await expect(page.getByText('Autohaus Zwei').first()).toBeVisible();
        await expect(page.getByRole('alertdialog')).toHaveCount(0);
        await attach(page, testInfo, `tenant-switch-reloaded-${code.toLowerCase().replaceAll('_', '-')}-de-${viewport.width}`);
        expect(problems).toEqual([]);
      });
    }

    test('WHEN a form holds input THEN a notice comes first and loading happens on request', async ({ page }, testInfo) => {
      const problems = watchErrors(page);
      await page.clock.install();
      const { corePage, switchElsewhere } = await openCustomers(page);
      await corePage.createButton.first().click();
      const firstName = page.getByLabel(DE_CUSTOMERS.dialog.firstName);
      await firstName.fill('Petra');
      await switchElsewhere();

      // Coming back to the tab later refetches what is stale behind the open form.
      await page.clock.fastForward('10:00');
      await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));

      const notice = page.getByRole('alertdialog', { name: navDe.tenantContextMismatch.movedTitle });
      await expect(notice).toContainText('Sie arbeiten jetzt in Autohaus Zwei.');
      // Until the form dialog knows of the notice above it, Escape still goes to the form.
      await expect(page.getByRole('dialog', { includeHidden: true })).toHaveCSS('pointer-events', 'none');
      await page.keyboard.press('Escape');
      await expect(notice).toBeVisible();
      await expect(page.locator('input[value="Petra"]')).toHaveCount(1);
      await attach(page, testInfo, `tenant-switch-unsaved-notice-de-${viewport.width}`);

      await notice.getByRole('button', { name: 'Autohaus Zwei laden' }).click();
      await expectOtherTenantLoaded(page);
      // The create action is in the URL, so the dialog opens again for the new tenant, empty.
      await expect(firstName).toHaveValue('');
      await attach(page, testInfo, `tenant-switch-loaded-after-notice-de-${viewport.width}`);
      expect(problems).toEqual([]);
    });
  });
}
