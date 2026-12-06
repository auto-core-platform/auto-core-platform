import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockLegalEntity, createMockListResponse } from './utils/mock-factories';
import deCommon from '../../../locales/de/common.json' with { type: 'json' };
import deFinance from '../../../locales/de/finance.json' with { type: 'json' };

const TOTAL = 11;
const CAP = 2000;

/** AUT-1303: `total` documents, served page by page like the API does. */
async function mockReadiness(page: Page, requestedLimits: number[], total = TOTAL) {
  const entity = createMockLegalEntity({ id: 'le-1', name: 'Werkstatt GmbH' });
  await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([entity]) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/accounting-export-readiness'), (route) => {
    const url = new URL(route.request().url());
    const limit = Number(url.searchParams.get('limit') ?? 25);
    const current = Number(url.searchParams.get('page') ?? 1);
    requestedLimits.push(limit);
    const all = Array.from({ length: total }, (_, index) => ({
      id: `doc-${index + 1}`,
      kind: 'INVOICE',
      number: `RE-2026-${String(index + 1).padStart(4, '0')}`,
      date: '2026-11-10',
      site: null,
      status: 'EXPORTABLE',
      blockers: [],
      href: `/sales/invoices/doc-${index + 1}`,
    }));
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        legalEntityId: entity.id,
        dateFrom: url.searchParams.get('dateFrom'),
        dateTo: url.searchParams.get('dateTo'),
        periodClosed: true,
        lockDate: null,
        exportProfile: { configured: true, canGenerate: true },
        summary: { documentCount: total, exportableCount: total, blockedCount: 0, documentKinds: [], reasons: [] },
        tenantWideBlockers: [],
        data: all.slice((current - 1) * limit, current * limit),
        meta: { total, page: current, limit, pageCount: Math.ceil(total / limit) },
      }),
    });
  });
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) }),
  );
}

function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('requestfailed', (request) => errors.push(`requestfailed: ${request.url()}`));
  page.on('response', (response) => {
    if (response.status() >= 400 && response.url().includes('/api/')) errors.push(`${response.status()}: ${response.url()}`);
  });
  return errors;
}

async function downloadCsvLines(page: Page) {
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: deCommon.dataTable.exportCsv }).click();
  const download = await downloadPromise;
  const content = readFileSync((await download.path())!, 'utf8').replace(/^\uFEFF/, '');
  return content.split('\r\n').filter(Boolean);
}

test.describe('Accounting export readiness CSV (AUT-1303)', () => {
  test('WHEN the list has 2 pages (10 per page, 11 documents) and the user exports CSV THEN the file has all 11 documents', async ({ page }, testInfo) => {
    const limits: number[] = [];
    const errors = trackErrors(page);
    await mockReadiness(page, limits);
    await new AutoCorePage(page, deFinance.accountingExportReadiness.title).navigate(
      '/finance/accounting-export-readiness?pageSize=10',
    );
    await expect(page.getByText('RE-2026-0010')).toBeVisible();
    await expect(page.getByText('RE-2026-0011')).toHaveCount(0);

    const lines = await downloadCsvLines(page);

    expect(lines).toHaveLength(TOTAL + 1);
    expect(lines.at(-1)).toContain('RE-2026-0011');
    expect(limits).toContain(100);
    expect(errors).toEqual([]);
    await testInfo.attach('accounting-export-readiness-csv-all-pages-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN more than 2,000 documents match THEN the file and a toast say the export was limited', async ({ page }, testInfo) => {
    const limits: number[] = [];
    await mockReadiness(page, limits, CAP + 50);
    await new AutoCorePage(page, deFinance.accountingExportReadiness.title).navigate(
      '/finance/accounting-export-readiness?pageSize=10',
    );
    await expect(page.getByText('RE-2026-0010')).toBeVisible();

    const lines = await downloadCsvLines(page);
    const notice = deCommon.dataTable.exportCsvCapped.replace('{{max}}', '2.000');

    expect(lines).toHaveLength(CAP + 2);
    expect(lines.at(-1)).toContain(notice);
    const toast = page.locator('[data-sonner-toast][data-mounted="true"]').filter({ hasText: notice });
    await expect(toast).toBeVisible();
    await expect(toast).toBeInViewport({ ratio: 1 });
    await testInfo.attach('accounting-export-readiness-csv-capped-de', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    });
  });
});
