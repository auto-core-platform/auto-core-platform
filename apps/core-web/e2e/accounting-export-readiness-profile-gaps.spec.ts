import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import {
  createMockAccountingProfile,
  createMockFinanceSettings,
  createMockLegalEntity,
  createMockListResponse,
} from './utils/mock-factories';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants';
import deFinance from '../../../locales/de/finance.json' with { type: 'json' };
import deSettings from '../../../locales/de/settings.json' with { type: 'json' };

const FIRST = createMockLegalEntity({ id: 'legal-entity-first', name: 'Erste GmbH', country_iso: 'AT' });
const SECOND = createMockLegalEntity({ id: 'legal-entity-second', name: 'Zweite GmbH', country_iso: 'AT' });

const UNMAPPED = ['labor', 'manual_line', 'vehicle_margin'];

// Same profile state seen by both screens: the settings panel DTO and the
// readiness gaps describe inactive, missing chart and 3 unmapped categories.
const PROFILE = createMockAccountingProfile({
  legal_entity_id: SECOND.id,
  is_enabled: false,
  profile_code: 'ACP-RZL-AT-EUR-1',
  serializer_released: true,
  export_missing_fields: ['chart'],
  mapping_readiness: {
    is_ready: false,
    missing_fields: ['mapping_rules'],
    unmapped_categories: UNMAPPED,
  },
});

const GAPS = [
  { code: 'inactive' },
  { code: 'missingField', field: 'chart' },
  { code: 'missingSourceMappings', count: UNMAPPED.length },
];

async function installMocks(page: Page) {
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await ensureDefaultScopeContextHandshake(page);
  for (const path of ['/api/me/sites', '/api/saved-views', '/api/finance/accounting-export-not-exported', '/api/finance/accounting-export-not-exported/control-sums']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])));
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) =>
    route.fulfill(json([FIRST, SECOND])),
  );
  // The profile panel reads the other companies' profiles to offer their mappings (AUT-3399).
  await page.route(AutoCorePage.apiRouteMatcher(`/api/legal-entities/${FIRST.id}/accounting-profile`), (route) =>
    route.fulfill(json(createMockAccountingProfile({ legal_entity_id: FIRST.id }))),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/legal-entities/${SECOND.id}/accounting-profile`), (route) =>
    route.fulfill(json(PROFILE)),
  );
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/finance\/accounting-export-readiness.*/), (route) => {
    const legalEntityId = new URL(route.request().url()).searchParams.get('legalEntityId') ?? FIRST.id;
    return route.fulfill(
      json({
        legalEntityId,
        dateFrom: '2026-11-01',
        dateTo: '2026-11-30',
        periodClosed: false,
        lockDate: null,
        exportProfile: { configured: true, canGenerate: false, gaps: GAPS },
        summary: { documentCount: 0, exportableCount: 0, blockedCount: 0, documentKinds: [], reasons: [] },
        tenantWideBlockers: [],
        data: [],
        meta: { total: 0, page: 1, limit: 25, pageCount: 1 },
      }),
    );
  });
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), (route) =>
    route.fulfill(json(createMockFinanceSettings({ lock_date: null }))),
  );
  for (const path of ['/api/finance/revenue-groups']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])));
  }
  for (const path of ['/api/brands', '/api/tenant-members', '/api/finance/accounting-exports']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(createMockListResponse([]))));
  }
}

for (const language of ['de'] as const) {
  const finance = deFinance;
  const settings = deSettings;

  test(`AUT-1295: readiness hint lists the profile gaps and opens the profile of the chosen entity (${language})`, async ({
    page,
  }, testInfo) => {
    const consoleErrors: string[] = [];
    const failedResponses: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    page.on('pageerror', (error) => consoleErrors.push(error.message));
    page.on('response', (response) => {
      if (response.url().includes('/api/') && response.status() >= 400) {
        failedResponses.push(`${response.status()} ${response.url()}`);
      }
    });

    await page.setViewportSize({ width: 375, height: 812 });
    await page.addInitScript(
      ({ key, value }) => window.localStorage.setItem(key, value),
      { key: UI_LANGUAGE_STORAGE_KEY, value: language },
    );
    await installMocks(page);

    await page.goto('/finance/accounting-export-readiness');
    await page.waitForLoadState('networkidle');
    await page.locator('#readiness-entity').click();
    await page.getByRole('option', { name: SECOND.name }).click();

    const readiness = finance.accountingExportReadiness;
    await expect(page.getByText(readiness.exportProfileDisabled)).toBeVisible();
    await expect(page.getByTestId('export-profile-gaps').getByRole('listitem')).toHaveText([
      readiness.profileGaps.inactive,
      readiness.profileGaps.fields.chart,
      readiness.profileGaps.missingSourceMappings_other.replace('{{count}}', String(UNMAPPED.length)),
    ]);
    await testInfo.attach(`aut-1295-export-profile-gaps-${language}-375`, {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });

    const editProfile = page.getByRole('link', { name: readiness.profileGaps.editProfile });
    expect((await editProfile.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await editProfile.click();

    await expect(page).toHaveURL(/subtab=accounting-export&legalEntityId=legal-entity-second/);
    await expect(page.locator('#export-legal-entity')).toHaveText(SECOND.name);
    // The settings panel names the same gaps for this profile.
    await expect(page.getByText(/^Unvollständig: \d+ Angaben? fehl(?:t|en)$/)).toBeVisible();
    await expect(page.getByText(settings.legalEntities.profile.exportMissing.chart).first()).toBeVisible();
    await testInfo.attach(`aut-1295-settings-profile-preselected-${language}-375`, {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });

    expect(failedResponses, 'failed API responses').toEqual([]);
    expect(consoleErrors, 'console errors').toEqual([]);
  });
}
