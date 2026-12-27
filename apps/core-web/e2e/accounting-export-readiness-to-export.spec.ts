import { createHash } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { heightOf } from './utils/height-of';
import deFinance from '../../../locales/de/finance.json' with { type: 'json' };
import deSettings from '../../../locales/de/settings.json' with { type: 'json' };
import enFinance from '../../../locales/en/finance.json' with { type: 'json' };
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';
import {
  createMockAccountingExportPreview,
  createMockAccountingProfile,
  createMockFinanceSettings,
  createMockLegalEntity,
  createMockListResponse,
} from './utils/mock-factories';

const ENTITY = createMockLegalEntity({ id: 'legal-entity-de', name: 'Werkstatt GmbH' });
const DATE_FROM = '2026-11-01';
const DATE_TO = '2026-11-30';

const readiness = (exportableCount: number, canGenerate: boolean) => ({
  legalEntityId: ENTITY.id,
  dateFrom: DATE_FROM,
  dateTo: DATE_TO,
  periodClosed: true,
  lockDate: DATE_TO,
  exportProfile: { configured: true, canGenerate, gaps: [] },
  summary: { documentCount: 2, exportableCount, blockedCount: 2 - exportableCount, documentKinds: [], reasons: [] },
  tenantWideBlockers: [],
  data: [],
  meta: { total: 0, page: 1, limit: 25, pageCount: 1 },
});

async function json(page: Page, path: string | RegExp, body: unknown, status = 200) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

async function installMocks(page: Page, options: { exportableCount: number; canGenerate: boolean; previewStatus?: number }) {
  const errors: string[] = [];
  const previewRequests = { count: 0 };
  page.on('request', (request) => {
    if (request.url().includes('/api/finance/accounting-exports/preview')) previewRequests.count += 1;
  });
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await ensureDefaultScopeContextHandshake(page);
  await json(page, '/api/me/sites', []);
  await json(page, '/api/saved-views', []);
  await json(page, '/api/finance/settings', createMockFinanceSettings({ lock_date: '2026-01-31T00:00:00.000Z' }));
  await json(page, '/api/finance/revenue-groups', []);
  await json(page, '/api/finance/accounting-export-not-exported', []);
  await json(page, '/api/finance/accounting-export-not-exported/control-sums', []);
  await json(page, '/api/brands', createMockListResponse([]));
  await json(page, '/api/tenant-members', createMockListResponse([]));
  await json(page, '/api/legal-entities', [ENTITY]);
  await json(
    page,
    `/api/legal-entities/${ENTITY.id}/accounting-profile`,
    createMockAccountingProfile({
      legal_entity_id: ENTITY.id,
      is_enabled: true,
      mapping_readiness: { is_ready: true, missing_fields: [], unmapped_categories: [] },
    }),
  );
  await json(page, /\/api\/finance\/accounting-export-readiness.*/, readiness(options.exportableCount, options.canGenerate));
  await json(page, '/api/finance/accounting-exports', createMockListResponse([]));
  await json(
    page,
    '/api/finance/accounting-exports/preview',
    options.previewStatus === 403
      ? { message: 'Export scope is incomplete for this user.' }
      : createMockAccountingExportPreview({ legalEntityId: ENTITY.id, dateFrom: DATE_FROM, dateTo: DATE_TO }),
    options.previewStatus ?? 200,
  );
  return { errors, previewRequests };
}

const READINESS_URL = `/finance/accounting-export-readiness?legalEntityId=${ENTITY.id}&dateFrom=${DATE_FROM}&dateTo=${DATE_TO}`;

const CSV = 'Konto;Betrag\n8400;100,00\n';
const SHA = createHash('sha256').update(CSV).digest('hex');
const CREATED = { id: 'export-1', sha256: SHA, documentCount: 1, rowCount: 1, leftOutCount: 0, leftOutGross: '0.00' };

async function mockCreateAndDownload(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/accounting-exports'), (route) =>
    route.fulfill(
      route.request().method() === 'POST'
        ? { status: 201, contentType: 'application/json', body: JSON.stringify(CREATED) }
        : { status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) },
    ),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/accounting-exports/export-1/download'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/csv',
      headers: { 'content-disposition': 'attachment; filename="export.csv"', 'x-checksum-sha256': SHA },
      body: CSV,
    }),
  );
}

const createButton = (page: Page) => page.getByRole('button', { name: deFinance.actions.createExport });

test.describe('Export from the readiness page (AUT-2892)', () => {
  for (const width of [375, 1280]) {
    test(`WHEN Export erstellen is used THEN preview, create and download take three clicks (${width})`, async ({ page }, testInfo) => {
      const { errors, previewRequests } = await installMocks(page, { exportableCount: 1, canGenerate: true });
      await mockCreateAndDownload(page);
      await page.setViewportSize({ width, height: 800 });
      await page.goto(READINESS_URL);
      await expect.poll(heightOf(createButton(page))).toBeGreaterThanOrEqual(44);

      // Click 1
      await createButton(page).click();
      const dialog = page.getByRole('dialog', { name: deFinance.actions.createExport });
      await expect(dialog.getByText('8400')).toBeVisible();
      await expect(dialog).toContainText('Werkstatt GmbH · 01.11.2026 bis 30.11.2026');
      expect(previewRequests.count, 'preview requests').toBe(1);
      expect(new URL(page.url()).pathname).toBe('/finance/accounting-export-readiness');
      await testInfo.attach(`aut-2892-export-preview-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });

      // Click 2
      const generate = dialog.getByRole('button', { name: deSettings.accountingExport.actions.generate });
      await expect.poll(heightOf(generate)).toBeGreaterThanOrEqual(44);
      await generate.click();
      const download = dialog.getByRole('button', { name: deSettings.accountingExport.actions.download, exact: true });
      await expect(download).toBeVisible();
      await testInfo.attach(`aut-2892-export-created-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });

      // Click 3
      const file = page.waitForEvent('download');
      await download.click();
      expect((await file).suggestedFilename()).toBe('export.csv');
      await expect(page.getByText(/accountingExport\./)).toHaveCount(0);
      expect(errors, 'console errors').toEqual([]);
    });
  }

  test('WHEN nothing is exportable THEN Export erstellen is disabled with its reason', async ({ page }, testInfo) => {
    const { errors, previewRequests } = await installMocks(page, { exportableCount: 0, canGenerate: true });
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto(READINESS_URL);

    await expect(createButton(page)).toBeDisabled();
    await expect(page.getByTestId('disabled-reason')).toHaveText(deFinance.accountingExportReadiness.createReason.noDocuments);
    expect(previewRequests.count).toBe(0);
    await testInfo.attach('aut-2892-nothing-exportable-de-375', { body: await page.screenshot(), contentType: 'image/png' });
    expect(errors, 'console errors').toEqual([]);
  });

  test('WHEN the preview is refused THEN the dialog shows why and offers a retry', async ({ page }, testInfo) => {
    await installMocks(page, { exportableCount: 1, canGenerate: true, previewStatus: 403 });
    await page.goto(READINESS_URL);
    await createButton(page).click();

    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('alert')).toContainText(deSettings.accountingExport.forbidden);
    await expect(dialog.getByRole('button', { name: deSettings.accountingExport.actions.generate })).toBeDisabled();
    await testInfo.attach('aut-2892-preview-refused-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN the page is in English THEN the buttons read Create export and Export profile', async ({ page }, testInfo) => {
    await installMocks(page, { exportableCount: 1, canGenerate: true });
    await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'));
    await page.goto(READINESS_URL);

    await expect(page.getByRole('button', { name: enFinance.actions.createExport })).toBeVisible();
    await expect(page.getByRole('link', { name: enFinance.actions.exportProfile })).toBeVisible();
    await testInfo.attach('aut-2892-header-en-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN the export settings open without a period THEN the previous month is prefilled and leads back', async ({ page }, testInfo) => {
    const { errors } = await installMocks(page, { exportableCount: 1, canGenerate: true });
    await page.clock.setFixedTime(new Date('2027-01-05T12:00:00Z'));
    await page.goto('/settings/finance?subtab=accounting-export');

    await expect(page.locator('#export-date-from')).toHaveValue('01.12.2026');
    await expect(page.locator('#export-date-to')).toHaveValue('31.12.2026');
    await testInfo.attach('aut-2892-settings-previous-month-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

    await page.getByRole('link', { name: deSettings.accountingExport.actions.backToReadiness }).click();
    await expect(page).toHaveURL(/accounting-export-readiness\?.*dateFrom=2026-12-01&dateTo=2026-12-31/);
    expect(errors, 'console errors').toEqual([]);
  });
});
