import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockLegalEntity, createMockListResponse } from './utils/mock-factories';
import deCommon from '../../../locales/de/common.json' with { type: 'json' };
import deFinance from '../../../locales/de/finance.json' with { type: 'json' };

const TOTAL = 11;

/** AUT-1303: 11 documents, served page by page like the API does. */
async function mockReadiness(page: Page, requestedLimits: number[]) {
  const entity = createMockLegalEntity({ id: 'le-1', name: 'Werkstatt GmbH' });
  await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([entity]) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/accounting-export-readiness'), (route) => {
    const url = new URL(route.request().url());
    const limit = Number(url.searchParams.get('limit') ?? 25);
    const current = Number(url.searchParams.get('page') ?? 1);
    requestedLimits.push(limit);
    const all = Array.from({ length: TOTAL }, (_, index) => ({
      id: `doc-${index + 1}`,
      kind: 'INVOICE',
      number: `RE-2026-${String(index + 1).padStart(4, '0')}`,
      date: '2026-12-10',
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
        dateFrom: '2026-12-01',
        dateTo: '2026-12-31',
        periodClosed: true,
        lockDate: null,
        exportProfile: { configured: true, canGenerate: true },
        summary: { documentCount: TOTAL, exportableCount: TOTAL, blockedCount: 0, documentKinds: [], reasons: [] },
        tenantWideBlockers: [],
        data: all.slice((current - 1) * limit, current * limit),
        meta: { total: TOTAL, page: current, limit, pageCount: Math.ceil(TOTAL / limit) },
      }),
    });
  });
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) }),
  );
}

test.describe('Accounting export readiness CSV (AUT-1303)', () => {
  test('WHEN the list has 2 pages (10 per page, 11 documents) and the user exports CSV THEN the file has all 11 documents', async ({ page }, testInfo) => {
    const limits: number[] = [];
    await mockReadiness(page, limits);
    await new AutoCorePage(page, deFinance.accountingExportReadiness.title).navigate(
      '/finance/accounting-export-readiness?pageSize=10',
    );
    await expect(page.getByText('RE-2026-0010')).toBeVisible();
    await expect(page.getByText('RE-2026-0011')).toHaveCount(0);

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: deCommon.dataTable.exportCsv }).click();
    const download = await downloadPromise;
    const content = readFileSync((await download.path())!, 'utf8').replace(/^\uFEFF/, '');
    const lines = content.split('\r\n').filter(Boolean);

    expect(lines).toHaveLength(TOTAL + 1);
    expect(content).toContain('RE-2026-0011');
    expect(limits).toContain(100);
    await testInfo.attach('accounting-export-readiness-csv-all-pages-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});
