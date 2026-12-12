import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { mockAccountingExportReadiness } from './utils/accounting-export-readiness-mocks';
import { trackErrors } from './utils/track-errors';

// Documents exist only in the current month, so the default (previous month) period is empty.
const today = new Date();
const isoToday = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
const DOCUMENTS = [{ id: 'inv-1', number: 'RE-2026-0001', date: isoToday }];

/** Session, entity and side routes from the shared mock; the list itself is served by period and search like the API. */
async function mockPeriodList(page: Page) {
  await mockAccountingExportReadiness(page, { documents: [], session: { role: 'ACCOUNTING' } });
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/accounting-export-readiness'), (route) => {
    const params = new URL(route.request().url()).searchParams;
    const from = params.get('dateFrom') ?? '';
    const to = params.get('dateTo') ?? '';
    const search = (params.get('search') ?? '').toLowerCase();
    const rows = DOCUMENTS.filter((doc) => doc.date >= from && doc.date <= to && (!search || doc.number.toLowerCase().includes(search))).map(
      (doc) => ({
        ...doc,
        kind: 'INVOICE',
        site: null,
        partyName: null,
        grossTotal: null,
        status: 'EXPORTABLE',
        blockers: [],
        href: `/sales/invoices/${doc.id}`,
      }),
    );
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        legalEntityId: 'le-1',
        dateFrom: from,
        dateTo: to,
        periodClosed: true,
        lockDate: null,
        exportProfile: { configured: true, canGenerate: true, gaps: [] },
        summary: { documentCount: rows.length, exportableCount: rows.length, blockedCount: 0, exportableGross: '0.00', blockedGross: '0.00', documentKinds: [], reasons: [] },
        tenantWideBlockers: [],
        data: rows,
        meta: { total: rows.length, page: 1, limit: 25, pageCount: 1 },
      }),
    });
  });
}

const VIEWPORTS = [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
];

test.describe('Accounting export readiness empty states (AUT-1306)', () => {
  for (const { width, height } of VIEWPORTS) {
    test(`${width}px: empty previous month without filters offers the current month`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await page.setViewportSize({ width, height });
      await mockPeriodList(page);
      await page.goto('/finance/accounting-export-readiness');

      const empty = page.getByRole('cell', { name: /Im Zeitraum \d{2}\.\d{2}\.\d{4}–\d{2}\.\d{2}\.\d{4} gibt es keine Belege\./ });
      await expect(empty).toBeVisible();
      await expect(page.getByText('Keine Belege entsprechen diesen Filtern.')).toHaveCount(0);
      await testInfo.attach(`accounting-export-readiness-empty-period-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });

      const action = empty.getByRole('button', { name: 'Aktueller Monat' });
      expect((await action.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await action.click();
      await expect(page.getByText('RE-2026-0001')).toBeVisible();
      expect(errors, 'console, page and network errors').toEqual([]);
    });
  }

  test('375px: empty because of a search offers Filter zurücksetzen', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await mockPeriodList(page);
    await page.goto(`/finance/accounting-export-readiness?dateFrom=${isoToday.slice(0, 8)}01&dateTo=${isoToday}&search=ZZZ`);

    await expect(page.getByText('Keine Belege entsprechen diesen Filtern.')).toBeVisible();
    const reset = page.getByRole('button', { name: 'Filter zurücksetzen' });
    await expect(reset).toBeVisible();
    await testInfo.attach('accounting-export-readiness-empty-filtered-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
    expect((await reset.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await reset.click();
    await expect(page.getByText('RE-2026-0001')).toBeVisible();
    expect(errors, 'console, page and network errors').toEqual([]);
  });
});
