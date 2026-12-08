import { test, expect, type Page, type TestInfo } from '@playwright/test';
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
  summary: { documentCount: 1, exportableCount: 1, blockedCount: 0, documentKinds: [], reasons: [] },
  tenantWideBlockers: [],
  data: [
    { id: 'inv-1', kind: 'INVOICE', number: 'RE-2026-0001', date: '2026-12-02', site: null, status: 'EXPORTABLE', blockers: [], href: '/sales/invoices/inv-1' },
  ],
  meta: { total: 1, page: 1, limit: 25, pageCount: 1 },
};
const FILTER_IDS = ['readiness-entity', 'readiness-from', 'readiness-to', 'readiness-reason', 'readiness-kind'];

async function expectFiltersReadable(page: Page, testInfo: TestInfo, attachmentName: string) {
  const consoleErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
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
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([ENTITY]) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/finance\/accounting-export-readiness.*/), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(READINESS) }),
  );
  await page.goto('/finance/accounting-export-readiness');
  await page.waitForLoadState('networkidle');

  const boxes = [];
  for (const id of FILTER_IDS) {
    await expect(page.locator(`#${id}`)).toBeVisible();
    const box = await page.locator(`#${id}`).boundingBox();
    // Wide enough for a date plus its calendar button, or a readable select value.
    expect(box!.width, `${id} width`).toBeGreaterThanOrEqual(120);
    boxes.push(box!);
  }
  boxes.forEach((a, i) =>
    boxes.slice(i + 1).forEach((b, j) => {
      const overlaps = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
      expect(overlaps, `${FILTER_IDS[i]} overlaps ${FILTER_IDS[i + 1 + j]}`).toBe(false);
    }),
  );
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, 'horizontal overflow').toBeLessThanOrEqual(0);
  expect(consoleErrors, 'console errors').toEqual([]);
  await testInfo.attach(attachmentName, { body: await page.screenshot(), contentType: 'image/png' });
}

test.describe('Accounting export readiness filters on tablet and phone (AUT-1300)', () => {
  test.use({ hasTouch: true });

  test('768px: all five filters readable, nothing overlaps or overflows', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await expectFiltersReadable(page, testInfo, 'accounting-export-readiness-filters-de-768');
  });

  test('1024px: all five filters readable, nothing overlaps or overflows', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1024, height: 1366 });
    await expectFiltersReadable(page, testInfo, 'accounting-export-readiness-filters-de-1024');
  });

  test('375px: all five filters readable, nothing overlaps or overflows', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await expectFiltersReadable(page, testInfo, 'accounting-export-readiness-filters-de-375');
  });
});
