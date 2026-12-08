import type { Page } from '@playwright/test';
import { AutoCorePage } from '../pom/AutoCorePage';
import { ensureDefaultScopeContextHandshake } from './scope-context-handshake';
import { createMockLegalEntity } from './mock-factories';

export const READINESS_ENTITY = createMockLegalEntity({
  id: 'legal-entity-de',
  name: 'Werkstatt GmbH',
  country_iso: 'DE',
});

type ReadinessDocument = {
  id: string;
  kind: 'INVOICE';
  number: string;
  date: string;
  site: null;
  status: 'EXPORTABLE' | 'BLOCKED';
  blockers: Array<{ code: string; message: string }>;
  href: string;
};

/** A readiness document; blocked as soon as it has blockers. */
export function makeReadinessDocument(
  id: string,
  number: string,
  blockerCodes: string[] = [],
): ReadinessDocument {
  return {
    id,
    kind: 'INVOICE',
    number,
    date: '2026-12-02',
    site: null,
    status: blockerCodes.length ? 'BLOCKED' : 'EXPORTABLE',
    blockers: blockerCodes.map((code) => ({ code, message: `internal ${code}` })),
    href: `/sales/invoices/${id}`,
  };
}

/** A readiness response whose summary is derived from the documents. */
export function makeReadiness(data: ReadinessDocument[]) {
  const counts = new Map<string, number>();
  for (const doc of data) for (const b of doc.blockers) counts.set(b.code, (counts.get(b.code) ?? 0) + 1);
  const blockedCount = data.filter((doc) => doc.status === 'BLOCKED').length;
  return {
    legalEntityId: READINESS_ENTITY.id,
    dateFrom: '2026-12-01',
    dateTo: '2026-12-31',
    periodClosed: true,
    lockDate: '2026-12-31',
    exportProfile: { configured: true, canGenerate: true, gaps: [] },
    summary: {
      documentCount: data.length,
      exportableCount: data.length - blockedCount,
      blockedCount,
      documentKinds: [],
      reasons: [...counts].map(([code, documentCount]) => ({ code, documentCount })),
    },
    tenantWideBlockers: [],
    data,
    meta: { total: data.length, page: 1, limit: 25, pageCount: 1 },
  };
}

/** Signs in as ACCOUNTING, mocks the readiness API with `readiness` and opens the page. */
export async function openReadinessAsAccounting(
  page: Page,
  readiness: unknown,
  { entity = READINESS_ENTITY, locale = 'de' }: { entity?: typeof READINESS_ENTITY; locale?: 'de' | 'en' } = {},
) {
  await page.addInitScript((lang) => {
    window.localStorage.setItem('e2e-active-role', 'ACCOUNTING');
    window.localStorage.setItem('acp:ui-language', lang);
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
        preferredLocale: locale,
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
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([entity]) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/finance\/accounting-export-readiness.*/), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(readiness) }),
  );
  await page.goto('/finance/accounting-export-readiness');
  await page.waitForLoadState('networkidle');
}

/** Collects console errors and failed API responses from now on. */
export function collectBrowserErrors(page: Page) {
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
  return { consoleErrors, failedResponses };
}
