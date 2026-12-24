import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { mockAccountingExportReadiness } from './utils/accounting-export-readiness-mocks';
import deCommon from '../../../locales/de/common.json' with { type: 'json' };
import deFinance from '../../../locales/de/finance.json' with { type: 'json' };
import { trackErrors } from './utils/track-errors';

const TOTAL = 11;

/** AUT-1303: `total` documents, served page by page like the API does. */
async function mockReadiness(page: Page, requestedLimits: number[], total = TOTAL) {
  await mockAccountingExportReadiness(page, {
    documents: Array.from({ length: total }, (_, index) => ({
      id: `doc-${index + 1}`,
      number: `RE-2026-${String(index + 1).padStart(4, '0')}`,
    })),
    onRequest: (params) => requestedLimits.push(Number(params.get('limit') ?? 25)),
  });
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
    expect(lines[0]).not.toContain('dataTableColumn.');
    expect(limits).toContain(100);
    expect(errors).toEqual([]);
    await testInfo.attach('accounting-export-readiness-csv-all-pages-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN the user exports CSV THEN the file name has the legal entity and the period', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockReadiness(page, []);
    await new AutoCorePage(page, deFinance.accountingExportReadiness.title).navigate(
      '/finance/accounting-export-readiness?dateFrom=2026-11-01&dateTo=2026-11-30',
    );
    await expect(page.getByText('RE-2026-0001')).toBeVisible();

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: deCommon.dataTable.exportCsv }).click();
    const download = await downloadPromise;

    expect(download.suggestedFilename()).toBe('exportbereitschaft_werkstatt-gmbh_2026-11-01_2026-11-30.csv');
    expect(errors).toEqual([]);
    await testInfo.attach('accounting-export-readiness-csv-file-name-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('AUT-1305: WHEN the user exports CSV THEN the date column is DD.MM.YYYY, not the displayed "10. Nov. 2026"', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockReadiness(page, [], 2);
    await new AutoCorePage(page, deFinance.accountingExportReadiness.title).navigate('/finance/accounting-export-readiness');
    await expect(page.getByText('RE-2026-0002')).toBeVisible();

    const lines = await downloadCsvLines(page);

    const dateColumn = lines[0]!.split(';').indexOf(deFinance.columns.date);
    expect(dateColumn).toBeGreaterThanOrEqual(0);
    expect(lines[1]!.split(';')[dateColumn]).toBe('10.11.2026');
    expect(lines.join('\n')).not.toContain('Nov.');
    expect(errors).toEqual([]);
    await testInfo.attach('accounting-export-readiness-csv-date-numeric-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('AUT-1297: WHEN a document is blocked by the country reason and the user exports CSV THEN the reasons cell has the neutral label', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockAccountingExportReadiness(page, {
      documents: [
        { id: 'doc-1', number: 'RE-2026-0001', status: 'BLOCKED', blockerCode: 'UNSUPPORTED_EXPORT_COUNTRY' },
      ],
    });
    await new AutoCorePage(page, deFinance.accountingExportReadiness.title).navigate('/finance/accounting-export-readiness');
    const label = deFinance.accountingExportReadiness.blockers.UNSUPPORTED_EXPORT_COUNTRY;
    await expect(page.getByRole('row', { name: /RE-2026-0001/ }).getByText(label)).toBeVisible();

    const lines = await downloadCsvLines(page);

    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(label);
    expect(lines.join('\n')).not.toContain('außerhalb DE');
    expect(errors).toEqual([]);
    await testInfo.attach('accounting-export-readiness-csv-country-reason-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('AUT-1516: WHEN a blocked document is exported as CSV THEN the reasons cell has the reason only, without "Was tun?" hint and link text', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockAccountingExportReadiness(page, {
      documents: [
        { id: 'doc-1', number: 'RE-2026-0001', status: 'BLOCKED', blockerCode: 'UNSUPPORTED_EXPORT_COUNTRY' },
      ],
    });
    await new AutoCorePage(page, deFinance.accountingExportReadiness.title).navigate('/finance/accounting-export-readiness');
    const label = deFinance.accountingExportReadiness.blockers.UNSUPPORTED_EXPORT_COUNTRY;
    await expect(page.getByRole('row', { name: /RE-2026-0001/ }).getByText(label)).toBeVisible();

    const lines = await downloadCsvLines(page);

    expect(lines[1]).toContain(`;${label};`);
    expect(lines[1]).not.toContain(deFinance.accountingExportReadiness.whatToDoLabel);
    expect(errors).toEqual([]);
    await testInfo.attach('accounting-export-readiness-csv-reason-only-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('AUT-2298: WHEN the list has 2 pages and the user exports CSV THEN the header equals the one of a single-page export, without i18n keys', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockReadiness(page, [], 2);
    const route = new AutoCorePage(page, deFinance.accountingExportReadiness.title);
    await route.navigate('/finance/accounting-export-readiness');
    await expect(page.getByText('RE-2026-0002')).toBeVisible();
    const singlePageHeader = (await downloadCsvLines(page))[0];

    await mockReadiness(page, [], TOTAL);
    await route.navigate('/finance/accounting-export-readiness?pageSize=10');
    await expect(page.getByText('RE-2026-0010')).toBeVisible();
    const allPagesHeader = (await downloadCsvLines(page))[0];

    expect(allPagesHeader).toBe(singlePageHeader);
    expect(allPagesHeader).not.toContain('dataTableColumn.');
    expect(errors).toEqual([]);
    await testInfo.attach('accounting-export-readiness-csv-header-all-pages-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('AUT-2897: WHEN amounts are exported THEN gross is a plain decimal Excel (de) can sum and text stays formula-safe', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockAccountingExportReadiness(page, {
      documents: [
        { id: 'doc-1', number: 'RE-2026-0001', grossTotal: '2734.08', partyName: '=SUMME(A1)' },
        { id: 'doc-2', number: 'GS-2026-0002', grossTotal: '-763.20', partyName: '-Teile GmbH' },
        { id: 'doc-3', number: 'RE-2026-0003', grossTotal: null },
      ],
    });
    await new AutoCorePage(page, deFinance.accountingExportReadiness.title).navigate('/finance/accounting-export-readiness');
    await expect(page.getByText('GS-2026-0002')).toBeVisible();

    const [header, ...lines] = (await downloadCsvLines(page)).map((line) => line.split(';'));

    const gross = header!.indexOf(deFinance.accountingExportReadiness.grossColumn);
    const currency = header!.indexOf(deFinance.legacyOpenItems.csv.currency);
    const party = header!.indexOf(deFinance.accountingExportReadiness.partyColumn);
    expect(Math.min(gross, currency, party)).toBeGreaterThanOrEqual(0);
    expect(lines.map((cells) => cells[gross])).toEqual(['2734,08', '-763,20', '']);
    for (const cells of lines.slice(0, 2)) expect(cells[gross]).toMatch(/^-?\d+,\d{2}$/);
    expect(lines.map((cells) => cells[currency])).toEqual(['EUR', 'EUR', '']);
    expect(lines.slice(0, 2).map((cells) => cells[party])).toEqual(["'=SUMME(A1)", "'-Teile GmbH"]);
    expect(errors).toEqual([]);
    await testInfo.attach('accounting-export-readiness-csv-amounts-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});
