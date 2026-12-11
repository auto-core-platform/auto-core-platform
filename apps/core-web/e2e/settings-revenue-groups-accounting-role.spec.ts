import { test, expect } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { trackErrors } from './utils/track-errors';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';

const ADD_BUTTON = /Gruppe/;
const GROUP = { id: 1, name: 'Werkstatt', tax_rate: 20, account_number: '4000', is_default: false, is_active: true, catalog_item_count: 0, margin_rule_count: 0 };

async function openRevenueGroups(page: import('@playwright/test').Page, role: 'ACCOUNTING' | 'ADMIN') {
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
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/revenue-groups'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([GROUP]) }),
  );
  await page.goto('/settings/revenue-groups');
  await page.waitForLoadState('networkidle');
}

test.describe('Settings revenue groups create button (AUT-2173)', () => {
  test('ACCOUNTING sees the groups but no add button', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await openRevenueGroups(page, 'ACCOUNTING');
    await expect(page.getByText('Werkstatt').first()).toBeVisible();
    await expect(page.getByRole('button', { name: ADD_BUTTON })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /bearbeiten/ })).toHaveCount(0);
    expect(errors).toEqual([]);
    await testInfo.attach('revenue-groups-accounting-no-add-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('ADMIN keeps the add button', async ({ page }, testInfo) => {
    await openRevenueGroups(page, 'ADMIN');
    await expect(page.getByRole('button', { name: ADD_BUTTON }).first()).toBeVisible();
    await testInfo.attach('revenue-groups-admin-add-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});
