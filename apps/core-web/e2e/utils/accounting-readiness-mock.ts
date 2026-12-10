import type { Page } from '@playwright/test';
import { AutoCorePage } from '../pom/AutoCorePage';
import { ensureDefaultScopeContextHandshake } from './scope-context-handshake';
import { mockAccountingExportReadiness, type MockReadinessDocument, type MockReadinessOptions } from './accounting-export-readiness-mocks';

export const DEFAULT_READINESS_DOCUMENTS: MockReadinessDocument[] = [
  { id: 'inv-1', number: 'RE-2026-0001', date: '2026-12-02' },
  { id: 'inv-2', number: 'RE-2026-0002', date: '2026-12-03' },
];

/** Logs in as ACCOUNTING, mocks the readiness endpoints (via mockAccountingExportReadiness) and collects console and API errors. */
export async function mockAccountingReadinessPage(
  page: Page,
  documents: MockReadinessDocument[] = DEFAULT_READINESS_DOCUMENTS,
  extra: Partial<MockReadinessOptions> = {},
) {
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
  await mockAccountingExportReadiness(page, { documents, ...extra });
  return errors;
}
