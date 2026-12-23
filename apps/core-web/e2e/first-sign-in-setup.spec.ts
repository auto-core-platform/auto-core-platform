import { expect, test, type Page, type TestInfo } from '@playwright/test';
import deNav from '../../../locales/de/nav.json' with { type: 'json' };
import enNav from '../../../locales/en/nav.json' with { type: 'json' };
import { AutoCorePage } from './pom/AutoCorePage';
import { mockScopeContextHandshake } from './utils/scope-context-handshake';
import { trackErrors } from './utils/track-errors';

/**
 * AUT-3224: a member without any site gets one entry instead of the page. Every API call that is not named
 * here answers like the server does for a session without a site (422), so it fails the flow. The ADR-0038
 * scope handshake is session bootstrap, not a page request, and is answered by its default mock.
 */

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

type Setup = { hasSite: boolean; hasLegalEntity: boolean; contacts: string[] };

const EMPTY_TENANT: Setup = { hasSite: false, hasLegalEntity: false, contacts: ['Olga Owner'] };

const SITE_PAGES = ['/dashboard', '/workshop/orders', '/inventory', '/workshop/planner', '/sales/invoices', '/settings/bays'];

async function openWithoutSite(page: Page, options: { setup?: Setup; role?: string; setupFails?: boolean } = {}) {
  const { setup = EMPTY_TENANT, role = 'OWNER', setupFails = false } = options;
  await page.addInitScript((value) => {
    window.localStorage.setItem('e2e-active-role', value);
    window.localStorage.setItem('e2e-active-site-id', 'none');
    // Puts the booking-request entry, whose badge counts per site, into the menu.
    window.localStorage.setItem('e2e-online-booking-enabled', 'true');
  }, role);
  await page.route('**/api/**', (route) =>
    route.fulfill(json({ statusCode: 422, code: 'ACTIVE_SITE_REQUIRED', message: 'An active site is required.' }, 422)),
  );
  await mockScopeContextHandshake(page);
  // Tenant-wide reads answer without a site; the leave menu badge asks for the pending requests.
  for (const path of ['/api/me/sites', '/api/saved-views', '/api/hr/leave/pending']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])));
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/dashboard-widgets'), (route) => route.fulfill(json({ data: [] })));
  let failing = setupFails;
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/site-setup'), (route) =>
    route.fulfill(failing ? json({}, 500) : json(setup)),
  );
  return {
    recover: () => {
      failing = false;
    },
  };
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await page.waitForLoadState('networkidle');
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}

test.describe('AUT-3224: first sign-in without a site', () => {
  test('WHEN the owner of a new tenant opens any site page THEN the same welcome leads to setup in one click', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await openWithoutSite(page);

    for (const path of SITE_PAGES) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1, name: deNav.siteSetup.title })).toBeVisible();
      await expect(page.getByRole('link', { name: deNav.siteSetup.createCompany })).toBeVisible();
      await shot(page, testInfo, `first-sign-in-welcome${path.replaceAll('/', '-')}-de-1280`);
    }
    expect(errors).toEqual([]);

    await page.getByRole('link', { name: deNav.siteSetup.createCompany }).click();
    await expect(page).toHaveURL(/\/settings\/legal-entities/);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: deNav.siteSetup.title })).toHaveCount(0);
  });

  test('WHEN the company exists THEN the next step is the site, on a phone too', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await openWithoutSite(page, { setup: { ...EMPTY_TENANT, hasLegalEntity: true }, role: 'ADMIN' });
    await page.goto('/dashboard');

    const action = page.getByRole('link', { name: deNav.siteSetup.createSite });
    await expect(action).toBeVisible();
    expect((await action.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await expect(page.getByText(deNav.siteSetup.done)).toHaveCount(1);
    await shot(page, testInfo, 'first-sign-in-site-step-de-375');
    expect(errors).toEqual([]);
    await expect(action).toHaveAttribute('href', '/settings/sites');
  });

  test('WHEN sites exist but none is assigned THEN the owner gets the assign button, not the welcome', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await openWithoutSite(page, { setup: { hasSite: true, hasLegalEntity: true, contacts: ['Olga Owner'] } });
    await page.goto('/workshop/orders');

    await expect(page.getByRole('heading', { name: deNav.siteSwitcher.noSiteAvailable })).toBeVisible();
    await expect(page.getByRole('link', { name: deNav.siteSetup.assignTeam })).toHaveAttribute('href', '/settings/sites');
    await expect(page.getByRole('heading', { name: deNav.siteSetup.title })).toHaveCount(0);
    await shot(page, testInfo, 'first-sign-in-unassigned-owner-de-1280');
    expect(errors).toEqual([]);
  });

  test('WHEN a member without setup rights signs in to a new tenant THEN the text names the contact', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await openWithoutSite(page, { role: 'SALES' });
    await page.goto('/dashboard');

    await expect(page.getByRole('heading', { name: deNav.siteSetup.pending })).toBeVisible();
    await expect(page.getByText(deNav.siteSetup.contact.replace('{{names}}', 'Olga Owner'))).toBeVisible();
    await expect(page.getByRole('main').getByRole('link')).toHaveCount(0);
    await shot(page, testInfo, 'first-sign-in-pending-member-de-375');
    expect(errors).toEqual([]);
  });

  test('WHEN a member without rights has no assigned site THEN they are told whom to ask', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await openWithoutSite(page, { role: 'SALES', setup: { hasSite: true, hasLegalEntity: true, contacts: [] } });
    await page.goto('/inventory');

    await expect(page.getByRole('heading', { name: deNav.siteSwitcher.noSiteAvailable })).toBeVisible();
    await expect(
      page.getByText(deNav.siteSetup.contact.replace('{{names}}', deNav.siteSetup.contactFallback)),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: deNav.siteSetup.assignTeam })).toHaveCount(0);
    await shot(page, testInfo, 'first-sign-in-unassigned-member-de-1280');
    expect(errors).toEqual([]);
  });

  test('WHEN a mechanic signs in to a new tenant THEN the mechanic view shows the same text', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await openWithoutSite(page, { role: 'TECH' });
    await page.goto('/mechanic/queue');

    await expect(page.getByRole('heading', { name: deNav.siteSetup.pending })).toBeVisible();
    await expect(page.getByText(deNav.siteSetup.contact.replace('{{names}}', 'Olga Owner'))).toBeVisible();
    await shot(page, testInfo, 'first-sign-in-pending-mechanic-de-375');
    expect(errors).toEqual([]);
  });

  test('WHEN the setup state cannot load THEN an error offers a retry', async ({ page }, testInfo) => {
    const mock = await openWithoutSite(page, { setupFails: true });
    await page.goto('/dashboard');

    await expect(page.getByRole('alert')).toContainText(deNav.siteSwitcher.sitesLoadFailed);
    await shot(page, testInfo, 'first-sign-in-load-failed-de-1280');
    mock.recover();
    await page.getByRole('alert').getByRole('button').click();
    await expect(page.getByRole('heading', { name: deNav.siteSetup.title })).toBeVisible();
  });

  test('WHEN the language is English THEN the welcome is English', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'));
    await openWithoutSite(page);
    await page.goto('/dashboard');

    await expect(page.getByRole('heading', { name: enNav.siteSetup.title })).toBeVisible();
    await expect(page.getByRole('link', { name: enNav.siteSetup.createCompany })).toBeVisible();
    await shot(page, testInfo, 'first-sign-in-welcome-en-1280');
    expect(errors).toEqual([]);
  });
});
