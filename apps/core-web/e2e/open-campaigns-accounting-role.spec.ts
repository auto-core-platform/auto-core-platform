import { test, expect } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { trackErrors } from './utils/track-errors';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';

async function openAs(page: import('@playwright/test').Page, role: 'ACCOUNTING' | 'SALES', requests: string[]) {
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
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
  }
  page.on('request', (request) => {
    if (request.url().includes('/api/vehicle-notices/open')) requests.push(request.url());
  });
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-notices/open'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [], total: 0 }) }),
  );
  await page.goto('/vehicles/open-campaigns');
  await page.waitForLoadState('networkidle');
}

test.describe('Open campaigns route access (AUT-2363)', () => {
  test('ACCOUNTING sees no access and sends no notice request', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const requests: string[] = [];
    await openAs(page, 'ACCOUNTING', requests);
    await expect(page.getByRole('status')).toBeVisible();
    expect(requests).toHaveLength(0);
    expect(errors).toEqual([]);
    await testInfo.attach('open-campaigns-accounting-no-access-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('SALES still loads the open campaigns page', async ({ page }, testInfo) => {
    const requests: string[] = [];
    await openAs(page, 'SALES', requests);
    await expect.poll(() => requests.length).toBeGreaterThan(0);
    await testInfo.attach('open-campaigns-sales-list-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});
