import { test, expect } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { trackErrors } from './utils/track-errors';
import { mockRevenueGroupTaxRates } from './utils/settings-api-mocks';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';

const ADD_BUTTON = /Gruppe/;
const GROUP = { id: 1, name: 'Werkstatt', tax_rate: 20, account_number: '4000', is_default: false, is_active: true, catalog_item_count: 0, margin_rule_count: 0 };

async function openRevenueGroups(page: import('@playwright/test').Page, role: 'ACCOUNTING' | 'ADMIN' | 'SALES') {
  const groups: Array<Record<string, unknown>> = [GROUP]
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
  await mockRevenueGroupTaxRates(page);
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/revenue-groups'), (route) => {
    if (route.request().method() === 'POST') {
      const created = { id: 'rg-2', ...route.request().postDataJSON() };
      groups.push(created);
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(created) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(groups) });
  });
  await page.goto('/settings/revenue-groups');
  await page.waitForLoadState('networkidle');
}

async function createGroupAndAttach(page: import('@playwright/test').Page, testInfo: import('@playwright/test').TestInfo, name: string) {
  await page.getByRole('button', { name: ADD_BUTTON }).first().click();
  await page.locator('#name').fill('Zubehör');
  await page.locator('#account_number').fill('4100');
  await page.getByRole('dialog').locator('button[type="submit"]').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('Zubehör').first()).toBeVisible();
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}

test.describe('Settings revenue groups create button (AUT-2173, AUT-2174)', () => {
  test('ACCOUNTING sees the groups and the add button', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await openRevenueGroups(page, 'ACCOUNTING');
    await expect(page.getByText('Werkstatt').first()).toBeVisible();
    await expect(page.getByRole('button', { name: ADD_BUTTON }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /bearbeiten/ }).first()).toBeVisible();
    await testInfo.attach('revenue-groups-accounting-add-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await createGroupAndAttach(page, testInfo, 'revenue-groups-accounting-saved-de');
    expect(errors).toEqual([]);
  });

  test('SALES keeps the add button and can save', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await openRevenueGroups(page, 'SALES');
    await expect(page.getByRole('button', { name: ADD_BUTTON }).first()).toBeVisible();
    await testInfo.attach('revenue-groups-sales-add-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await createGroupAndAttach(page, testInfo, 'revenue-groups-sales-saved-de');
    expect(errors).toEqual([]);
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
