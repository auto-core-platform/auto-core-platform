import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockLegalEntity, createMockListResponse } from './utils/mock-factories';
import deFinance from '../../../locales/de/finance.json' with { type: 'json' };
import { trackErrors } from './utils/track-errors';

const DOCS = [
  { id: 'doc-1', number: 'RE-2026-0001', partyName: 'Gewaehrleistung GmbH', grossTotal: '18900.00', status: 'BLOCKED' },
  { id: 'doc-5', number: 'RE-2026-0005', partyName: 'Erika Mustermann', grossTotal: '50.00', status: 'BLOCKED' },
  { id: 'doc-6', number: 'RE-2026-0006', partyName: null, grossTotal: '1250.50', status: 'EXPORTABLE' },
];

/** AUT-1299: serves the documents filtered by the search term and sorted by the requested field. */
async function mockReadiness(page: Page, requests: URLSearchParams[]) {
  const entity = createMockLegalEntity({ id: 'le-1', name: 'Werkstatt GmbH' });
  await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([entity]) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/accounting-export-readiness'), (route) => {
    const url = new URL(route.request().url());
    requests.push(url.searchParams);
    const term = (url.searchParams.get('search') ?? '').toLowerCase();
    const rows = DOCS.filter((doc) => !term || (doc.partyName ?? '').toLowerCase().includes(term))
      .sort((a, b) =>
        url.searchParams.get('sortField') === 'gross'
          ? (Number(a.grossTotal) - Number(b.grossTotal)) * (url.searchParams.get('sortDirection') === 'desc' ? -1 : 1)
          : 0,
      )
      .map((doc) => ({
        ...doc,
        kind: 'INVOICE',
        date: '2026-12-02',
        site: null,
        blockers: doc.status === 'BLOCKED' ? [{ code: 'CANCELLED_DOCUMENT', message: 'x' }] : [],
        href: `/sales/invoices/${doc.id}`,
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
        summary: {
          documentCount: 3,
          exportableCount: 1,
          blockedCount: 2,
          exportableGross: '1250.50',
          blockedGross: '18950.00',
          documentKinds: [],
          reasons: [],
        },
        tenantWideBlockers: [],
        data: rows,
        meta: { total: rows.length, page: 1, limit: 25, pageCount: 1 },
      }),
    });
  });
  for (const [path, body] of [
    ['/api/me/sites', '[]'],
    ['/api/saved-views', JSON.stringify({ data: [] })],
    ['/api/finance/settings', JSON.stringify(createMockListResponse([]))],
  ] as const) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body }),
    );
  }
}

test.describe('Accounting export readiness amounts (AUT-1299)', () => {
  test('WHEN documents are blocked THEN customer, gross and the gross sums show, and searching a customer finds the document', async ({ page }, testInfo) => {
    const requests: URLSearchParams[] = [];
    const errors = trackErrors(page);
    await mockReadiness(page, requests);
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
    await mockReadiness(page, requests);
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
    await mockReadiness(page, []);
    await new AutoCorePage(page, deFinance.accountingExportReadiness.title).navigate(
      '/finance/accounting-export-readiness',
    );
    await expect(page.getByText(/18\.950,00/)).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow).toBe(false);
    await testInfo.attach('readiness-gross-sums-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});
