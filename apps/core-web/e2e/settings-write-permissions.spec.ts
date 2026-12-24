import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { trackErrors } from './utils/track-errors';
import { DE_COMMON } from './helpers/de-common';
import { DE_SETTINGS } from './helpers/de-settings';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';

type Role = 'ACCOUNTING' | 'ADMIN' | 'SALES';

const GATED_ROUTES = ['brands', 'employees', 'bays', 'hours', 'labor', 'locations'];
// Every API the six gated tabs read on open; a role without the read permission must never request them.
const GATED_API = /\/api\/(brands|employees|bays|labor|workshop\/(settings|holidays)|inventory\/locations)/;

const OPENING_HOURS = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  weekday,
  isClosed: weekday > 5,
  openTime: '08:00',
  closeTime: '17:00',
}));

// GET /api/voice-translation/settings mock: `status` 200 answers with a loaded record, anything else with that error.
async function mockVoiceSettings(page: Page, status: number) {
  const calls = { settings: 0 };
  await page.route(AutoCorePage.apiRouteMatcher('/api/voice-translation/settings'), (route) => {
    calls.settings += 1;
    if (status === 200) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ id: 's1', targetLanguageCode: 'de', googleProjectId: 'p1', googleLocation: 'global', hasGoogleCredential: true, updatedAt: '2026-01-01T00:00:00Z' }),
      });
    }
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ message: 'error', code: `HTTP_${status}` }) });
  });
  return calls;
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}

async function openAs(page: Page, role: Role, path: string, gatedRequests?: string[]) {
  await page.addInitScript((r) => window.localStorage.setItem('e2e-active-role', r), role);
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        userId: 'user-1',
        email: 'u@example.com',
        tenantId: 'tenant-1',
        activeRole: role,
        activeSiteId: 'site-1',
        defaultLocale: 'de',
        preferredLocale: null,
        customFieldsEnabled: false,
        memberships: [{ tenantId: 'tenant-1', tenantName: 'Test', role }],
      }),
    }),
  );
  await ensureDefaultScopeContextHandshake(page);
  for (const apiPath of ['/api/me/sites', '/api/saved-views', '/api/brands', '/api/workshop/holidays']) {
    await page.route(AutoCorePage.apiRouteMatcher(apiPath), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        timezone: 'Europe/Vienna',
        slotMinutes: 30,
        holidayCountryIso: 'AT',
        holidaySubdivisionCode: null,
        openingHours: OPENING_HOURS,
      }),
    }),
  );
  if (gatedRequests) {
    // Registered last, so it wins over the 200 mocks above: any gated request is recorded and answered 403.
    await page.route(GATED_API, (route) => {
      gatedRequests.push(new URL(route.request().url()).pathname);
      return route.fulfill({ status: 403, contentType: 'application/json', body: '{"message":"Forbidden"}' });
    });
  }
  await page.goto(path);
  await page.waitForLoadState('networkidle');
}


test.describe('Settings tabs follow read and write permissions (AUT-2142)', () => {
  test('ACCOUNTING sees none of the six tabs, requests none of their data and is sent back to the overview', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const gatedRequests: string[] = [];
    // The app prefetches the list pages when idle, and each `goto` below would cancel that. Data saver turns the prefetch off.
    await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: true } }));
    await openAs(page, 'ACCOUNTING', '/settings', gatedRequests);
    for (const route of GATED_ROUTES) {
      await expect(page.locator(`a[href="/settings/${route}"]`)).toHaveCount(0);
    }
    for (const route of GATED_ROUTES) {
      await page.goto(`/settings/${route}`);
      await expect(page).toHaveURL(/\/settings$/);
      // Let the page finish loading: the next `goto` cancels whatever is still on its way.
      await expect(page.getByText(DE_SETTINGS.page.sectionRestricted).first()).toBeVisible();
      await page.waitForLoadState('networkidle');
    }
    expect(gatedRequests).toEqual([]);
    expect(errors).toEqual([]);
    await testInfo.attach('settings-accounting-no-workshop-tabs-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  for (const [route, apiPath] of [
    ['brands', '/api/brands'],
    ['bays', '/api/bays'],
    ['labor', '/api/labor/categories'],
    ['locations', '/api/inventory/locations/tree'],
  ] as const) {
    test(`ADMIN with a 403 on the ${route} list sees no-access, not the empty list (AUT-2275)`, async ({ page }, testInfo) => {
      await openAs(page, 'ADMIN', '/settings');
      await page.route(AutoCorePage.apiRouteMatcher(apiPath), (r) =>
        r.fulfill({ status: 403, contentType: 'application/json', body: '{"message":"Forbidden"}' }),
      );
      await page.goto(`/settings/${route}`);
      await expect(page.getByText(DE_COMMON.access.none)).toBeVisible();
      await expect(page.getByText(DE_COMMON.dataTable.noResults)).toHaveCount(0);
      await attach(page, testInfo, `settings-${route}-list-403-no-access-de`);
    });
  }

  test('ACCOUNTING sees why finance fields are locked and gets a reason for legal entities (AUT-1661)', async ({ page }, testInfo) => {
    await openAs(page, 'ACCOUNTING', '/settings/finance');
    await expect(page.getByTestId('finance-admin-only-hint')).toHaveText(DE_SETTINGS.finance.fiscal.adminOnlyHint);
    await expect(page.getByLabel(DE_SETTINGS.finance.fiscal.lockDate).first()).toBeDisabled();
    await attach(page, testInfo, 'settings-accounting-finance-admin-only-hint-de-1280');
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(page.getByTestId('finance-admin-only-hint')).toBeVisible();
    await attach(page, testInfo, 'settings-accounting-finance-admin-only-hint-de-375');

    await page.goto('/settings/legal-entities');
    await expect(page).toHaveURL(/\/settings\/?$/);
    const toastEl = page.locator('[data-sonner-toast]').filter({ hasText: DE_SETTINGS.page.sectionRestrictedAdmin });
    await expect(toastEl).toBeVisible();
    await expect(toastEl).toHaveAttribute('data-mounted', 'true');
    await page.waitForTimeout(500);
    await attach(page, testInfo, 'settings-accounting-legal-entities-no-access-de-375');
  });

  test('SALES opens opening hours read-only with a hint', async ({ page }, testInfo) => {
    await openAs(page, 'SALES', '/settings/hours');
    await expect(page.getByTestId('settings-read-only-hint')).toHaveText('Nur lesend – Änderungen durch Admin');
    await testInfo.attach('settings-sales-hours-read-only-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('SALES keeps the brand create button', async ({ page }, testInfo) => {
    await openAs(page, 'SALES', '/settings/brands');
    await expect(page.getByRole('button', { name: 'Marke' })).toBeVisible();
    await expect(page.getByTestId('settings-read-only-hint')).toHaveCount(0);
    await testInfo.attach('settings-sales-brands-create-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  for (const role of ['SALES', 'ACCOUNTING'] as const) {
    test(`${role} direct link to voice translation shows the no-access hint, no tab and no API call (AUT-2189)`, async ({ page }, testInfo) => {
      const calls = await mockVoiceSettings(page, 403);
      await openAs(page, role, '/settings/voice-translation');
      await expect(page).toHaveURL(/\/settings\/?$/);
      await expect(page.getByText(DE_SETTINGS.page.sectionRestricted).first()).toBeVisible();
      await expect(page.getByRole('link', { name: DE_SETTINGS.tabs.voiceTranslation })).toHaveCount(0);
      expect(calls.settings).toBe(0);
      await attach(page, testInfo, `voice-translation-${role.toLowerCase()}-no-access-de-1280`);
      await page.setViewportSize({ width: 375, height: 812 });
      await expect(page.getByText(DE_SETTINGS.page.sectionRestricted).first()).toBeVisible();
      await attach(page, testInfo, `voice-translation-${role.toLowerCase()}-no-access-de-375`);
    });
  }

  test('ADMIN with a failing voice translation load sees the error with retry and no default form (AUT-2189)', async ({ page }, testInfo) => {
    await mockVoiceSettings(page, 500);
    await openAs(page, 'ADMIN', '/settings/voice-translation');
    await expect(page.getByText(DE_SETTINGS.voiceTranslation.loadFailed)).toBeVisible();
    await expect(page.getByRole('button', { name: DE_COMMON.actions.retry })).toBeVisible();
    await expect(page.getByRole('button', { name: DE_SETTINGS.voiceTranslation.save })).toHaveCount(0);
    await attach(page, testInfo, 'voice-translation-load-error-de-1280');
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(page.getByRole('button', { name: DE_COMMON.actions.retry })).toBeVisible();
    await attach(page, testInfo, 'voice-translation-load-error-de-375');
  });

  test('ADMIN sees the loaded voice translation form (AUT-2189)', async ({ page }, testInfo) => {
    await mockVoiceSettings(page, 200);
    await openAs(page, 'ADMIN', '/settings/voice-translation');
    await expect(page.getByRole('button', { name: DE_SETTINGS.voiceTranslation.save })).toBeVisible();
    await attach(page, testInfo, 'voice-translation-admin-form-de-1280');
  });
});
