import { test, expect } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { mockAccountingReadinessPage } from './utils/accounting-readiness-mock';
import { createMockFinanceSettings, createMockListResponse } from './utils/mock-factories';
import deSettings from '../../../locales/de/settings.json' with { type: 'json' };
import deFinance from '../../../locales/de/finance.json' with { type: 'json' };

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
  overlaps: [],
  canGenerate: true,
};

test.describe('Accounting export in the UI as ACCOUNTING (AUT-2297)', () => {
  test('ACCOUNTING: "Export erstellen" opens the export with entity and period and starts the preview, then back to readiness', async ({ page }, testInfo) => {
    const { consoleErrors, failedResponses } = await mockAccountingReadinessPage(page);
    let previewBody: { legalEntityId?: string; dateFrom?: string; dateTo?: string } | null = null;
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockFinanceSettings({ lock_date: null })) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/accounting-exports'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/accounting-exports/preview'), (route) => {
      previewBody = route.request().postDataJSON();
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(PREVIEW) });
    });

    await page.goto('/finance/accounting-export-readiness?legalEntityId=le-1&dateFrom=2026-11-01&dateTo=2026-11-30');
    await page.getByRole('link', { name: deFinance.actions.createExport }).click();

    await expect(page.getByRole('tab', { name: deSettings.finance.subTabs.accountingExport })).toBeVisible();
    await expect(page.locator('#export-date-from')).toBeVisible();
    await expect(page.getByText(deSettings.accountingExport.preview.title)).toBeVisible();
    await expect.poll(() => previewBody).toMatchObject({ legalEntityId: 'le-1', dateFrom: '2026-11-01', dateTo: '2026-11-30' });
    await expect(page.getByRole('button', { name: deSettings.accountingExport.actions.generate })).toBeEnabled();
    await testInfo.attach('aut-2297-accounting-export-preview-de', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });

    await page.getByRole('link', { name: deSettings.accountingExport.actions.backToReadiness }).click();
    await expect(page).toHaveURL(/\/finance\/accounting-export-readiness\?.*dateFrom=2026-11-01/);

    expect(failedResponses, 'failed API responses').toEqual([]);
    expect(consoleErrors, 'console errors').toEqual([]);
  });
});
