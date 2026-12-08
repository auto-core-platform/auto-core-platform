import { test, expect } from '@playwright/test';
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
    { id: 'inv-1', kind: 'INVOICE', number: 'RE-2026-0001', date: '2026-12-02', site: null, status: 'BLOCKED', blockers: [{ code: 'LEGACY_DOCUMENT_UNSUPPORTED', message: 'x', documentId: 'inv-1', documentKind: 'INVOICE', documentNumber: 'RE-2026-0001' }], href: '/sales/invoices/inv-1' },
    { id: 'inv-2', kind: 'INVOICE', number: 'RE-2026-0002', date: '2026-12-03', site: null, status: 'EXPORTABLE', blockers: [], href: '/sales/invoices/inv-2' },
  ],
  meta: { total: 2, page: 1, limit: 25, pageCount: 1 },
};

test.describe('Accounting export readiness on a phone (AUT-1301)', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true });

  test('cards show number, type, date, status and reasons; KPIs use two rows; no overflow or errors', async ({ page }, testInfo) => {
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

    const card = page.locator('[data-table-list] li', { hasText: 'RE-2026-0001' });
    await expect(card).toBeVisible();
    await expect(card).toContainText('Rechnung');
    await expect(card).toContainText('Blockiert');
    await expect(card).toContainText('Älterer Beleg (nicht exportierbar)');
    await expect(card).toContainText(/02\. Dez\. 2026/);

    const tops = await page
      .getByRole('region', { name: 'Zusammenfassung Bereitschaft' })
      .locator(':scope > *')
      .evaluateAll((els) => new Set(els.map((el) => Math.round(el.getBoundingClientRect().top))).size);
    expect(tops, 'KPI rows').toBeLessThanOrEqual(2);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, 'horizontal overflow').toBeLessThanOrEqual(0);
    expect(failedResponses, 'failed API responses').toEqual([]);
    expect(consoleErrors, 'console errors').toEqual([]);

    await testInfo.attach('accounting-export-readiness-phone-cards-de-390', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});
