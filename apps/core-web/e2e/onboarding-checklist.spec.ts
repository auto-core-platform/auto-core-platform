import { expect, test, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { e2eCursorPageBody } from './utils/cursor-list-mock';
import { createMockListResponse } from './utils/mock-factories';
import { mockScopeContextHandshake } from './utils/scope-context-handshake';
import { trackErrors } from './utils/track-errors';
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

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

/** Answers the four one-row step checks (`page=1&pageSize=1`): paths in `filled` have a row, `failing` answer 500, the rest are empty. */
async function mockStepLists(page: Page, filled: readonly string[] = [], failing: readonly string[] = []) {
  for (const path of STEP_PATHS) {
    await page.route(AutoCorePage.apiRouteMatcher(path), async (route) => {
      const params = new URL(route.request().url()).searchParams;
      // The role-default dashboard widgets also read the order list, bounded at pageSize=100.
      if (path === '/api/workshop/orders' && params.get('page') === '1' && params.get('pageSize') === '100') {
        await route.fulfill(json(e2eCursorPageBody([])));
        return;
      }
      // A list read without a one-row page would download the whole table; fail the flow loudly.
      if (params.get('page') !== '1' || params.get('pageSize') !== '1') {
        await route.fulfill(json({ message: `unbounded step check ${path}` }, 400));
        return;
      }
      if (failing.includes(path)) {
        await route.fulfill(json({}, 500));
        return;
      }
      await route.fulfill(json(e2eCursorPageBody(filled.includes(path) ? [{ id: 'row-1' }] : [])));
    });
  }
}

/** Answers the other dashboard calls so a flow can assert it has no unrelated network errors. */
async function mockDashboardChrome(page: Page) {
  await mockScopeContextHandshake(page);
  // Widgets live on the server (AUT-1256); these flows test the checklist, so the list stays empty
  // and the AUT-1260 role defaults count as already offered.
  await page.route(AutoCorePage.apiRouteMatcher('/api/dashboard-widgets'), (route) => route.fulfill(json({ data: [] })));
  await page.addInitScript(() => window.localStorage.setItem('acp:dashboard-widgets:e2e-test-user:defaults', '1'));
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])));
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), (route) => route.fulfill(json(createMockListResponse([]))));
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
    route.fulfill(json({ data: [], summary: { over_90_count: 0, over_90_cost_basis: '0.00' }, meta: { total: 0 } })),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) => route.fulfill(json(null)));
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill(json({ mechanics: [], bays: [] })));
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices'), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0 } })),
  );
}

/** Opens the dashboard and resolves once all four step checks have been answered. */
async function openDashboardAndSettle(page: Page) {
  const answered = STEP_PATHS.map((path) => page.waitForResponse((response) => new URL(response.url()).pathname === path));
  await page.goto('/dashboard');
  await Promise.all(answered);
}

test.describe('AUT-1259: onboarding checklist progress', () => {
  test('WHEN a new tenant has no data THEN the card shows 0 of 4 with every step open', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockDashboardChrome(page);
    await mockStepLists(page);
    await openDashboardAndSettle(page);

    await expect(page.getByRole('heading', { name: CHECKLIST_HEADING })).toBeVisible();
    await expect(page.getByTestId('onboarding-progress')).toHaveText('0 von 4 erledigt');
    await expect(page.getByRole('link', { name: DE_COMMON.onboarding.steps.customers.action })).toBeVisible();
    await page.waitForLoadState('networkidle');
    await testInfo.attach('onboarding-empty-tenant-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    expect(errors).toEqual([]);
  });

  test('WHEN some steps are done THEN they are checked off and the count updates', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await mockDashboardChrome(page);
    await mockStepLists(page, ['/api/customers', '/api/vehicles', '/api/inventory']);
    await openDashboardAndSettle(page);

    await expect(page.getByTestId('onboarding-progress')).toHaveText('3 von 4 erledigt');
    await expect(page.getByText(DE_COMMON.onboarding.done, { exact: true })).toHaveCount(3);
    await expect(page.getByRole('link', { name: DE_COMMON.onboarding.steps.customers.action })).toHaveCount(0);
    await expect(page.getByRole('link', { name: DE_COMMON.onboarding.steps['workshop-order'].action })).toBeVisible();
    await page.waitForLoadState('networkidle');
    await testInfo.attach('onboarding-partial-de-375', { body: await page.screenshot(), contentType: 'image/png' });
    expect(errors).toEqual([]);
  });

  test('WHEN all four steps are done THEN the card is gone', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockDashboardChrome(page);
    await mockStepLists(page, STEP_PATHS);
    await openDashboardAndSettle(page);

    await expect(page.getByRole('heading', { level: 1, name: DE_COMMON.dashboard.title })).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('heading', { name: CHECKLIST_HEADING })).toHaveCount(0);
    await expect(page.getByTestId('onboarding-progress')).toHaveCount(0);
    await testInfo.attach('onboarding-all-done-hidden-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    expect(errors).toEqual([]);
  });

  test('WHEN a step check fails THEN that step stays open and the card stays', async ({ page }, testInfo) => {
    await mockDashboardChrome(page);
    await mockStepLists(page, ['/api/vehicles', '/api/inventory', '/api/workshop/orders'], ['/api/customers']);
    await openDashboardAndSettle(page);

    await expect(page.getByTestId('onboarding-progress')).toHaveText('3 von 4 erledigt');
    await expect(page.getByRole('link', { name: DE_COMMON.onboarding.steps.customers.action })).toBeVisible();
    await page.waitForLoadState('networkidle');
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
