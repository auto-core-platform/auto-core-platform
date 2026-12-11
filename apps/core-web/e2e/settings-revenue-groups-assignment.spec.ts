import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { trackErrors } from './utils/track-errors';
import { createMockAccountingProfile, createMockLegalEntity } from './utils/mock-factories';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';
import deSettings from '../../../locales/de/settings.json' with { type: 'json' };

const rg = deSettings.revenueGroups;
const ENTITY = createMockLegalEntity({ id: 'le-1', name: 'Default Workshop', country_iso: 'AT' });
const GROUPS = [
  { id: 11, name: 'Reifen 20 %', tax_rate: 20, account_number: '4011', is_default: false },
  { id: 12, name: 'Werkstatt', tax_rate: 20, account_number: '4000', is_default: true },
];

function profile(unmapped: string[]) {
  return createMockAccountingProfile({
    legal_entity_id: ENTITY.id,
    mapping_readiness: { is_ready: unmapped.length === 0, missing_fields: [], unmapped_categories: unmapped },
  });
}

async function open(page: Page, unmapped: string[]) {
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await ensureDefaultScopeContextHandshake(page);
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])));
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/revenue-groups'), (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ ...json({ ...GROUPS[0], id: 13 }), status: 201 })
      : route.fulfill(json(GROUPS)),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) => route.fulfill(json([ENTITY])));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/legal-entities/${ENTITY.id}/accounting-profile`), (route) =>
    route.fulfill(json(profile(unmapped))),
  );
  await page.goto('/settings/revenue-groups');
  await page.waitForLoadState('networkidle');
}

test.describe('Revenue groups: accounting assignment (AUT-2172)', () => {
  test('explains the purpose and flags the missing assignment with a profile link', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await open(page, ['revenue_group:11']);
    await expect(page.getByText(rg.intro)).toBeVisible();
    const link = page.getByRole('link', { name: 'Fehlt bei Default Workshop' });
    await expect(link).toHaveAttribute('href', /subtab=accounting-export&legalEntityId=le-1/);
    await expect(page.getByText(rg.table.assigned)).toHaveCount(1);
    expect(errors).toEqual([]);
    await testInfo.attach('revenue-groups-assignment-missing-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('shows every group as assigned when nothing is unmapped', async ({ page }, testInfo) => {
    await open(page, []);
    await expect(page.getByText(rg.table.assigned)).toHaveCount(2);
    await expect(page.getByRole('link', { name: /Fehlt bei/ })).toHaveCount(0);
    await testInfo.attach('revenue-groups-assignment-all-assigned-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('creating a group offers the assign action and 375px stays usable', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await open(page, ['revenue_group:11']);
    await page.getByRole('button', { name: rg.addDialog.trigger }).click();
    await page.getByLabel(rg.addDialog.name).fill('Reifen 10 %');
    await page.getByLabel(rg.addDialog.accountNumber).fill('4010');
    await page.getByRole('button', { name: rg.addDialog.create }).click();
    const action = page.getByRole('button', { name: rg.toast.assign });
    await expect(action).toBeVisible();
    await testInfo.attach('revenue-groups-created-assign-toast-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await action.click();
    await expect(page).toHaveURL(/\/settings\/finance\?subtab=accounting-export&legalEntityId=le-1/);
  });
});
