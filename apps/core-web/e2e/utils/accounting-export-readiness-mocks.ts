import type { Page } from '@playwright/test';
import { AutoCorePage } from '../pom/AutoCorePage';
import { ensureDefaultScopeContextHandshake } from './scope-context-handshake';
import { createMockLegalEntity } from './mock-factories';

export const READINESS_ENTITY = createMockLegalEntity({ id: 'legal-entity-de', name: 'Werkstatt GmbH', country_iso: 'DE' });

export const READINESS_RESPONSE = {
  legalEntityId: READINESS_ENTITY.id,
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

/** Signs in as ACCOUNTING and mocks the legal entity and readiness APIs for `/finance/accounting-export-readiness`. */
export async function mockAccountingReadinessPage(
  page: Page,
  { locale = 'de', entity = READINESS_ENTITY, readiness = READINESS_RESPONSE }: { locale?: string; entity?: typeof READINESS_ENTITY; readiness?: unknown } = {},
) {
  await page.addInitScript((lang) => {
    window.localStorage.setItem('e2e-active-role', 'ACCOUNTING');
    if (lang !== 'de') window.localStorage.setItem('acp:ui-language', lang);
  }, locale);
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
        defaultLocale: locale,
        preferredLocale: locale === 'de' ? null : locale,
        customFieldsEnabled: false,
        memberships: [{ tenantId: 'tenant-1', tenantName: 'Test', role: 'ACCOUNTING' }],
      }),
    }),
  );
  await ensureDefaultScopeContextHandshake(page);
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([entity]) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/finance\/accounting-export-readiness.*/), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(readiness) }),
  );
}
