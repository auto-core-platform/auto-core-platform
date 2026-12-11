import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { trackErrors } from './utils/track-errors';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';

type Role = 'ACCOUNTING' | 'SALES';

const OPENING_HOURS = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  weekday,
  isClosed: weekday > 5,
  openTime: '08:00',
  closeTime: '17:00',
}));

async function openAs(page: Page, role: Role, path: string) {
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
  await page.goto(path);
  await page.waitForLoadState('networkidle');
}

const GATED_ROUTES = ['brands', 'bays', 'hours', 'labor', 'locations'];

test.describe('Settings tabs follow read and write permissions (AUT-2142)', () => {
  test('ACCOUNTING sees none of the five tabs and is sent back to the overview', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await openAs(page, 'ACCOUNTING', '/settings');
    for (const route of GATED_ROUTES) {
      await expect(page.locator(`a[href="/settings/${route}"]`)).toHaveCount(0);
    }
    await page.goto('/settings/brands');
    await expect(page).toHaveURL(/\/settings$/);
    expect(errors).toEqual([]);
    await testInfo.attach('settings-accounting-no-workshop-tabs-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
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
});
