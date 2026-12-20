import { createHash } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { mockAccountingReadinessPage } from './utils/accounting-readiness-mock';
import { createMockFinanceSettings, createMockListResponse } from './utils/mock-factories';
import deSettings from '../../../locales/de/settings.json' with { type: 'json' };
import deFinance from '../../../locales/de/finance.json' with { type: 'json' };

const CSV = 'Konto;Betrag\n8400;100,00\n';
const SHA = createHash('sha256').update(CSV).digest('hex');
const FILENAME = 'export-2026-11.csv';

const PREVIEW = {
  legalEntityId: 'le-1',
  dateFrom: '2026-11-01',
  dateTo: '2026-11-30',
  profileVersion: 1,
  previewHash: 'hash-1',
  documentCount: 2,
  rowCount: 4,
  totals: [],
  blockers: [],
  leftOut: { documentCount: 0, grossTotal: '0.00', documents: [] },
  overlaps: [],
  canGenerate: true,
};

const CREATED = {
  id: 'export-1',
  legalEntityId: 'le-1',
  dateFrom: '2026-11-01',
  dateTo: '2026-11-30',
  filename: FILENAME,
  sha256: SHA,
  documentCount: 2,
  rowCount: 4,
  byteLength: CSV.length,
  leftOutCount: 0,
  leftOutGross: '0.00',
  createdAt: '2026-12-09T10:00:00.000Z',
  createdByUserId: 'user-acct',
};

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

test.describe('Accounting export in the UI as ACCOUNTING (AUT-2297)', () => {
  test('ACCOUNTING: Export erstellen → Vorschau → Erstellen → Herunterladen → zurück zur Bereitschaft', async ({ page }, testInfo) => {
    const { consoleErrors, failedResponses } = await mockAccountingReadinessPage(page);
    let previewBody: { legalEntityId?: string; dateFrom?: string; dateTo?: string } | null = null;
    let created = false;
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), (route) =>
      route.fulfill(json(createMockFinanceSettings({ lock_date: null }))),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/accounting-exports'), (route) => {
      if (route.request().method() === 'POST') {
        created = true;
        return route.fulfill(json(CREATED, 201));
      }
      return route.fulfill(json(createMockListResponse(created ? [CREATED] : [])));
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/accounting-exports/preview'), (route) => {
      previewBody = route.request().postDataJSON();
      return route.fulfill(json(PREVIEW));
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/accounting-exports/export-1/download'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/csv',
        headers: { 'content-disposition': `attachment; filename="${FILENAME}"`, 'x-checksum-sha256': SHA },
        body: CSV,
      }),
    );

    await page.goto('/finance/accounting-export-readiness?legalEntityId=le-1&dateFrom=2026-11-01&dateTo=2026-11-30');
    await page.getByRole('link', { name: deFinance.actions.openExportSettings }).click();

    await expect(page.getByRole('tab', { name: deSettings.finance.subTabs.accountingExport })).toBeVisible();
    await expect(page.locator('#export-date-from')).toBeVisible();
    await expect(page.getByText(deSettings.accountingExport.preview.title)).toBeVisible();
    await expect.poll(() => previewBody).toMatchObject({ legalEntityId: 'le-1', dateFrom: '2026-11-01', dateTo: '2026-11-30' });
    await expect(page.getByRole('button', { name: deSettings.accountingExport.actions.generate })).toBeEnabled();
    await testInfo.attach('aut-2297-accounting-export-preview-de', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });

    await page.getByRole('button', { name: deSettings.accountingExport.actions.generate }).click();
    await expect(page.getByText(deSettings.accountingExport.toast.generated)).toBeVisible();
    await expect(page.getByRole('button', { name: deSettings.accountingExport.actions.download, exact: true })).toBeVisible();
    await testInfo.attach('aut-2297-accounting-export-created-de', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: deSettings.accountingExport.actions.download, exact: true }).click();
    expect((await downloadPromise).suggestedFilename()).toBe(FILENAME);

    await page.getByRole('link', { name: deSettings.accountingExport.actions.backToReadiness }).click();
    await expect(page).toHaveURL(/\/finance\/accounting-export-readiness\?.*dateFrom=2026-11-01/);
    await expect(page.getByRole('heading', { level: 1, name: 'Buchhaltungsexport-Bereitschaft' })).toBeVisible();
    await expect(page.getByText('RE-2026-0001')).toBeVisible();
    await testInfo.attach('aut-2297-back-to-readiness-de', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });

    expect(failedResponses, 'failed API responses').toEqual([]);
    expect(consoleErrors, 'console errors').toEqual([]);
  });

  test('AUT-2879: WHEN a bill with a return line is in the period THEN Erstellen succeeds without error toast, console error or 5xx', async ({ page }, testInfo) => {
    const returnBill = {
      id: 'pi-return',
      number: 'ER-2879-RET',
      kind: 'PURCHASE_INVOICE',
      date: '2026-11-10',
      partyName: 'Teile GmbH',
      grossTotal: '-205.90',
      href: '/purchase-bills/pi-return',
    };
    const { consoleErrors, failedResponses } = await mockAccountingReadinessPage(page, [returnBill]);
    let created = false;
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), (route) =>
      route.fulfill(json(createMockFinanceSettings({ lock_date: null }))),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/accounting-exports'), (route) => {
      if (route.request().method() === 'POST') {
        created = true;
        return route.fulfill(json(CREATED, 201));
      }
      return route.fulfill(json(createMockListResponse(created ? [CREATED] : [])));
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/accounting-exports/preview'), (route) =>
      route.fulfill(json({ ...PREVIEW, documentCount: 1, rowCount: 2 })),
    );

    await page.goto('/finance/accounting-export-readiness?legalEntityId=le-1&dateFrom=2026-11-01&dateTo=2026-11-30');
    await page.getByRole('link', { name: deFinance.actions.openExportSettings }).click();
    await expect(page.getByRole('button', { name: deSettings.accountingExport.actions.generate })).toBeEnabled();
    await page.getByRole('button', { name: deSettings.accountingExport.actions.generate }).click();

    await expect(page.getByText(deSettings.accountingExport.toast.generated)).toBeVisible();
    await expect(page.getByText('Ein unerwarteter Fehler ist aufgetreten')).toHaveCount(0);
    await expect(page.getByRole('button', { name: deSettings.accountingExport.actions.download, exact: true })).toBeVisible();
    await testInfo.attach('aut-2879-return-bill-export-created-de', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });

    expect(failedResponses, 'failed API responses').toEqual([]);
    expect(consoleErrors, 'console errors').toEqual([]);
  });

  test('ACCOUNTING: profile gaps show no link to the profile form the role cannot open', async ({ page }, testInfo) => {
    const { consoleErrors, failedResponses } = await mockAccountingReadinessPage(page, undefined, {
      response: { exportProfile: { configured: true, canGenerate: false, gaps: [{ code: 'inactive' }] } },
    });

    await page.goto('/finance/accounting-export-readiness?legalEntityId=le-1&dateFrom=2026-11-01&dateTo=2026-11-30');

    await expect(page.getByText(deFinance.accountingExportReadiness.exportProfileDisabled)).toBeVisible();
    await expect(page.getByRole('link', { name: deFinance.accountingExportReadiness.profileGaps.editProfile })).toHaveCount(0);
    await expect(page.getByRole('link', { name: deFinance.accountingExportReadiness.actionSettings })).toHaveCount(0);
    await expect(page.getByRole('link', { name: deFinance.actions.openSettings })).toBeVisible();
    await testInfo.attach('aut-2297-accounting-no-profile-link-de', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });

    expect(failedResponses, 'failed API responses').toEqual([]);
    expect(consoleErrors, 'console errors').toEqual([]);
  });

  test('SALES without accounting_export rights: the export deep link shows only Fiskalsteuerung', async ({ page }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'SALES'));
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), (route) =>
      route.fulfill(json(createMockFinanceSettings({ lock_date: null }))),
    );

    await page.goto('/settings/finance?subtab=accounting-export&preview=1');

    await expect(page.getByRole('tab', { name: deSettings.finance.subTabs.fiscal })).toBeVisible();
    await expect(page.getByRole('tab', { name: deSettings.finance.subTabs.accountingExport })).toHaveCount(0);
    await expect(page.locator('#export-date-from')).toHaveCount(0);
    await testInfo.attach('aut-2297-sales-no-export-tab-de', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
  });
});
