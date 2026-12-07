import { expect, test, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { e2eCursorPageBody } from './utils/cursor-list-mock';
import { DE_COMMON } from './helpers/de-common';
import { DE_SHELL } from './helpers/de-shell';
import { expectNoCriticalA11yViolations } from './utils/a11y';

/**
 * AUT-486: static onboarding checklist for OWNER/ADMIN on the dashboard, and the Help / Docs
 * sidebar link. The E2E session is ADMIN unless `e2e-active-role` overrides it in localStorage.
 */

const CHECKLIST_HEADING = DE_COMMON.onboarding.title;
const DISMISS_BUTTON = DE_COMMON.onboarding.dismissAria;
const DOCUMENTATION_URL = 'https://autocore-platform.mintlify.site/';

async function setE2eRole(page: Page, role: string) {
  await page.addInitScript((value) => {
    window.localStorage.setItem('e2e-active-role', value);
  }, role);
}

const STEP_PATHS = ['/api/customers', '/api/vehicles', '/api/inventory', '/api/workshop/orders'] as const;

/** Answers the four `?limit=1` step checks: paths in `filled` have one row, the others are empty. */
async function mockStepLists(page: Page, filled: readonly string[] = []) {
  for (const path of STEP_PATHS) {
    await page.route(AutoCorePage.apiRouteMatcher(path), async (route) => {
      const rows = filled.includes(path) ? [{ id: 'row-1' }] : [];
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(e2eCursorPageBody(rows)) });
    });
  }
}

test.describe('AUT-1259: onboarding checklist progress', () => {
  test('WHEN a new tenant has no data THEN the card shows 0 of 4 with every step open', async ({ page }, testInfo) => {
    await mockStepLists(page);
    await page.goto('/dashboard');

    await expect(page.getByRole('heading', { name: CHECKLIST_HEADING })).toBeVisible();
    await expect(page.getByTestId('onboarding-progress')).toHaveText('0 von 4 erledigt');
    await expect(page.getByRole('link', { name: DE_COMMON.onboarding.steps.customers.action })).toBeVisible();
    await testInfo.attach('onboarding-empty-tenant-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN some steps are done THEN they are checked off and the count updates', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await mockStepLists(page, ['/api/customers', '/api/vehicles', '/api/inventory']);
    await page.goto('/dashboard');

    await expect(page.getByTestId('onboarding-progress')).toHaveText('3 von 4 erledigt');
    await expect(page.getByText(DE_COMMON.onboarding.done, { exact: true })).toHaveCount(3);
    await expect(page.getByRole('link', { name: DE_COMMON.onboarding.steps.customers.action })).toHaveCount(0);
    await expect(page.getByRole('link', { name: DE_COMMON.onboarding.steps['workshop-order'].action })).toBeVisible();
    await testInfo.attach('onboarding-partial-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN all four steps are done THEN the card is gone', async ({ page }, testInfo) => {
    await mockStepLists(page, STEP_PATHS);
    await page.goto('/dashboard');

    await expect(page.getByRole('heading', { level: 1, name: DE_COMMON.dashboard.title })).toBeVisible();
    await expect(page.getByRole('heading', { name: CHECKLIST_HEADING })).toHaveCount(0);
    await testInfo.attach('onboarding-all-done-hidden-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN a step check fails THEN the card stays visible', async ({ page }, testInfo) => {
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }),
    );
    await page.goto('/dashboard');

    await expect(page.getByRole('heading', { name: CHECKLIST_HEADING })).toBeVisible();
    await testInfo.attach('onboarding-check-failed-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });
});

test.describe('AUT-486: onboarding checklist and Help / Docs', () => {
  test.beforeEach(async ({ page }) => {
    await mockStepLists(page);
  });

  test('admins see a checklist that links to each setup page', async ({ page }) => {
    await page.goto('/dashboard');

    await expect(page.getByRole('heading', { name: CHECKLIST_HEADING })).toBeVisible();
    await expect(page.getByRole('link', { name: DE_COMMON.onboarding.steps.customers.action })).toHaveAttribute(
      'href',
      '/customers',
    );
    await expect(page.getByRole('link', { name: DE_COMMON.onboarding.steps.vehicles.action })).toHaveAttribute(
      'href',
      '/vehicles',
    );
    await expect(page.getByRole('link', { name: DE_COMMON.onboarding.steps.inventory.action })).toHaveAttribute(
      'href',
      '/inventory',
    );
    await expect(
      page.getByRole('link', { name: DE_COMMON.onboarding.steps['workshop-order'].action }),
    ).toHaveAttribute('href', '/workshop/orders');
  });

  test('a checklist step opens its page', async ({ page }) => {
    await page.goto('/dashboard');

    await page.getByRole('link', { name: DE_COMMON.onboarding.steps.vehicles.action }).click();

    await expect(page).toHaveURL(/\/vehicles$/);
  });

  test('stays dismissed after reload', async ({ page }) => {
    await page.goto('/dashboard');
    await page.getByRole('button', { name: DISMISS_BUTTON }).click();
    await expect(page.getByRole('heading', { name: CHECKLIST_HEADING })).toHaveCount(0);

    await page.reload();

    await expect(page.getByRole('heading', { level: 1, name: DE_COMMON.dashboard.title })).toBeVisible();
    await expect(page.getByRole('heading', { name: CHECKLIST_HEADING })).toHaveCount(0);
  });

  test('hides the checklist from non-admin roles', async ({ page }) => {
    await setE2eRole(page, 'SALES');

    await page.goto('/dashboard');

    await expect(page.getByRole('heading', { level: 1, name: DE_COMMON.dashboard.title })).toBeVisible();
    await expect(page.getByRole('heading', { name: CHECKLIST_HEADING })).toHaveCount(0);
  });

  test('sidebar Help / Docs opens the documentation in a new tab', async ({ page }) => {
    await page.goto('/dashboard');

    await page.getByRole('button', { name: DE_SHELL.user.accountEmail }).click();
    const helpLink = page.getByRole('menuitem', { name: DE_SHELL.user.helpDocs });
    await expect(helpLink).toHaveAttribute('href', DOCUMENTATION_URL);
    await expect(helpLink).toHaveAttribute('target', '_blank');
    await expect(helpLink).toHaveAttribute('rel', /noopener/);
    await expect(helpLink).toHaveAttribute('rel', /noreferrer/);
  });

  test('dashboard with the checklist has no critical accessibility violations', async ({ page }) => {
    await page.goto('/dashboard');
    await expect(page.getByRole('heading', { name: CHECKLIST_HEADING })).toBeVisible();

    await expectNoCriticalA11yViolations(page);
  });
});
