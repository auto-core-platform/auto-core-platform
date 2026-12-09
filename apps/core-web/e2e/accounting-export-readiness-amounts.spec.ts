import { test, expect } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { mockAccountingExportReadiness } from './utils/accounting-export-readiness-mocks';
import deFinance from '../../../locales/de/finance.json' with { type: 'json' };
import { trackErrors } from './utils/track-errors';

const DOCS = [
  { id: 'doc-1', number: 'RE-2026-0001', partyName: 'Gewaehrleistung GmbH', grossTotal: '18900.00', status: 'BLOCKED' as const },
  { id: 'doc-5', number: 'RE-2026-0005', partyName: 'Erika Mustermann', grossTotal: '50.00', status: 'BLOCKED' as const },
  { id: 'doc-6', number: 'RE-2026-0006', partyName: null, grossTotal: '1250.50', status: 'EXPORTABLE' as const },
];

test.describe('Accounting export readiness amounts (AUT-1299)', () => {
  test('WHEN documents are blocked THEN customer, gross and the gross sums show, and searching a customer finds the document', async ({ page }, testInfo) => {
    const requests: URLSearchParams[] = [];
    const errors = trackErrors(page);
    await mockAccountingExportReadiness(page, { documents: DOCS, onRequest: (params) => requests.push(params) });
    await new AutoCorePage(page, deFinance.accountingExportReadiness.title).navigate(
      '/finance/accounting-export-readiness',
    );

    await expect(page.getByText('Gewaehrleistung GmbH')).toBeVisible();
    await expect(page.getByText(/18\.900,00/).first()).toBeVisible();
    await expect(page.getByRole('region', { name: deFinance.accountingExportReadiness.summaryRegion })).toContainText(
      /18\.950,00/,
    );
    await testInfo.attach('readiness-customer-gross-sums-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.getByRole('searchbox').or(page.getByPlaceholder(deFinance.accountingExportReadiness.searchPlaceholder)).first().fill('gewaehrleistung');
    await expect(page.getByText('Erika Mustermann')).toHaveCount(0);
    await expect(page.getByText('Gewaehrleistung GmbH')).toBeVisible();
    expect(requests.some((params) => params.get('search') === 'gewaehrleistung')).toBe(true);
    expect(errors).toEqual([]);
    await testInfo.attach('readiness-search-customer-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN the gross header is clicked THEN the list is requested sorted by gross', async ({ page }, testInfo) => {
    const requests: URLSearchParams[] = [];
    await mockAccountingExportReadiness(page, { documents: DOCS, onRequest: (params) => requests.push(params) });
    await new AutoCorePage(page, deFinance.accountingExportReadiness.title).navigate(
      '/finance/accounting-export-readiness',
    );
    await page
      .getByRole('button', { name: new RegExp(`^${deFinance.accountingExportReadiness.grossColumn}$`) })
      .click();
    await expect.poll(() => requests.some((params) => params.get('sortField') === 'gross')).toBe(true);
    await testInfo.attach('readiness-sorted-by-gross-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN opened at 375px THEN the cards show the gross sums without horizontal page scroll', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await mockAccountingExportReadiness(page, { documents: DOCS });
    await new AutoCorePage(page, deFinance.accountingExportReadiness.title).navigate(
      '/finance/accounting-export-readiness',
    );
    const blockedCard = page.getByText(/18\.950,00/);
    await blockedCard.scrollIntoViewIfNeeded();
    await expect(blockedCard).toBeInViewport();
    await expect(page.getByText(/1\.250,50/).first()).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow).toBe(false);
    await testInfo.attach('readiness-gross-sums-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});
