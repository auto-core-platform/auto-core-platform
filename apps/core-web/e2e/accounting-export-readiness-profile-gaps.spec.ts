import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import {
  createMockAccountingProfile,
  createMockFinanceSettings,
  createMockLegalEntity,
  createMockListResponse,
} from './utils/mock-factories';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';
import { collectFlowErrors } from './helpers/flow-errors';
import { mockAccountingReadinessPage } from './utils/accounting-readiness-mock';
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
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])));
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) =>
    route.fulfill(json([FIRST, SECOND])),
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

const ROUNDING_ENTITY = createMockLegalEntity({ id: 'le-1', name: 'Autohaus AT GmbH', country_iso: 'AT' });

/** Mocks the export settings page of an Austrian RZL profile; returns the saved serializer params. */
async function mockRzlProfileSettings(page: Page) {
  const saved: Array<Record<string, unknown>> = [];
  let profile = createMockAccountingProfile({
    legal_entity_id: ROUNDING_ENTITY.id,
    is_enabled: true,
    profile_code: 'ACP-RZL-AT-EUR-1',
    format_version: 'RZL-FIBU-IMPORT-ACP-DRAFT-1',
    serializer_params: { rzl: { firmNumber: 'FN-1', steuercodes: { vat20: '20', vat13: '13', vat10: '10' } } },
  });
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  const emptyList = createMockListResponse([]);
  const routes: Array<[string, unknown]> = [
    ['/api/finance/settings', createMockFinanceSettings()],
    ['/api/finance/revenue-groups', []],
    ['/api/brands', emptyList],
    ['/api/tenant-members', emptyList],
    ['/api/legal-entities', [ROUNDING_ENTITY]],
    ['/api/finance/accounting-exports', emptyList],
    ['/api/saved-views', []],
    ['/api/me/sites', []],
  ];
  await ensureDefaultScopeContextHandshake(page);
  for (const [path, body] of routes) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(body)));
  }
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/legal-entities/${ROUNDING_ENTITY.id}/accounting-profile`),
    (route) => {
      if (route.request().method() !== 'GET') {
        const body = route.request().postDataJSON() as { serializerParams: typeof profile.serializer_params };
        saved.push(body.serializerParams);
        profile = { ...profile, version: profile.version + 1, serializer_params: body.serializerParams };
      }
      return route.fulfill(json(profile));
    },
  );
  return saved;
}

test('AUT-2898: WHEN a document is blocked for the missing rounding account THEN the link leads to the field and it is saved', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await mockAccountingReadinessPage(
    page,
    [{ id: 'inv-rounded', number: 'RE-2026-0001', status: 'BLOCKED', blockerCode: 'ROUNDING_ACCOUNT_MISSING' }],
    { summary: { reasons: [{ code: 'ROUNDING_ACCOUNT_MISSING', documentCount: 1 }] }, session: { role: 'ADMIN' } },
  );
  const saved = await mockRzlProfileSettings(page);
  const errors = collectFlowErrors(page);
  const readiness = deFinance.accountingExportReadiness;
  const rounding = deSettings.legalEntities.profile.rounding;

  await page.goto('/finance/accounting-export-readiness');
  await expect(
    page.getByText(readiness.blockers.ROUNDING_ACCOUNT_MISSING).filter({ visible: true }).first(),
  ).toBeVisible();
  await page.getByRole('link', { name: readiness.actionSettings }).first().click();

  await expect(page).toHaveURL(/#profile-rounding-account$/);
  const account = page.getByRole('textbox', { name: rounding.accountLabel });
  await expect(account).toBeFocused();
  await expect(account).toBeInViewport();
  await testInfo.attach('rounding-blocker-field-focused-de-375', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });

  await account.fill('4900');
  await page.getByRole('textbox', { name: rounding.steuercodeLabel }).fill('0');
  await expect.poll(() => saved.at(-1)).toMatchObject({ roundingAccount: '4900', roundingSteuercode: '0' });
  expect(errors).toEqual([]);
});
