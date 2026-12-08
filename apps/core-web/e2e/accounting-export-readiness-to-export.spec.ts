import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';
import {
  createMockAccountingExportPreview,
  createMockAccountingProfile,
  createMockFinanceSettings,
  createMockLegalEntity,
  createMockListResponse,
} from './utils/mock-factories';

const ENTITY = createMockLegalEntity({ id: 'legal-entity-de', name: 'Werkstatt GmbH' });
const DATE_FROM = '2026-12-01';
const DATE_TO = '2026-12-31';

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

test.describe('Readiness to export and back (AUT-1298)', () => {
  test('Export erstellen opens the export with entity, period and preview, and a link leads back', async ({ page }, testInfo) => {
    const { errors, previewRequests } = await installMocks(page, { exportableCount: 1, canGenerate: true });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(READINESS_URL);

    await page.getByRole('link', { name: 'Export erstellen' }).click();

    await expect(page.locator('#export-date-from')).toHaveValue('01.12.2026');
    await expect(page.locator('#export-date-to')).toHaveValue('31.12.2026');
    await expect(page.getByText('8400')).toBeVisible();
    expect(previewRequests.count, 'preview requests').toBe(1);
    await expect(page.getByText(/accountingExport\./)).toHaveCount(0);
    await testInfo.attach('readiness-to-export-prefilled-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.getByRole('link', { name: 'Exportbereitschaft für diesen Zeitraum' }).click();
    await expect(page).toHaveURL(/accounting-export-readiness/);
    const backUrl = new URL(page.url());
    expect(backUrl.searchParams.get('legalEntityId')).toBe(ENTITY.id);
    expect(backUrl.searchParams.get('dateFrom')).toBe(DATE_FROM);
    expect(backUrl.searchParams.get('dateTo')).toBe(DATE_TO);
    await expect(page.getByRole('combobox', { name: 'Rechtsträger' })).toContainText('Werkstatt GmbH');
    await expect(page.getByLabel('Von')).toHaveValue('01.12.2026');
    await expect(page.getByLabel('Bis')).toHaveValue('31.12.2026');
    await testInfo.attach('readiness-back-from-export-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(errors, 'console errors').toEqual([]);
  });

  test('Export erstellen is disabled without exportable documents (375px)', async ({ page }, testInfo) => {
    await installMocks(page, { exportableCount: 0, canGenerate: true });
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(READINESS_URL);

    const button = page.getByRole('button', { name: 'Export erstellen' });
    await expect(button).toBeDisabled();
    expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await testInfo.attach('readiness-export-disabled-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('a forbidden preview shows the scope message instead of totals', async ({ page }, testInfo) => {
    const { previewRequests } = await installMocks(page, { exportableCount: 1, canGenerate: true, previewStatus: 403 });
    await page.goto(READINESS_URL);

    await page.getByRole('link', { name: 'Export erstellen' }).click();

    await expect(page.getByText('Der Exportumfang ist für Ihr Konto unvollständig', { exact: false }).first()).toBeVisible();
    expect(previewRequests.count, 'preview requests').toBe(1);
    await expect(page.getByText(/accountingExport\./)).toHaveCount(0);
    await expect(page.getByText('8400')).toHaveCount(0);
    await expect(page.locator('#export-date-from')).toHaveValue('01.12.2026');
    await testInfo.attach('readiness-to-export-forbidden-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});
