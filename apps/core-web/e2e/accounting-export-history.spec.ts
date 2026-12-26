import { test, expect, type Page } from './fixtures/test';
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants';
import { AutoCorePage } from './pom/AutoCorePage';
import { mockAccountingReadinessPage } from './utils/accounting-readiness-mock';
import { createMockAccountingExportRun, createMockFinanceSettings, createMockListResponse } from './utils/mock-factories';
import { expectNoPageScroll } from './utils/phone-layout';
import deSettings from '../../../locales/de/settings.json' with { type: 'json' };
import enSettings from '../../../locales/en/settings.json' with { type: 'json' };

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

const RUN = createMockAccountingExportRun({
  legalEntityId: 'le-1',
  dateFrom: '2026-11-01',
  dateTo: '2026-11-30',
  filename: 'RZL_Default-Workshop_2026-11_0001.csv',
  createdByUserId: 'f35f630d-f641-4f8d-8505-529fcae542ac',
  createdByName: 'Anna Berger',
  profileCode: 'ACP-RZL-AT-EUR-1',
});

const DETAIL = {
  ...RUN,
  profileSnapshot: {},
  documentManifest: [],
  siteIds: [],
  leftOutDocuments: [],
  documents: [
    { id: 'inv-1', kind: 'INVOICE', number: 'RE-2026-0101', date: '2026-11-04', grossTotal: '1200.00' },
    { id: 'cr-1', kind: 'CREDIT_NOTE', number: 'GS-2026-0007', date: '2026-11-09', grossTotal: '-200.00' },
  ],
  grossTotal: '1000.00',
};

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

async function openHistory(page: Page, language: 'de' | 'en') {
  const errors = await mockAccountingReadinessPage(page);
  await page.addInitScript(([key, value]) => window.localStorage.setItem(key, value), [
    UI_LANGUAGE_STORAGE_KEY,
    language,
  ] as const);
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), (route) =>
    route.fulfill(json(createMockFinanceSettings({ lock_date: null }))),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/accounting-exports'), (route) => {
    const search = new URL(route.request().url()).searchParams.get('search')?.toLowerCase() ?? '';
    return route.fulfill(json(createMockListResponse(RUN.filename.toLowerCase().includes(search) ? [RUN] : [])));
  });
  await page.route(AutoCorePage.apiRouteMatcher(`/api/finance/accounting-exports/${RUN.id}`), (route) =>
    route.fulfill(json(DETAIL)),
  );
  await page.goto('/settings/finance?subtab=accounting-export');
  return errors;
}

test.describe('Accounting export history as ACCOUNTING (AUT-2893)', () => {
  for (const language of ['de', 'en'] as const) {
    for (const width of [1280, 375]) {
      test(`WHEN ACCOUNTING opens the history and a run (${language}, ${width}px) THEN file name, creator name, profile, documents and sum show and no id in the list`, async ({ page }, testInfo) => {
        const copy = (language === 'de' ? deSettings : enSettings).accountingExport;
        await page.setViewportSize({ width, height: 900 });
        const { consoleErrors, failedResponses } = await openHistory(page, language);

        const fileName = page.getByText(RUN.filename);
        await expect(fileName).toBeVisible();
        const history = page.locator('[data-table-row="true"], tbody tr').filter({ hasText: RUN.filename });
        await expect(history).toContainText('Anna Berger');
        await expect(page.getByRole('main')).not.toContainText(UUID);
        await expect(page.getByRole('main')).not.toContainText(RUN.sha256.slice(0, 10));
        await expectNoPageScroll(page);
        await fileName.scrollIntoViewIfNeeded();
        await testInfo.attach(`aut-2893-history-${language}-${width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        });

        await fileName.click();
        const sheet = page.getByRole('dialog');
        await expect(sheet.getByText(RUN.filename)).toBeVisible();
        await expect(sheet.getByText(copy.detail.profile).locator('..')).toContainText('RZL');
        await expect(sheet.getByText('Anna Berger')).toBeVisible();
        await expect(sheet.getByText(copy.detail.total).locator('..')).toContainText(/1[.,]000[.,]00/);
        await expect(sheet.getByText('RE-2026-0101')).toBeVisible();
        await expect(sheet.getByText('GS-2026-0007')).toBeVisible();
        await expect(sheet).not.toContainText(RUN.createdByUserId!);
        await testInfo.attach(`aut-2893-run-detail-${language}-${width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        });
        expect(failedResponses, 'failed API responses').toEqual([]);
        expect(consoleErrors, 'console errors').toEqual([]);
      });
    }
  }

  test('WHEN ACCOUNTING searches the file name THEN the run stays, and another name gives the empty state', async ({ page }, testInfo) => {
    const { consoleErrors, failedResponses } = await openHistory(page, 'de');
    const search = page.getByPlaceholder(deSettings.accountingExport.history.searchPlaceholder);

    await search.fill('2026-11_0001');
    await expect(page.getByText(RUN.filename)).toBeVisible();
    await testInfo.attach('aut-2893-search-file-name-de-1280', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });

    await search.fill('DATEV_2025');
    await expect(page.getByText(deSettings.accountingExport.history.empty)).toBeVisible();
    await expect(page.getByText(RUN.filename)).toHaveCount(0);
    await testInfo.attach('aut-2893-search-empty-de-1280', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
    expect(failedResponses, 'failed API responses').toEqual([]);
    expect(consoleErrors, 'console errors').toEqual([]);
  });

  test('WHEN ACCOUNTING takes a run back THEN the dialog asks for the reason at 375px', async ({ page }, testInfo) => {
    const copy = deSettings.accountingExport.withdraw;
    await page.setViewportSize({ width: 375, height: 812 });
    const { consoleErrors, failedResponses } = await openHistory(page, 'de');

    await page.getByText(RUN.filename).click();
    await page.getByRole('button', { name: copy.action }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog.getByText(copy.reasonMissing)).toBeVisible();
    const confirm = dialog.getByRole('button', { name: copy.confirm, exact: true });
    await expect(confirm).toBeDisabled();
    await expect.poll(async () => Math.round((await confirm.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44);
    await expectNoPageScroll(page);
    await testInfo.attach('aut-4672-withdraw-dialog-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(failedResponses, 'failed API responses').toEqual([]);
    expect(consoleErrors, 'console errors').toEqual([]);
  });
});
