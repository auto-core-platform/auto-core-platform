import { test, expect, type Page, type Route, type Request } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';
import { createMockLegalEntity } from './utils/mock-factories';

const ENTITY = createMockLegalEntity({ id: 'legal-entity-de', name: 'Werkstatt GmbH', country_iso: 'DE' });

const READINESS = {
  legalEntityId: ENTITY.id,
  dateFrom: '2026-12-01',
  dateTo: '2026-12-31',
  periodClosed: true,
  lockDate: '2026-12-31',
  exportProfile: { configured: true, canGenerate: true },
  summary: { documentCount: 2, exportableCount: 1, blockedCount: 1, documentKinds: [], reasons: [] },
  tenantWideBlockers: [],
  data: [
    { id: 'inv-1', kind: 'INVOICE', number: 'RE-2026-0001', date: '2026-12-02', site: null, status: 'EXPORTABLE', blockers: [], href: '/sales/invoices/inv-1' },
    { id: 'inv-2', kind: 'INVOICE', number: 'RE-2026-0002', date: '2026-12-03', site: null, status: 'EXPORTABLE', blockers: [], href: '/sales/invoices/inv-2' },
  ],
  meta: { total: 2, page: 1, limit: 25, pageCount: 1 },
};

async function mockAccountingSession(page: Page, readinessRoute: (route: Route, request: Request) => Promise<void>) {
  await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'ACCOUNTING'));
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        userId: 'user-acct',
        email: 'acct@example.com',
        tenantId: 'tenant-1',
        activeRole: 'ACCOUNTING',
        activeSiteId: 'site-1',
        defaultLocale: 'de',
        preferredLocale: null,
        customFieldsEnabled: false,
        memberships: [{ tenantId: 'tenant-1', tenantName: 'Test', role: 'ACCOUNTING' }],
      }),
    }),
  );
  await ensureDefaultScopeContextHandshake(page);
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([ENTITY]) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/finance\/accounting-export-readiness.*/), (route, request) =>
    readinessRoute(route, request),
  );
}

test.describe('Accounting export readiness as ACCOUNTING (AUT-1289)', () => {
  test('ACCOUNTING opens the page, sees the legal entity and documents, with no console or network errors', async ({ page }, testInfo) => {
    const consoleErrors: string[] = [];
    const failedResponses: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    page.on('response', (response) => {
      if (response.url().includes('/api/') && response.status() >= 400) {
        failedResponses.push(`${response.status()} ${response.url()}`);
      }
    });

    await mockAccountingSession(page, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(READINESS) }),
    );

    await page.goto('/finance/accounting-export-readiness');
    await page.waitForLoadState('networkidle');

    await expect(page.getByRole('heading', { level: 1, name: 'Buchhaltungsexport-Bereitschaft' })).toBeVisible();
    await expect(page.getByText('Werkstatt GmbH').first()).toBeVisible();
    await expect(page.getByText('RE-2026-0001')).toBeVisible();
    await expect(page.getByText('RE-2026-0002')).toBeVisible();

    expect(failedResponses, 'failed API responses').toEqual([]);
    expect(consoleErrors, 'console errors').toEqual([]);

    await testInfo.attach('accounting-export-readiness-accounting-role-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('AUT-1292: a Bis before Von marks the field and sends no request; a cross-year period names the fiscal year', async ({ page }, testInfo) => {
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error' && !message.text().includes('status of 422')) consoleErrors.push(message.text());
    });
    const requested: string[] = [];
    // Fiscal year starts in July: the mock answers like the real API for a period over that boundary.
    const fiscalYear = (iso: string) => Number(iso.slice(0, 4)) - (Number(iso.slice(5, 7)) < 7 ? 1 : 0);
    await mockAccountingSession(page, (route, request) => {
      const url = new URL(request.url());
      const dateFrom = url.searchParams.get('dateFrom') ?? '';
      const dateTo = url.searchParams.get('dateTo') ?? '';
      requested.push(`${dateFrom}..${dateTo}`);
      if (fiscalYear(dateFrom) !== fiscalYear(dateTo)) {
        return route.fulfill({
          status: 422,
          contentType: 'application/json',
          body: JSON.stringify({
            code: 'EXPORT_RANGE_CROSSES_FISCAL_YEAR',
            message: 'Export range must stay within one fiscal year.',
            fiscalYearStartMonth: '7',
          }),
        });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(READINESS) });
    });
    await page.goto('/finance/accounting-export-readiness');
    await expect(page.getByText('RE-2026-0001')).toBeVisible();

    const from = page.getByLabel('Von', { exact: true });
    const to = page.getByLabel('Bis', { exact: true });
    await from.fill('01.07.2026');
    await to.fill('31.07.2026');
    await expect(page.getByText('RE-2026-0001')).toBeVisible();

    // Von moves behind Bis: Bis follows to the month end.
    await from.fill('01.08.2026');
    await expect(to).toHaveValue('31.08.2026');
    await testInfo.attach('accounting-export-readiness-bis-follows-month-end-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    // Bis typed before Von: field hint, no request, list stays.
    const before = requested.length;
    await to.fill('31.07.2026');
    await expect(page.getByText('Bis liegt vor Von.')).toBeVisible();
    await expect(to).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByText('RE-2026-0001')).toBeVisible();
    expect(requested.slice(before).filter((range) => range.endsWith('2026-07-31'))).toEqual([]);
    await testInfo.attach('accounting-export-readiness-bis-before-von-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await to.fill('31.07.2027');
    await expect(page.getByText('Der Zeitraum muss innerhalb eines Geschäftsjahres liegen (Beginn: Juli).')).toBeVisible();
    expect(consoleErrors, 'console errors').toEqual([]);
    await testInfo.attach('accounting-export-readiness-cross-fiscal-year-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});
