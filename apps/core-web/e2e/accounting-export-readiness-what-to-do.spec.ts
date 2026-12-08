import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';
import { createMockLegalEntity } from './utils/mock-factories';

const ENTITY = createMockLegalEntity({ id: 'legal-entity-de', name: 'Werkstatt GmbH', country_iso: 'DE' });

const SITE = null;
const READINESS = {
  legalEntityId: ENTITY.id,
  dateFrom: '2026-12-01',
  dateTo: '2026-12-31',
  periodClosed: false,
  exportProfile: { configured: true, canGenerate: true },
  summary: {
    documentCount: 2,
    exportableCount: 0,
    blockedCount: 2,
    documentKinds: [],
    reasons: [
      { code: 'UNSUPPORTED_EXPORT_TAX_MODE', documentCount: 1 },
      { code: 'CANCELLED_DOCUMENT', documentCount: 1 },
    ],
  },
  tenantWideBlockers: [],
  data: [
    {
      id: 'inv-margin',
      kind: 'INVOICE',
      number: 'RE-2026-0001',
      date: '2026-12-02',
      site: SITE,
      status: 'BLOCKED',
      blockers: [{ code: 'UNSUPPORTED_EXPORT_TAX_MODE', message: 'Margin-scheme invoices are not supported.' }],
      href: '/sales/invoices/inv-margin',
    },
    {
      id: 'inv-cancelled',
      kind: 'INVOICE',
      number: 'RE-2026-0002',
      date: '2026-12-03',
      site: SITE,
      status: 'BLOCKED',
      blockers: [{ code: 'CANCELLED_DOCUMENT', message: 'Cancelled.' }],
      href: '/sales/invoices/inv-cancelled',
    },
  ],
  meta: { total: 2, page: 1, limit: 25, pageCount: 1 },
};

async function openReadiness(page: Page, readiness: unknown) {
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
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(readiness) }),
  );
  await page.goto('/finance/accounting-export-readiness');
  await page.waitForLoadState('networkidle');
}

const MARGIN_TEXT =
  'Mit diesem Profil nicht exportierbar. Manuell buchen oder Differenzbesteuerung im Profil aktivieren (nur DATEV).';

test.describe('Accounting export readiness: what to do per blocker (AUT-1296)', () => {
  test('WHEN a margin-scheme invoice is blocked THEN chip hint and row say what to do and link to the export profile', async ({ page }, testInfo) => {
    await openReadiness(page, READINESS);

    const row = page.getByRole('row', { name: /RE-2026-0001/ });
    await expect(row.getByText(MARGIN_TEXT)).toBeVisible();
    await expect(row.getByRole('link', { name: 'Exportprofil öffnen' })).toHaveAttribute(
      'href',
      '/settings/finance?subtab=accounting-export',
    );
    // A reason that needs no action has a note but no link.
    const cancelledRow = page.getByRole('row', { name: /RE-2026-0002/ });
    await expect(cancelledRow.getByText('Wird nicht exportiert, keine Aktion nötig.')).toBeVisible();
    await expect(cancelledRow.getByRole('link')).toHaveCount(0);

    await page.getByRole('button', { name: /^Was tun\? Hinweis zum Grund Nicht unterstützter Steuermodus/ }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: /Nicht unterstützter Steuermodus/ }).getByText(MARGIN_TEXT)).toBeVisible();
    await testInfo.attach('what-to-do-margin-hint-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.keyboard.press('Escape');
    await row.getByRole('link', { name: 'Exportprofil öffnen' }).click();
    await expect(page).toHaveURL(/\/settings\/finance\?subtab=accounting-export/);
  });

  test('WHEN opened at 375px THEN hint and link are reachable with 44px targets', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await openReadiness(page, READINESS);

    const hint = page.getByRole('button', { name: /^Was tun\? Hinweis zum Grund Nicht unterstützter Steuermodus/ });
    const box = await hint.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(43);
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(43);
    await hint.click();
    await expect(page.getByText(MARGIN_TEXT).first()).toBeVisible();
    await testInfo.attach('what-to-do-margin-hint-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN nothing is blocked THEN no hint or link is shown', async ({ page }, testInfo) => {
    await openReadiness(page, {
      ...READINESS,
      summary: { ...READINESS.summary, blockedCount: 0, exportableCount: 1, reasons: [] },
      data: [{ ...READINESS.data[0], status: 'EXPORTABLE', blockers: [] }],
    });

    await expect(page.getByText('RE-2026-0001')).toBeVisible();
    await expect(page.getByRole('button', { name: /Was tun\?/ })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Exportprofil öffnen' })).toHaveCount(0);
    await testInfo.attach('what-to-do-nothing-blocked-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});
