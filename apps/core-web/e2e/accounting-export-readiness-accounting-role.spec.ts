import { test, expect, type Page } from '@playwright/test';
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
    await page.route(AutoCorePage.apiRouteMatcher(/\/api\/finance\/accounting-export-readiness.*/), (route) =>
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

  async function openWithRoutes(page: Page) {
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
    await page.route(AutoCorePage.apiRouteMatcher(/\/api\/finance\/accounting-export-readiness.*/), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(READINESS) }),
    );
    // The document the user opens: the invoice screen itself is out of scope, it only has to load without errors.
    await page.route(AutoCorePage.apiRouteMatcher(/\/api\/sales\/invoices\/.*/), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'inv-1', number: 'RE-2026-0001', lines: [] }) }),
    );
    return { consoleErrors, failedResponses };
  }

  test('filters survive opening a document and browser back, and reload (AUT-1291)', async ({ page }, testInfo) => {
    const { consoleErrors, failedResponses } = await openWithRoutes(page);

    await page.goto('/finance/accounting-export-readiness?dateFrom=2026-12-01&dateTo=2026-12-31&reason=UNSUPPORTED_EXPORT_TAX_MODE&documentKind=INVOICE');
    await expect(page.getByText('RE-2026-0001')).toBeVisible();
    await expect(page.locator('#readiness-from')).toHaveValue('01.12.2026');

    await page.getByText('RE-2026-0001').click();
    await expect(page).toHaveURL(/\/sales\/invoices\/inv-1/);
    await page.goBack();

    await expect(page.getByText('RE-2026-0001')).toBeVisible();
    await expect(page.locator('#readiness-from')).toHaveValue('01.12.2026');
    await expect(page.locator('#readiness-to')).toHaveValue('31.12.2026');
    await expect(page.locator('#readiness-reason')).toContainText('Nicht unterstützter Steuermodus');
    await expect(page).toHaveURL(/reason=UNSUPPORTED_EXPORT_TAX_MODE/);
    await testInfo.attach('accounting-export-readiness-filters-after-back-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.reload();
    await expect(page.getByText('RE-2026-0001')).toBeVisible();
    await expect(page.locator('#readiness-from')).toHaveValue('01.12.2026');
    await expect(page.locator('#readiness-to')).toHaveValue('31.12.2026');
    await expect(page.locator('#readiness-reason')).toContainText('Nicht unterstützter Steuermodus');
    await expect(page.locator('#readiness-kind')).toContainText('Rechnung');
    await testInfo.attach('accounting-export-readiness-filters-after-reload-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    expect(failedResponses, 'failed API responses').toEqual([]);
    expect(consoleErrors, 'console errors').toEqual([]);
  });

  test('invalid URL values fall back to the defaults without an error (AUT-1291)', async ({ page }, testInfo) => {
    const { consoleErrors, failedResponses } = await openWithRoutes(page);

    await page.goto('/finance/accounting-export-readiness?dateFrom=2026-13-45&dateTo=nonsense&reason=NOPE&documentKind=NOPE&legalEntityId=unknown');
    await expect(page.getByText('RE-2026-0001')).toBeVisible();
    await expect(page.locator('#readiness-reason')).toContainText('Alle Gründe');
    await expect(page.locator('#readiness-kind')).toContainText('Alle Arten');
    await expect(page.locator('#readiness-entity')).toContainText('Werkstatt GmbH');
    await expect(page.locator('#readiness-from')).toHaveValue(/^01\.\d{2}\.\d{4}$/);
    await expect(page.getByText('Export-Bereitschaft konnte nicht geladen werden')).toHaveCount(0);
    await testInfo.attach('accounting-export-readiness-invalid-url-defaults-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    expect(failedResponses, 'failed API responses').toEqual([]);
    expect(consoleErrors, 'console errors').toEqual([]);
  });
});
