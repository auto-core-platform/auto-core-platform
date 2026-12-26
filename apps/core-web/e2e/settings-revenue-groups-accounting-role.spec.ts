import { test, expect } from './fixtures/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { trackErrors } from './utils/track-errors';
import { mockRevenueGroupTaxRates } from './utils/settings-api-mocks';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';
import { createMockAccountingProfile, createMockLegalEntity } from './utils/mock-factories';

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
      const created = { id: 'rg-2', is_active: true, ...route.request().postDataJSON() };
      groups.push(created);
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(created) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(groups) });
  });
  await page.goto('/settings/revenue-groups');
  await page.waitForLoadState('networkidle');
}

async function mockUnmappedEntity(page: import('@playwright/test').Page) {
  const entity = createMockLegalEntity({ id: 'le-1', name: 'Werkstatt Nord', country_iso: 'AT' });
  const profile = createMockAccountingProfile({
    legal_entity_id: entity.id,
    mapping_readiness: { is_ready: false, missing_fields: [], unmapped_categories: [`revenue_group:${GROUP.id}`] },
  });
  await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) => route.fulfill({ json: [entity] }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/legal-entities/${entity.id}/accounting-profile`), (route) =>
    route.fulfill({ json: profile }),
  );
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
    await mockUnmappedEntity(page);
    await openRevenueGroups(page, 'ACCOUNTING');
    await expect(page.getByText('Werkstatt').first()).toBeVisible();
    await expect(page.getByText('Fehlt bei Werkstatt Nord')).toBeVisible();
    await expect(page.getByRole('link', { name: /Zuordnung öffnen/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: ADD_BUTTON }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /bearbeiten/ }).first()).toBeVisible();
    await testInfo.attach('revenue-groups-accounting-add-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await createGroupAndAttach(page, testInfo, 'revenue-groups-accounting-saved-de');
    expect(errors).toEqual([]);
  });

  test('SALES only reads the groups (AUT-3473)', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: 375, height: 800 });
    await openRevenueGroups(page, 'SALES');
    await expect(page.getByText('Werkstatt').first()).toBeVisible();
    await expect(page.getByRole('button', { name: ADD_BUTTON })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /bearbeiten|deaktivieren|Standard/ })).toHaveCount(0);
    await testInfo.attach('revenue-groups-sales-read-only-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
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
