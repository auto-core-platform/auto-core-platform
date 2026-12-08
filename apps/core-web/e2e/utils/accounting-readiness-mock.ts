import type { Page } from '@playwright/test';
import { AutoCorePage } from '../pom/AutoCorePage';
import { ensureDefaultScopeContextHandshake } from './scope-context-handshake';
import { createMockLegalEntity } from './mock-factories';

export const READINESS_ENTITY = createMockLegalEntity({ id: 'legal-entity-de', name: 'Werkstatt GmbH', country_iso: 'DE' });

const EXPORTABLE_ROW = (n: number) => ({
  id: `inv-${n}`,
  kind: 'INVOICE',
  number: `RE-2026-000${n}`,
  date: `2026-12-0${n + 1}`,
  site: null,
  status: 'EXPORTABLE',
  blockers: [],
  href: `/sales/invoices/inv-${n}`,
});

export const BLOCKED_ROW = {
  ...EXPORTABLE_ROW(1),
  status: 'BLOCKED',
  blockers: [{ code: 'LEGACY_DOCUMENT_UNSUPPORTED', message: 'x', documentId: 'inv-1', documentKind: 'INVOICE', documentNumber: 'RE-2026-0001' }],
};

export function createReadinessResponse(rows: object[] = [EXPORTABLE_ROW(1), EXPORTABLE_ROW(2)]) {
  const blocked = rows.filter((row) => (row as { status: string }).status === 'BLOCKED').length;
  return {
    legalEntityId: READINESS_ENTITY.id,
    dateFrom: '2026-12-01',
    dateTo: '2026-12-31',
    periodClosed: true,
    lockDate: '2026-12-31',
    exportProfile: { configured: true, canGenerate: true },
    summary: { documentCount: rows.length, exportableCount: rows.length - blocked, blockedCount: blocked, documentKinds: [], reasons: [] },
    tenantWideBlockers: [],
    data: rows,
    meta: { total: rows.length, page: 1, limit: 25, pageCount: 1 },
  };
}

/** Logs in as ACCOUNTING, mocks the readiness endpoints and collects console and API errors. */
export async function mockAccountingReadinessPage(page: Page, rows?: object[]) {
  const readiness = createReadinessResponse(rows);
  const ENTITY = READINESS_ENTITY;
  const READINESS = readiness;
  const errors = { consoleErrors: [] as string[], failedResponses: [] as string[] };
  page.on('console', (message) => {
    if (message.type() === 'error') errors.consoleErrors.push(message.text());
  });
  page.on('response', (response) => {
    if (response.url().includes('/api/') && response.status() >= 400) {
      errors.failedResponses.push(`${response.status()} ${response.url()}`);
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
  return errors;
}
