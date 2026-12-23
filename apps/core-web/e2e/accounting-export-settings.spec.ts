import { test, expect, type Page } from '@playwright/test';
import { PICK_NOW, dotted, monthEnd } from './utils/period-quick-select';
import { DE_SETTINGS } from './helpers/de-settings';
import { AutoCorePage } from './pom/AutoCorePage';
import { trackErrors } from './utils/track-errors';
import { expectNoPageScroll } from './utils/phone-layout';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants';
import enSettings from '../../../locales/en/settings.json' with { type: 'json' };
import {
  createMockAccountingExportPreview,
  createMockAccountingExportRun,
  createMockAccountingProfile,
  createMockFinanceSettings,
  createMockLegalEntity,
  createMockListResponse,
} from './utils/mock-factories';

type ExportMocks = {
  mockEntity: ReturnType<typeof createMockLegalEntity>;
  preview: ReturnType<typeof createMockAccountingExportPreview>;
  setPreview: (next: ReturnType<typeof createMockAccountingExportPreview>) => void;
  generatedRun: ReturnType<typeof createMockAccountingExportRun>;
};

async function installAccountingExportMocks(
  page: Page,
  options: {
    preview?: Partial<ReturnType<typeof createMockAccountingExportPreview>>;
    previewStatus?: number;
    previewBody?: unknown;
    onGenerate?: (body: unknown) => void;
    downloadSha256?: string;
    downloadBody?: string;
    profileCode?: string;
    unmappedCategoryKeys?: string[];
    profileFiscalMonth?: number | null;
    tenantFiscalMonth?: number;
    optionalSourceCategories?: Array<{
      key: string;
      label: string;
      taxMode: 'STANDARD' | 'MARGIN_SCHEME';
      taxRate: string;
      suggestedRevenueAccount: string | null;
    }>;
    requiredSourceCategories?: Array<{
      key: string;
      label: string;
      taxMode: 'STANDARD' | 'MARGIN_SCHEME';
      taxRate: string;
      suggestedRevenueAccount: string | null;
    }>;
  } = {},
): Promise<ExportMocks> {
  const mockEntity = createMockLegalEntity({ id: 'legal-entity-de', name: 'Werkstatt GmbH' });
  const mockProfile = createMockAccountingProfile({
    legal_entity_id: mockEntity.id,
    is_enabled: true,
    profile_code: options.profileCode ?? 'ACP-DATEV-DE-EUR-1',
    fiscal_year_start_month: options.profileFiscalMonth === undefined ? 1 : options.profileFiscalMonth,
    version: 2,
    ...(options.requiredSourceCategories
      ? { required_source_categories: options.requiredSourceCategories }
      : {}),
    ...(options.optionalSourceCategories
      ? { optional_source_categories: options.optionalSourceCategories }
      : {}),
    mapping_readiness: {
      is_ready: !options.unmappedCategoryKeys?.length,
      missing_fields: options.unmappedCategoryKeys?.length ? ['mapping_rules'] : [],
      unmapped_categories: options.unmappedCategoryKeys ?? [],
    },
  });

  let preview = createMockAccountingExportPreview({
    legalEntityId: mockEntity.id,
    profileCode: options.profileCode ?? 'ACP-DATEV-DE-EUR-1',
    ...options.preview,
  });

  const generatedRun = createMockAccountingExportRun({
    legalEntityId: mockEntity.id,
    leftOutCount: preview.leftOut.documentCount,
    leftOutGross: preview.leftOut.grossTotal,
    sha256:
      options.downloadSha256 ??
      '47dccfbf9145bb6deed7ca95424e41cb3b308b0414f32189a04867091b11d1b3',
  });

  const csvBody =
    options.downloadBody ?? 'EXTF;700;21;Buchungsstapel;13;2;20260921120000000;';

  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(createMockFinanceSettings({
        lock_date: '2026-01-31T00:00:00.000Z',
        fiscal_year_start_month: options.tenantFiscalMonth ?? 1,
      })),
    });
  });

  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/revenue-groups'), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });

  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(createMockListResponse([])),
    });
  });

  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(createMockListResponse([])),
    });
  });

  await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([mockEntity]),
    });
  });

  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/legal-entities/${mockEntity.id}/accounting-profile`),
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockProfile),
      });
    },
  );

  await page.route(
    AutoCorePage.apiRouteMatcher('/api/finance/accounting-exports/preview'),
    async (route) => {
      if (options.previewStatus === 403) {
        await route.fulfill({
          status: 403,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'Export scope is incomplete for this user.' }),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(options.previewBody ?? preview),
      });
    },
  );

  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/accounting-exports'), async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([generatedRun])),
      });
      return;
    }

    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as unknown;
      options.onGenerate?.(body);
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          id: generatedRun.id,
          filename: generatedRun.filename,
          sha256: generatedRun.sha256,
          documentCount: generatedRun.documentCount,
          rowCount: generatedRun.rowCount,
          leftOutCount: generatedRun.leftOutCount,
          createdAt: generatedRun.createdAt,
        }),
      });
      return;
    }

    await route.continue();
  });

  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/finance/accounting-exports/${generatedRun.id}`),
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...generatedRun,
          profileSnapshot: {},
          documentManifest: [],
          siteIds: [],
          leftOutDocuments: preview.leftOut.documents,
        }),
      });
    },
  );

  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/finance/accounting-exports/${generatedRun.id}/download`),
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'text/csv; charset=windows-1252',
        headers: {
          'Content-Disposition': `attachment; filename="${generatedRun.filename}"`,
          'X-Checksum-SHA256': generatedRun.sha256,
        },
        body: csvBody,
      });
    },
  );

  return {
    mockEntity,
    preview,
    setPreview: (next) => {
      preview = next;
    },
    generatedRun,
  };
}

async function openAccountingExportTab(page: Page) {
  const corePage = new AutoCorePage(page, DE_SETTINGS.page.title);
  await corePage.navigate('/settings/finance');
  await page.getByRole('tab', { name: DE_SETTINGS.finance.subTabs.accountingExport }).click();
  await page.locator('#export-date-from').fill('01.01.2026');
  await page.locator('#export-date-to').fill('31.01.2026');
}

test.describe('Accounting export settings', () => {
  test('preview, generate, download flow with checksum header', async ({ page }) => {
    await installAccountingExportMocks(page);
    await openAccountingExportTab(page);

    await page.getByRole('button', { name: DE_SETTINGS.accountingExport.actions.preview }).click();
    await expect(page.getByText(DE_SETTINGS.accountingExport.preview.title)).toBeVisible();
    await expect(page.getByText('8400')).toBeVisible();

    await page.getByRole('button', { name: DE_SETTINGS.accountingExport.actions.generate }).click();
    await expect(page.getByText(DE_SETTINGS.accountingExport.toast.generated)).toBeVisible();

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: DE_SETTINGS.accountingExport.actions.downloadLatest }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toContain('.csv');
  });

  for (const width of [1280, 375]) {
    test(`AUT-2876: WHEN documents the profile cannot book are left out at ${width}px THEN preview, confirmation and history name count, numbers and amount`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const failedResponses: string[] = [];
      const consoleErrors: string[] = [];
      page.on('response', (response) => {
        if (response.url().includes('/api/') && response.status() >= 400) {
          failedResponses.push(`${response.status()} ${response.url()}`);
        }
      });
      page.on('console', (message) => {
        if (message.type() === 'error') consoleErrors.push(message.text());
      });
      const generated: unknown[] = [];
      for (const path of ['/api/me/sites', '/api/saved-views']) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
          route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
        );
      }
      await installAccountingExportMocks(page, {
        profileCode: 'ACP-RZL-AT-EUR-1',
        onGenerate: (body) => generated.push(body),
        preview: {
          leftOut: {
            documentCount: 2,
            grossTotal: '16675.20',
            documents: [
              {
                id: 'inv-cancelled',
                kind: 'INVOICE',
                number: 'RE-2026-0075',
                date: '2026-01-12',
                grossTotal: '1200.00',
                code: 'CANCELLED_DOCUMENT',
                message: 'Cancelled invoices cannot be exported.',
              },
              {
                id: 'inv-margin',
                kind: 'INVOICE',
                number: 'RE-2026-0080',
                date: '2026-01-14',
                grossTotal: '15475.20',
                code: 'UNSUPPORTED_EXPORT_TAX_MODE',
                message: 'Margin scheme is not supported.',
              },
            ],
          },
        },
      });
      await openAccountingExportTab(page);

      await page.getByRole('button', { name: DE_SETTINGS.accountingExport.actions.preview }).click();
      const list = page.getByTestId('accounting-export-left-out-list');
      await expect(page.getByRole('status').filter({ hasText: '2 Belege fehlen in der Datei' })).toContainText('16.675,20');
      await expect(list.getByText('RE-2026-0075')).toBeVisible();
      await expect(list.getByText('RE-2026-0080')).toBeVisible();
      const download = page.getByRole('link', { name: DE_SETTINGS.accountingExport.leftOut.download });
      await expect(download).toBeVisible();
      expect((await download.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      const generate = page.getByRole('button', { name: DE_SETTINGS.accountingExport.actions.generate });
      await expect(generate).toBeEnabled();
      // AUT-2877/AUT-2889: each reason links to the readiness page of the same period.
      const readinessLinks = page.getByTestId('accounting-export-left-out-notice').getByRole('link', {
        name: DE_SETTINGS.accountingExport.leftOut.showInReadiness,
      });
      await expect(readinessLinks).toHaveCount(2);
      for (const [index, reason] of ['CANCELLED_DOCUMENT', 'UNSUPPORTED_EXPORT_TAX_MODE'].entries()) {
        const readinessLink = readinessLinks.nth(index);
        await expect(readinessLink).toHaveAttribute('href', new RegExp(`accounting-export-readiness\\?.*dateFrom=.*reason=${reason}`));
        expect((await readinessLink.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
      await expectNoPageScroll(page);
      await list.scrollIntoViewIfNeeded();
      await testInfo.attach(`aut-2877-left-out-notice-readiness-link-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      await testInfo.attach(`aut-2876-left-out-preview-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await generate.click();
      await expect(page.getByText(DE_SETTINGS.accountingExport.toast.generated)).toBeVisible();
      await expect(page.getByText(/2 nicht in der Datei/)).toBeVisible();
      expect(generated).toHaveLength(1);
      await testInfo.attach(`aut-2876-left-out-generated-toast-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      if (width > 375) {
        const header = page.getByRole('columnheader', { name: DE_SETTINGS.accountingExport.history.columns.leftOut });
        await expect(header).toBeVisible();
        await header.scrollIntoViewIfNeeded();
        await testInfo.attach(`aut-2876-left-out-history-de-${width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        });
      }

      // The run detail names count, amount and numbers of the left-out documents (also on phones).
      await page.getByText('Werkstatt GmbH').last().click();
      const sheet = page.getByRole('dialog');
      await expect(sheet.getByText(/2 Belege nicht in der Datei \(€\s16\.675,20\)/)).toBeVisible();
      await expect(sheet.getByText('RE-2026-0075')).toBeVisible();
      await expect(sheet.getByText('RE-2026-0080')).toBeVisible();
      await testInfo.attach(`aut-2876-left-out-run-detail-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      expect(failedResponses, 'failed API responses').toEqual([]);
      expect(consoleErrors, 'console errors').toEqual([]);
    });
  }

  test('AUT-1293: quick select fills Von/Bis in the export panel', async ({ page }, testInfo) => {
    await page.clock.setFixedTime(PICK_NOW);
    const failedResponses: string[] = [];
    page.on('response', (response) => {
      if (response.url().includes('/api/') && response.status() >= 400) {
        failedResponses.push(`${response.status()} ${response.url()}`);
      }
    });
    await installAccountingExportMocks(page);
    for (const path of ['/api/me/sites', '/api/saved-views']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
      );
    }
    const corePage = new AutoCorePage(page, DE_SETTINGS.page.title);
    await corePage.navigate('/settings/finance');
    await page.getByRole('tab', { name: DE_SETTINGS.finance.subTabs.accountingExport }).click();
    const year = PICK_NOW.getFullYear();
    const month = PICK_NOW.getMonth();

    await expect(page.locator('#export-date-from')).toHaveValue('');
    await page.getByRole('button', { name: 'Vormonat' }).click();
    await expect(page.locator('#export-date-from')).toHaveValue(dotted(year, month - 1, 1));
    await expect(page.locator('#export-date-to')).toHaveValue(dotted(year, month - 1, monthEnd(year, month - 1)));
    await page.getByRole('button', { name: 'Einen Monat vor' }).click();
    await expect(page.locator('#export-date-from')).toHaveValue(dotted(year, month, 1));
    // Mocked accounting profile has fiscal_year_start_month 1.
    await page.getByRole('button', { name: 'Geschäftsjahr bis heute' }).click();
    await expect(page.locator('#export-date-from')).toHaveValue(dotted(year, 0, 1));
    await expect(page.getByRole('button', { name: 'Geschäftsjahr bis heute' })).toHaveAttribute('aria-pressed', 'true');
    expect(failedResponses, 'failed API responses').toEqual([]);
    await testInfo.attach('period-quick-select-export-panel-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('AUT-1293: export panel falls back to the tenant fiscal year start when the profile has none', async ({ page }) => {
    await page.clock.setFixedTime(PICK_NOW);
    await installAccountingExportMocks(page, { profileFiscalMonth: null, tenantFiscalMonth: 4 });
    const corePage = new AutoCorePage(page, DE_SETTINGS.page.title);
    await corePage.navigate('/settings/finance');
    await page.getByRole('tab', { name: DE_SETTINGS.finance.subTabs.accountingExport }).click();
    const year = PICK_NOW.getFullYear();

    await page.getByRole('button', { name: 'Geschäftsjahr bis heute' }).click();
    await expect(page.locator('#export-date-from')).toHaveValue(dotted(year, 3, 1));
    await expect(page.getByRole('button', { name: 'Geschäftsjahr bis heute' })).toHaveAttribute('aria-pressed', 'true');
  });

  for (const language of ['de', 'en'] as const) {
    const copy = (language === 'de' ? DE_SETTINGS : enSettings).legalEntities.profile;
    for (const system of [
      { key: 'rzl', code: 'ACP-RZL-AT-EUR-1', format: 'RZL-FIBU-IMPORT-ACP-DRAFT-1' },
      { key: 'bmd', code: 'ACP-BMD-AT-EUR-1', format: 'BMD-NTCS-ASCII-IMPORT-ACP-DRAFT-1' },
    ] as const) {
      test(`AUT-1310: profile shows the accounting system as a selection without technical details (${system.key}, ${language})`, async ({ page }, testInfo) => {
        const consoleErrors: string[] = [];
        const failedResponses: string[] = [];
        page.on('console', (message) => {
          if (message.type() === 'error') consoleErrors.push(message.text());
        });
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
        await ensureDefaultScopeContextHandshake(page);
        await installAccountingExportMocks(page, { profileCode: system.code });
        for (const path of ['/api/me/sites', '/api/saved-views']) {
          await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
            route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
          );
        }
        await page.goto('/settings/finance?subtab=accounting-export');

        const picker = page.locator('#profile-system');
        await expect(picker).toHaveText(copy.system.options[system.key]);
        expect((await picker.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await expect(page.locator('#profile-code')).toHaveCount(0);
        await expect(page.locator('#profile-format-version')).toHaveCount(0);
        if (system.key === 'bmd') {
          await expect(
            page.getByText(copy.unsupported.lead.replace('{{reason}}', copy.unsupported.bmd)),
          ).toBeVisible();
        }
        await expect(page.getByTestId('profile-technical-details')).toHaveCount(0);
        await expect(page.getByText(system.code)).toHaveCount(0);
        await expect(page.getByText(/serializer/i)).toHaveCount(0);
        await testInfo.attach(`aut-1310-profile-system-${system.key}-${language}-375`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: 'image/png',
        });
        expect(failedResponses).toEqual([]);
        expect(consoleErrors).toEqual([]);
      });
    }
  }

  for (const language of ['de', 'en'] as const) {
    test(`AUT-1654: fixed source categories are translated by key, revenue groups stay as delivered (${language})`, async ({ page }, testInfo) => {
      const mappings = (language === 'de' ? DE_SETTINGS : enSettings).legalEntities.profile.mappings;
      const fixed = mappings.fixedCategories;
      await page.setViewportSize({ width: 375, height: 812 });
      await page.addInitScript(
        ({ key, value }) => window.localStorage.setItem(key, value),
        { key: UI_LANGUAGE_STORAGE_KEY, value: language },
      );
      await ensureDefaultScopeContextHandshake(page);
      await installAccountingExportMocks(page, {
        requiredSourceCategories: [
          { key: 'labor', label: 'Labor / workshop services', taxMode: 'STANDARD', taxRate: '20', suggestedRevenueAccount: null },
          { key: 'manual_line', label: 'Manual invoice lines', taxMode: 'STANDARD', taxRate: '20', suggestedRevenueAccount: null },
          { key: 'vehicle_margin', label: 'Vehicle margin scheme', taxMode: 'MARGIN_SCHEME', taxRate: '0', suggestedRevenueAccount: null },
          { key: 'revenue_group:1', label: 'Parts / Goods 20%', taxMode: 'STANDARD', taxRate: '20', suggestedRevenueAccount: null },
        ],
      });
      for (const path of ['/api/me/sites', '/api/saved-views']) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
          route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
        );
      }
      await page.goto('/settings/finance?subtab=accounting-export');

      for (const label of [fixed.labor, fixed.manual_line, fixed.vehicle_margin, 'Parts / Goods 20%']) {
        await expect(page.getByText(label, { exact: true }).first()).toBeVisible();
      }
      await expect(page.getByText(/legalEntities\.profile\.mappings/)).toHaveCount(0);
      if (language === 'de') {
        await expect(page.getByText('Labor / workshop services')).toHaveCount(0);
        await expect(page.getByText('Manual invoice lines')).toHaveCount(0);
        await expect(page.getByText('Vehicle margin scheme')).toHaveCount(0);
      }
      await page.getByText('Parts / Goods 20%', { exact: true }).first().scrollIntoViewIfNeeded();
      await testInfo.attach(`aut-1654-fixed-source-categories-${language}-375`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
    });
  }

  for (const width of [375, 390] as const) {
    test(`AUT-1658: WHEN the RZL profile opens at ${width}px THEN the suggested-codes button wraps, is at least 44px high and the page does not scroll sideways`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 844 });
      await ensureDefaultScopeContextHandshake(page);
      await installAccountingExportMocks(page, { profileCode: 'ACP-RZL-AT-EUR-1' });
      for (const path of ['/api/me/sites', '/api/saved-views']) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
          route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
        );
      }
      await page.goto('/settings/finance?subtab=accounting-export');

      const button = page.getByRole('button', { name: DE_SETTINGS.legalEntities.profile.rzl.useSuggested });
      await button.scrollIntoViewIfNeeded();
      await expect(button).toBeVisible();
      const box = (await button.boundingBox())!;
      expect(box.x + box.width, `button extends past ${width}px`).toBeLessThanOrEqual(width);
      expect(box.height, `button below 44px at ${width}px`).toBeGreaterThanOrEqual(44);
      await expectNoPageScroll(page);
      await testInfo.attach(`aut-1658-rzl-suggested-codes-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  }

  for (const language of ['de', 'en'] as const) {
    test(`AUT-2887: WHEN the RZL profile opens (${language}) THEN the draft format is marked in the profile and at the export action and the columns are reachable`, async ({ page }, testInfo) => {
      const consoleErrors: string[] = [];
      const failedResponses: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error') consoleErrors.push(message.text());
      });
      page.on('response', (response) => {
        if (response.url().includes('/api/') && response.status() >= 400) {
          failedResponses.push(`${response.status()} ${response.url()}`);
        }
      });
      const draft = (language === 'de' ? DE_SETTINGS : enSettings).legalEntities.profile.rzl.draft;
      await page.setViewportSize({ width: 375, height: 812 });
      await page.addInitScript(
        ({ key, value }) => window.localStorage.setItem(key, value),
        { key: UI_LANGUAGE_STORAGE_KEY, value: language },
      );
      await ensureDefaultScopeContextHandshake(page);
      await installAccountingExportMocks(page, { profileCode: 'ACP-RZL-AT-EUR-1' });
      for (const path of ['/api/me/sites', '/api/saved-views']) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
          route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
        );
      }
      await page.goto('/settings/finance?subtab=accounting-export');

      const exportNotice = page.getByTestId('rzl-draft-format-notice-export');
      await expect(exportNotice.getByText(draft.text)).toBeVisible();
      await exportNotice.scrollIntoViewIfNeeded();
      await expectNoPageScroll(page);
      await testInfo.attach(`aut-2887-rzl-draft-format-export-card-${language}-375`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      const profileNotice = page.getByTestId('rzl-draft-format-notice');
      await expect(profileNotice.getByText(draft.text)).toBeVisible();
      const hint = profileNotice.getByRole('button', { name: draft.columnsAria });
      await hint.scrollIntoViewIfNeeded();
      expect((await hint.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await hint.click();
      await expect(page.getByText(draft.columns.openItemMode)).toBeVisible();
      await testInfo.attach(`aut-2887-rzl-draft-format-columns-${language}-375`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      expect(failedResponses).toEqual([]);
      expect(consoleErrors).toEqual([]);
    });
  }

  test('AUT-2887: WHEN the profile is DATEV THEN no draft-format mark shows', async ({ page }, testInfo) => {
    await installAccountingExportMocks(page);
    await openAccountingExportTab(page);
    await expect(page.locator('#profile-system')).toHaveText(
      DE_SETTINGS.legalEntities.profile.system.options.datev,
    );
    await expect(page.getByTestId('rzl-draft-format-notice')).toHaveCount(0);
    await expect(page.getByTestId('rzl-draft-format-notice-export')).toHaveCount(0);
    await page.locator('#profile-system').scrollIntoViewIfNeeded();
    await testInfo.attach('aut-2887-datev-no-draft-mark-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  for (const width of [375, 1280] as const) {
    test(`AUT-2599: WHEN the RZL export settings open at ${width}px THEN no help paragraphs and no technical details show`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await ensureDefaultScopeContextHandshake(page);
      await installAccountingExportMocks(page, { profileCode: 'ACP-RZL-AT-EUR-1' });
      for (const path of ['/api/me/sites', '/api/saved-views']) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
          route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
        );
      }
      await page.goto('/settings/finance?subtab=accounting-export');
      await expect(page.getByText(DE_SETTINGS.legalEntities.profile.rzl.title)).toBeVisible();
      await expect(page.getByText(/Wird nur vom RZL-CSV-Export verwendet/)).toHaveCount(0);
      await expect(page.getByText(/In dieser Umgebung freigegeben/)).toHaveCount(0);
      await expect(page.getByText('Technische Details')).toHaveCount(0);
      await expect(page.getByText(DE_SETTINGS.legalEntities.profile.ready)).toHaveCount(0);
      await expectNoPageScroll(page);
      await page.getByText(DE_SETTINGS.legalEntities.profile.rzl.title).scrollIntoViewIfNeeded();
      await testInfo.attach(`aut-2599-rzl-export-settings-compact-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  }

  for (const width of [375, 1280] as const) {
    test(`AUT-2599 R12: WHEN three groups have no revenue account at ${width}px THEN one line shows the count and a link to the mapping`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await ensureDefaultScopeContextHandshake(page);
      const category = (n: number) => ({
        key: `revenue_group:${n}`,
        label: `Gruppe ${n}`,
        taxMode: 'STANDARD' as const,
        taxRate: '20',
        suggestedRevenueAccount: null,
      });
      await installAccountingExportMocks(page, {
        profileCode: 'ACP-RZL-AT-EUR-1',
        requiredSourceCategories: [category(1), category(2), category(3)],
        unmappedCategoryKeys: ['revenue_group:1', 'revenue_group:2', 'revenue_group:3'],
      });
      for (const path of ['/api/me/sites', '/api/saved-views']) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
          route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
        );
      }
      await page.goto('/settings/finance?subtab=accounting-export');
      const line = page.getByText('Fehlend: Erlöskonten bei 3 Gruppen');
      await expect(line).toBeVisible();
      await expect(page.getByText(/Gruppe 1, Gruppe 2/)).toHaveCount(0);
      const link = page.getByRole('link', { name: DE_SETTINGS.legalEntities.profile.mappings.open });
      await expect(link).toHaveAttribute('href', '#profile-mappings');
      expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await line.scrollIntoViewIfNeeded();
      await testInfo.attach(`aut-2599-unmapped-line-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  }

  for (const width of [1280, 375]) {
    test(`AUT-2886: WHEN the profile is opened at ${width} THEN labor and free lines offer optional rows for 13, 10 and 0 % beside the required 20 %`, async ({ page }, testInfo) => {
      const problems = trackErrors(page);
      await page.setViewportSize({ width, height: 900 });
      const category = (key: string, label: string, taxRate: string) => ({
        key,
        label,
        taxMode: 'STANDARD' as const,
        taxRate,
        suggestedRevenueAccount: null,
      });
      const optionalRates = (key: string, label: string) =>
        ['13.00', '10.00', '0.00'].map((rate) => category(key, label, rate));
      await installAccountingExportMocks(page, {
        profileCode: 'ACP-RZL-AT-EUR-1',
        requiredSourceCategories: [
          category('labor', 'Arbeit', '20.00'),
          category('manual_line', 'Manuelle Positionen', '20.00'),
        ],
        optionalSourceCategories: [
          ...optionalRates('labor', 'Arbeit'),
          ...optionalRates('manual_line', 'Manuelle Positionen'),
        ],
        unmappedCategoryKeys: ['labor', 'manual_line'],
      });
      for (const path of ['/api/me/sites', '/api/saved-views']) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
          route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
        );
      }
      await ensureDefaultScopeContextHandshake(page);
      await page.goto('/settings/finance?subtab=accounting-export');

      await page.locator('#profile-mappings').scrollIntoViewIfNeeded();
      const accountFields = page.getByLabel(DE_SETTINGS.legalEntities.profile.mappings.revenueAccount);
      await expect(accountFields).toHaveCount(8);
      // Only the two required 20 % rows are marked as missing, the six optional rates are not.
      await expect(page.locator('#profile-mappings').locator('xpath=ancestor::div[contains(@class,"space-y-3")][1]').getByText(DE_SETTINGS.legalEntities.profile.mappings.rowMissing, { exact: true })).toHaveCount(2);
      await expect(accountFields.nth(0)).toHaveAttribute('aria-invalid', 'true');
      await expect(accountFields.nth(1)).toHaveAttribute('aria-invalid', 'false');
      await accountFields.nth(2).scrollIntoViewIfNeeded();
      await testInfo.attach(`aut-2886-optional-tax-rates-labor-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      await accountFields.nth(4).scrollIntoViewIfNeeded();
      await expect(accountFields.nth(4)).toBeVisible();
      await testInfo.attach(`aut-2886-optional-tax-rates-manual-line-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      expect(problems).toEqual([]);
    });
  }

  test('AUT-2599: WHEN an RZL export is downloaded THEN the toast does not mention DATEV', async ({ page }, testInfo) => {
    await installAccountingExportMocks(page, { profileCode: 'ACP-RZL-AT-EUR-1' });
    await openAccountingExportTab(page);
    await page.getByRole('button', { name: DE_SETTINGS.accountingExport.actions.preview }).click();
    await page.getByRole('button', { name: DE_SETTINGS.accountingExport.actions.generate }).click();
    await expect(page.getByText(DE_SETTINGS.accountingExport.toast.generated)).toBeVisible();

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: DE_SETTINGS.accountingExport.actions.downloadLatest }).click();
    await downloadPromise;
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'DATEV' })).toHaveCount(0);
    const toast = page.locator('[data-sonner-toast]').filter({ hasText: DE_SETTINGS.accountingExport.toast.downloaded });
    await expect(toast).toBeVisible();
    await expect(toast).not.toContainText('DATEV');
    await expect(toast).toContainText(DE_SETTINGS.accountingExport.toast.downloadedDescription);
    await testInfo.attach('aut-2599-download-toast-rzl-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  for (const width of [375, 1280] as const) {
    test(`AUT-2596: WHEN the profile opens at ${width}px THEN both stock booking accounts are shown, fit the width and are touch-sized on phones`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 844 });
      await ensureDefaultScopeContextHandshake(page);
      await installAccountingExportMocks(page, { profileCode: 'ACP-RZL-AT-EUR-1' });
      for (const path of ['/api/me/sites', '/api/saved-views']) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
          route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
        );
      }
      await page.goto('/settings/finance?subtab=accounting-export');

      const accounts = DE_SETTINGS.legalEntities.profile.stockAccounts;
      const stock = page.getByLabel(accounts.stockLabel);
      const counter = page.getByLabel(accounts.counterLabel);
      await stock.scrollIntoViewIfNeeded();
      await expect(stock).toBeVisible();
      await expect(counter).toBeVisible();
      for (const field of [stock, counter]) {
        const box = (await field.boundingBox())!;
        expect(box.x + box.width, `field extends past ${width}px`).toBeLessThanOrEqual(width);
        if (width < 640) {
          expect(box.height, `field below 44px at ${width}px`).toBeGreaterThanOrEqual(44);
        }
      }
      await expectNoPageScroll(page);
      await testInfo.attach(`aut-2596-stock-booking-accounts-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  }

  test('403 preview shows scope message without leaking totals', async ({ page }) => {
    await installAccountingExportMocks(page, { previewStatus: 403 });
    await openAccountingExportTab(page);

    await page.getByRole('button', { name: DE_SETTINGS.accountingExport.actions.preview }).click();

    await expect(page.getByText(DE_SETTINGS.accountingExport.forbidden)).toBeVisible();
    await expect(page.getByText('8400')).toHaveCount(0);
    await expect(page.getByText(DE_SETTINGS.accountingExport.preview.title)).toHaveCount(0);
  });

  test('requires overlap acknowledgement before generate POST', async ({ page }) => {
    let generateCalled = false;
    let generatePayload: Record<string, unknown> | null = null;
    await installAccountingExportMocks(page, {
      preview: {
        overlaps: [
          {
            id: 'overlap-run-1',
            dateFrom: '2026-01-01',
            dateTo: '2026-01-15',
            createdAt: '2026-01-10T10:00:00.000Z',
            fileSha256: 'abc123',
            documentCount: 1,
          },
        ],
      },
      onGenerate: (body) => {
        generateCalled = true;
        generatePayload = body as Record<string, unknown>;
      },
    });
    await openAccountingExportTab(page);

    await page.getByRole('button', { name: DE_SETTINGS.accountingExport.actions.preview }).click();
    await expect(page.getByText(DE_SETTINGS.accountingExport.overlap.title, { exact: true })).toBeVisible();

    await page.getByRole('button', { name: DE_SETTINGS.accountingExport.actions.generate }).click();
    await expect(
      page.getByRole('alertdialog', { name: DE_SETTINGS.accountingExport.overlap.dialogTitle }),
    ).toBeVisible();
    expect(generateCalled).toBe(false);

    await page.getByRole('button', { name: DE_SETTINGS.accountingExport.actions.generateAnyway }).click();
    await expect(page.getByText(DE_SETTINGS.accountingExport.toast.generated)).toBeVisible();
    expect(generateCalled).toBe(true);
    expect(generatePayload?.acknowledgeOverlap).toBe(true);
  });

  async function openPreviewTracked(
    page: Page,
    width: number,
    preview: Parameters<typeof installAccountingExportMocks>[1],
  ) {
    const errors = trackErrors(page);
    await installAccountingExportMocks(page, preview);
    await page.setViewportSize({ width, height: 800 });
    await ensureDefaultScopeContextHandshake(page);
    for (const [path, body] of [
      ['/api/me/sites', '[]'],
      ['/api/saved-views', '{"data":[]}'],
    ]) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body }),
      );
    }
    await openAccountingExportTab(page);
    await page.getByRole('button', { name: DE_SETTINGS.accountingExport.actions.preview }).click();
    return errors;
  }

  const nineDocuments = Array.from({ length: 9 }, (_, index) => ({
    id: `inv-${index + 1}`,
    number: `RE-2026-00${index + 10}`,
  }));

  for (const width of [1280, 375]) {
    test(`AUT-2889: WHEN several documents share a blocker at ${width}px THEN the preview shows one box with count and a readiness link`, async ({ page }, testInfo) => {
      const errors = await openPreviewTracked(page, width, {
        preview: {
          canGenerate: false,
          blockers: nineDocuments.map((document) => ({
            code: 'ACCOUNTING_MAPPING_INCOMPLETE',
            message: 'Mapping is incomplete.',
            documentId: document.id,
            documentNumber: document.number,
          })),
        },
      });

      const count = page.getByText(/: 9 Belege$/);
      await expect(count).toBeVisible();
      await expect(count).toHaveCount(1);
      const link = page.getByRole('link', { name: DE_SETTINGS.accountingExport.leftOut.showInReadiness });
      await expect(link).toHaveAttribute('href', /\/finance\/accounting-export-readiness\?.*reason=ACCOUNTING_MAPPING_INCOMPLETE/);
      expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await count.scrollIntoViewIfNeeded();
      await testInfo.attach(`aut-2889-preview-grouped-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
      expect(errors).toEqual([]);
    });

    test(`AUT-2889: WHEN 9 margin-scheme documents are left out at ${width}px THEN one entry names the reason with count and a readiness link`, async ({ page }, testInfo) => {
      const errors = await openPreviewTracked(page, width, {
        profileCode: 'ACP-RZL-AT-EUR-1',
        preview: {
          leftOut: {
            documentCount: 9,
            grossTotal: '900.00',
            documents: nineDocuments.map((document) => ({
              ...document,
              kind: 'INVOICE',
              date: '2026-01-14',
              grossTotal: '100.00',
              code: 'UNSUPPORTED_EXPORT_TAX_MODE',
              message: 'Margin scheme is not supported.',
            })),
          },
        },
      });

      const count = page.getByText('Nicht unterstützter Steuermodus: 9 Belege', { exact: true });
      await expect(count).toBeVisible();
      const list = page.getByTestId('accounting-export-left-out-list');
      await expect(list.getByText('RE-2026-0018')).toBeVisible();
      const link = list.getByRole('link', { name: DE_SETTINGS.accountingExport.leftOut.showInReadiness });
      await expect(link).toHaveAttribute('href', /reason=UNSUPPORTED_EXPORT_TAX_MODE/);
      expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await expectNoPageScroll(page);
      await count.scrollIntoViewIfNeeded();
      await testInfo.attach(`aut-2889-left-out-grouped-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
      expect(errors).toEqual([]);
    });
  }

  test('empty period preview disables generate', async ({ page }) => {
    await installAccountingExportMocks(page, {
      preview: {
        documentCount: 0,
        rowCount: 0,
        totals: [],
        canGenerate: false,
      },
    });
    await openAccountingExportTab(page);

    await page.getByRole('button', { name: DE_SETTINGS.accountingExport.actions.preview }).click();
    await expect(page.getByText(DE_SETTINGS.accountingExport.preview.emptyPeriod)).toBeVisible();
    await expect(
      page.getByRole('button', { name: DE_SETTINGS.accountingExport.actions.generate }),
    ).toBeDisabled();
  });

  test('checksum mismatch blocks download', async ({ page }) => {
    await installAccountingExportMocks(page, {
      downloadSha256: '0000000000000000000000000000000000000000000000000000000000000000',
    });
    await openAccountingExportTab(page);

    await page.getByRole('button', { name: DE_SETTINGS.accountingExport.actions.preview }).click();
    await page.getByRole('button', { name: DE_SETTINGS.accountingExport.actions.generate }).click();
    await expect(page.getByText(DE_SETTINGS.accountingExport.toast.generated)).toBeVisible();

    const downloadPromise = page.waitForEvent('download', { timeout: 1500 }).catch(() => null);
    await page.getByRole('button', { name: DE_SETTINGS.accountingExport.actions.downloadLatest }).click();
    await expect(page.getByText(DE_SETTINGS.accountingExport.toast.checksumMismatch)).toBeVisible();
    expect(await downloadPromise).toBeNull();
  });

  test('non-admin users do not see accounting export navigation', async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('e2e-active-role', 'TECH');
    });

    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockFinanceSettings()),
      });
    });

    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/revenue-groups'), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    });

    await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([])),
      });
    });

    await page.goto('/settings/finance');
    await expect(
      page.getByRole('tab', { name: DE_SETTINGS.finance.subTabs.accountingExport }),
    ).toHaveCount(0);
  });
});

test.describe('AUT-2594: export period is checked at the field', () => {
  for (const viewport of [
    { width: 375, height: 812 },
    { width: 1280, height: 800 },
  ]) {
    test(`reversed period: hint under "Bis", no request, reason under "Erstellen" (${viewport.width})`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);
      const previewRequests: string[] = [];
      page.on('request', (request) => {
        if (request.url().includes('/api/finance/accounting-exports/preview')) previewRequests.push(request.url());
      });
      await installAccountingExportMocks(page);
      const corePage = new AutoCorePage(page, DE_SETTINGS.page.title);
      await corePage.navigate('/settings/finance');
      await page.getByRole('tab', { name: DE_SETTINGS.finance.subTabs.accountingExport }).click();
      await page.locator('#export-date-from').fill('31.01.2026');
      await page.locator('#export-date-to').fill('01.01.2026');

      await expect(page.getByLabel(DE_SETTINGS.accountingExport.filters.dateFrom)).toBeVisible();
      const hint = page.locator('#export-date-to-error');
      await expect(hint).toHaveText(DE_SETTINGS.accountingExport.period.reversed);
      await expect(page.locator('#export-date-to')).toHaveAttribute('aria-describedby', 'export-date-to-error');
      await expect(page.getByRole('button', { name: DE_SETTINGS.accountingExport.actions.preview })).toBeDisabled();
      await expect(page.getByRole('button', { name: DE_SETTINGS.accountingExport.actions.generate })).toBeDisabled();
      await expect(page.getByTestId('disabled-reason')).toHaveText(DE_SETTINGS.accountingExport.generateReason.period);
      expect(previewRequests).toEqual([]);
      await hint.scrollIntoViewIfNeeded();
      await testInfo.attach(`aut-2594-export-reversed-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  }

  test('future period: "Zeitraum nicht abgeschlossen" inline, no request', async ({ page }, testInfo) => {
    const previewRequests: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/api/finance/accounting-exports/preview')) previewRequests.push(request.url());
    });
    await installAccountingExportMocks(page);
    const corePage = new AutoCorePage(page, DE_SETTINGS.page.title);
    await corePage.navigate('/settings/finance');
    await page.getByRole('tab', { name: DE_SETTINGS.finance.subTabs.accountingExport }).click();
    await page.locator('#export-date-from').fill('01.01.2026');
    await page.locator('#export-date-to').fill('31.12.2099');

    await expect(page.locator('#export-date-to-error')).toHaveText(DE_SETTINGS.accountingExport.period.notClosed);
    await expect(page.getByRole('button', { name: DE_SETTINGS.accountingExport.actions.preview })).toBeDisabled();
    expect(previewRequests).toEqual([]);
    await testInfo.attach('aut-2594-export-future-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('a valid closed period still previews (no hint, no reason line)', async ({ page }) => {
    await installAccountingExportMocks(page);
    await openAccountingExportTab(page);
    await expect(page.locator('#export-date-to-error')).toHaveCount(0);
    await expect(page.getByRole('button', { name: DE_SETTINGS.accountingExport.actions.preview })).toBeEnabled();
    await page.getByRole('button', { name: DE_SETTINGS.accountingExport.actions.preview }).click();
    await expect(page.getByText(DE_SETTINGS.accountingExport.preview.title)).toBeVisible();
  });
});
