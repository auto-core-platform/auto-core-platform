import { expect, test, type Page } from '@playwright/test';
import { mockSetupStatus, routeSetupStatus, SETUP_STEP_IDS } from './utils/tenant-setup-mock';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockListResponse } from './utils/mock-factories';
import { mockScopeContextHandshake } from './utils/scope-context-handshake';
import { trackErrors } from './utils/track-errors';
import { DE_COMMON } from './helpers/de-common';
import { expectNoCriticalA11yViolations } from './utils/a11y';

/**
 * AUT-486: static onboarding checklist for OWNER/ADMIN on the dashboard, and the Help / Docs
 * sidebar link. The E2E session is ADMIN unless `e2e-active-role` overrides it in localStorage.
 */

const CHECKLIST_HEADING = DE_COMMON.onboarding.title;

async function setE2eRole(page: Page, role: string) {
  await page.addInitScript((value) => {
    window.localStorage.setItem('e2e-active-role', value);
  }, role);
}

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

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
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/gewaehrleistung-due'), (route) => route.fulfill(json({ data: [], meta: { total: 0, page: 1, pageSize: 25, pageCount: 0 } })));
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), (route) => route.fulfill(json(createMockListResponse([]))));
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
    route.fulfill(json({ data: [], summary: { over_90_count: 0, over_90_cost_basis: '0.00' }, meta: { total: 0 } })),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpi-targets'), (route) => route.fulfill(json(null)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) => route.fulfill(json(null)));
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill(json({ mechanics: [], bays: [] })));
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices'), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0 } })),
  );
}

/** Opens the dashboard and resolves once the setup status has been answered. */
async function openDashboardAndSettle(page: Page) {
  const answered = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/tenant-setup/status');
  await page.goto('/dashboard');
  await answered;
}

test.describe('AUT-1259 / AUT-3229: shared setup checklist on the dashboard', () => {
  test('WHEN a new tenant has nothing set up THEN the card shows 0 of 7 with every step open', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await mockDashboardChrome(page);
    await routeSetupStatus(page, mockSetupStatus([], { unmappedTaxRates: ['13.00', '10.00'] }));
    await openDashboardAndSettle(page);

    await expect(page.getByRole('heading', { name: CHECKLIST_HEADING })).toBeVisible();
    await expect(page.getByTestId('onboarding-progress')).toHaveText('0 von 7 erledigt');
    await expect(page.getByRole('link', { name: DE_COMMON.onboarding.steps.company.action })).toBeVisible();
    await page.waitForLoadState('networkidle');
    await page.getByTestId('onboarding-progress').scrollIntoViewIfNeeded();
    await testInfo.attach('setup-checklist-open-de-375', { body: await page.screenshot(), contentType: 'image/png' });
    expect(errors).toEqual([]);
  });

  test('WHEN all seven steps are done THEN the card is gone', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockDashboardChrome(page);
    await routeSetupStatus(page, mockSetupStatus(SETUP_STEP_IDS));
    await openDashboardAndSettle(page);

    await expect(page.getByRole('heading', { level: 1, name: DE_COMMON.dashboard.title })).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('heading', { name: CHECKLIST_HEADING })).toHaveCount(0);
    await testInfo.attach('setup-checklist-all-done-hidden-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    expect(errors).toEqual([]);
  });
});

test.describe('AUT-486: onboarding checklist and Help / Docs', () => {
  test.beforeEach(async ({ page }) => {
    await routeSetupStatus(page, mockSetupStatus());
  });

  test('WHEN an open step is clicked THEN its page opens', async ({ page }, testInfo) => {
    await page.goto('/dashboard');

    await page.getByRole('link', { name: DE_COMMON.onboarding.steps.firstOrder.action }).click();

    await expect(page).toHaveURL(/\/workshop\/orders$/);
    await testInfo.attach('setup-step-opens-page-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('hides the checklist from non-admin roles', async ({ page }) => {
    await setE2eRole(page, 'SALES');

    await page.goto('/dashboard');

    await expect(page.getByRole('heading', { level: 1, name: DE_COMMON.dashboard.title })).toBeVisible();
    await expect(page.getByRole('heading', { name: CHECKLIST_HEADING })).toHaveCount(0);
  });

  test('dashboard with the checklist has no critical accessibility violations', async ({ page }) => {
    await page.goto('/dashboard');
    await expect(page.getByRole('heading', { name: CHECKLIST_HEADING })).toBeVisible();

    await expectNoCriticalA11yViolations(page);
  });
});
