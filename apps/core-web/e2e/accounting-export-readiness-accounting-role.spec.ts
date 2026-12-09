import { test, expect, type Page } from '@playwright/test';
import { inventoryHistoryPage } from './helpers/inventory-history-page'
import { AutoCorePage } from './pom/AutoCorePage';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';
import { createMockInventoryItem, createMockLegalEntity } from './utils/mock-factories';
import { mockAccountingReadinessPage } from './utils/accounting-readiness-mock';
import { PICK_NOW, dotted, monthEnd } from './utils/period-quick-select';



test.describe('Accounting export readiness as ACCOUNTING (AUT-1289)', () => {
  test('ACCOUNTING opens the page, sees the legal entity and documents, with no console or network errors', async ({ page }, testInfo) => {
    const { consoleErrors, failedResponses } = await mockAccountingReadinessPage(page);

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
    const errors = await mockAccountingReadinessPage(page);
    // The document the user opens: the invoice screen itself is out of scope, it only has to load without errors.
    await page.route(AutoCorePage.apiRouteMatcher(/\/api\/sales\/invoices\/.*/), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'inv-1', number: 'RE-2026-0001', lines: [] }) }),
    );
    return errors;
  }

  test('AUT-1292: a Bis before Von marks the field and sends no request; a cross-year period names the fiscal year', async ({ page }, testInfo) => {
    const requested: string[] = [];
    // Fiscal year starts in July: the mock answers like the real API for a period over that boundary.
    const fiscalYear = (iso: string) => Number(iso.slice(0, 4)) - (Number(iso.slice(5, 7)) < 7 ? 1 : 0);
    const { consoleErrors } = await openWithRoutes(page);
    // Registered last, so it answers first; everything else falls through to the shared readiness mock.
    await page.route(AutoCorePage.apiRouteMatcher(/\/api\/finance\/accounting-export-readiness.*/), (route, request) => {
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
      return route.fallback();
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
    expect(consoleErrors.filter((text) => !text.includes('status of 422')), 'console errors').toEqual([]);
    await testInfo.attach('accounting-export-readiness-cross-fiscal-year-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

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

  for (const scenario of [
    { status: 403, body: '{}', name: 'no-access', heading: 'Kein Zugriff', retry: false, link: false },
    { status: 500, body: '{}', name: 'load-error', heading: 'Rechtsträger konnten nicht geladen werden.', retry: true, link: false },
    { status: 200, body: '[]', name: 'no-legal-entities', heading: 'Keine Rechtsträger vorhanden. Legen Sie einen Rechtsträger an.', retry: false, link: true },
  ]) {
    test(`legal entities answer ${scenario.status}${scenario.link ? ' with an empty list' : ''}: the page shows ${scenario.name} instead of a locked picker (AUT-1290)`, async ({ page }, testInfo) => {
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
        route.fulfill({ status: scenario.status, contentType: 'application/json', body: scenario.body }),
      );

      await page.goto('/finance/accounting-export-readiness');

      await expect(page.getByText(scenario.heading, { exact: true })).toBeVisible();
      await expect(page.getByText('Wählen Sie einen Rechtsträger')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toHaveCount(scenario.retry ? 1 : 0);

      if (scenario.link) {
        await expect(page.getByRole('link', { name: 'Rechtsträger-Einstellungen öffnen' })).toHaveAttribute(
          'href',
          '/settings/legal-entities',
        );
      }

      await testInfo.attach(`accounting-export-readiness-legal-entities-${scenario.link ? 'empty' : scenario.status}-de`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  }
});

const ENTITY = createMockLegalEntity({ id: 'legal-entity-de', name: 'Werkstatt GmbH', country_iso: 'DE' });

/** Base response of the quick-select tests: they answer with the requested period and a fiscal year start. */
const READINESS = {
  legalEntityId: ENTITY.id,
  periodClosed: true,
  lockDate: '2026-12-31',
  exportProfile: { configured: true, canGenerate: true, gaps: [] },
  summary: { documentCount: 2, exportableCount: 2, blockedCount: 0, documentKinds: [], reasons: [] },
  tenantWideBlockers: [],
  data: [
    { id: 'inv-1', kind: 'INVOICE', number: 'RE-2026-0001', date: '2026-12-02', site: null, status: 'EXPORTABLE', blockers: [], href: '/sales/invoices/inv-1' },
    { id: 'inv-2', kind: 'INVOICE', number: 'RE-2026-0002', date: '2026-12-03', site: null, status: 'EXPORTABLE', blockers: [], href: '/sales/invoices/inv-2' },
  ],
  meta: { total: 2, page: 1, limit: 25, pageCount: 1 },
};

test.describe('Accounting export readiness period quick select (AUT-1293)', () => {
  async function openReadiness(page: import('@playwright/test').Page, fiscalYearStartMonth: number) {
    await page.clock.setFixedTime(PICK_NOW);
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
    const requests: URL[] = [];
    const failedResponses: string[] = [];
    const state = { failing: false };
    page.on('response', (response) => {
      if (response.url().includes('/api/') && response.status() >= 400) {
        failedResponses.push(`${response.status()} ${response.url()}`);
      }
    });
    await page.route(AutoCorePage.apiRouteMatcher(/\/api\/finance\/accounting-export-readiness.*/), (route) => {
      const url = new URL(route.request().url());
      requests.push(url);
      if (state.failing) {
        return route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ code: 'EXPORT_INVALID_RANGE', message: 'Invalid export date range.' }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...READINESS,
          dateFrom: url.searchParams.get('dateFrom'),
          dateTo: url.searchParams.get('dateTo'),
          fiscalYearStartMonth,
        }),
      });
    });
    await page.goto('/finance/accounting-export-readiness');
    await expect(page.getByText('RE-2026-0001')).toBeVisible();
    return { requests, failedResponses, state };
  }

  test('current month sets first and last day, arrows move one month', async ({ page }, testInfo) => {
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    const { requests, failedResponses } = await openReadiness(page, 1);
    const year = PICK_NOW.getFullYear();
    const month = PICK_NOW.getMonth();

    await page.getByRole('button', { name: 'Aktueller Monat' }).click();
    await expect(page.locator('#readiness-from')).toHaveValue(dotted(year, month, 1));
    await expect(page.locator('#readiness-to')).toHaveValue(dotted(year, month, monthEnd(year, month)));
    await expect(page.getByRole('button', { name: 'Aktueller Monat' })).toHaveAttribute('aria-pressed', 'true');
    await testInfo.attach('period-quick-select-current-month-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.getByRole('button', { name: 'Einen Monat zurück' }).click();
    await expect(page.locator('#readiness-from')).toHaveValue(dotted(year, month - 1, 1));
    await expect(page.locator('#readiness-to')).toHaveValue(dotted(year, month - 1, monthEnd(year, month - 1)));
    await page.getByRole('button', { name: 'Einen Monat vor' }).click();
    await page.getByRole('button', { name: 'Einen Monat vor' }).click();
    await expect(page.locator('#readiness-from')).toHaveValue(dotted(year, month + 1, 1));
    await expect(page.locator('#readiness-to')).toHaveValue(dotted(year, month + 1, monthEnd(year, month + 1)));
    for (const name of ['Vormonat', 'Aktueller Monat']) {
      await expect(page.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'false');
    }
    await testInfo.attach('period-quick-select-arrows-next-month-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(requests.at(-1)?.searchParams.get('dateFrom')).toBe(
      `${year}-${String(month + 2).padStart(2, '0')}-01`,
    );
    expect(consoleErrors, 'console errors').toEqual([]);
    expect(failedResponses, 'failed API responses').toEqual([]);
  });

  test('quarter and fiscal year follow the fiscal year start month', async ({ page }, testInfo) => {
    await openReadiness(page, 4);
    const year = PICK_NOW.getFullYear();

    // June 2026 with an April fiscal year: Q1 = Apr-Jun, last quarter = Jan-Mar, fiscal year from 1 Apr.
    await page.getByRole('button', { name: 'Aktuelles Quartal' }).click();
    await expect(page.locator('#readiness-from')).toHaveValue(dotted(year, 3, 1));
    await expect(page.locator('#readiness-to')).toHaveValue(dotted(year, 5, 30));
    await page.getByRole('button', { name: 'Letztes Quartal' }).click();
    await expect(page.locator('#readiness-from')).toHaveValue(dotted(year, 0, 1));
    await expect(page.locator('#readiness-to')).toHaveValue(dotted(year, 2, 31));
    await page.getByRole('button', { name: 'Geschäftsjahr bis heute' }).click();
    await expect(page.locator('#readiness-from')).toHaveValue(dotted(year, 3, 1));
    await expect(page.locator('#readiness-to')).toHaveValue(dotted(year, 5, PICK_NOW.getDate()));
    await expect(page.getByRole('button', { name: 'Geschäftsjahr bis heute' })).toHaveAttribute('aria-pressed', 'true');
    await testInfo.attach('period-quick-select-fiscal-year-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('keeps the fiscal year start after a failed readiness request', async ({ page }) => {
    const { state } = await openReadiness(page, 11);
    state.failing = true;
    const failed = page.waitForResponse((response) => response.status() === 400);
    await page.getByRole('button', { name: 'Einen Monat vor' }).click();
    await failed;

    // June 2026 with a November fiscal year: the quarter is May-Jul, not the calendar quarter Apr-Jun.
    const year = PICK_NOW.getFullYear();
    await page.getByRole('button', { name: 'Aktuelles Quartal' }).click();
    await expect(page.locator('#readiness-from')).toHaveValue(dotted(year, 4, 1));
    await expect(page.locator('#readiness-to')).toHaveValue(dotted(year, 6, 31));
  });

  test('is keyboard operable with 44px touch targets at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const { failedResponses } = await openReadiness(page, 1);
    const previousMonth = page.getByRole('button', { name: 'Vormonat' });
    await previousMonth.focus();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Aktueller Monat' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#readiness-from')).toHaveValue(
      dotted(PICK_NOW.getFullYear(), PICK_NOW.getMonth(), 1),
    );
    const group = page.getByRole('group', { name: 'Zeitraum-Schnellwahl' });
    for (const button of await group.getByRole('button').all()) {
      const box = await button.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(43.5);
    }
    await expect(page.getByRole('button', { name: 'Aktueller Monat' })).toHaveAttribute('aria-pressed', 'true');
    expect(failedResponses, 'failed API responses').toEqual([]);
    await testInfo.attach('period-quick-select-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});

const AT_ENTITY = createMockLegalEntity({ id: 'legal-entity-at', name: 'Werkstatt Wien GmbH', country_iso: 'AT' });

const PROFILE_MISMATCH_READINESS = {
  dateFrom: '2026-12-01',
  dateTo: '2026-12-31',
  periodClosed: true,
  lockDate: '2026-12-31',
  legalEntityId: AT_ENTITY.id,
  exportProfile: { configured: true, canGenerate: false, gaps: [{ code: 'inactive' }] },
  summary: {
    documentCount: 1,
    exportableCount: 0,
    blockedCount: 1,
    documentKinds: [],
    reasons: [{ code: 'EXPORT_PROFILE_COUNTRY_MISMATCH', documentCount: 1 }],
  },
  tenantWideBlockers: [
    {
      code: 'EXPORT_PROFILE_COUNTRY_MISMATCH',
      message: 'Export profile DATEV (Germany) does not match the legal entity in Austria. Choose RZL or BMD.',
    },
  ],
  data: [
    {
      id: 'inv-at-1',
      kind: 'INVOICE',
      number: 'RE-2026-0101',
      date: '2026-12-02',
      site: null,
      status: 'BLOCKED',
      blockers: [{ code: 'EXPORT_PROFILE_COUNTRY_MISMATCH', message: 'mismatch' }],
      href: '/sales/invoices/inv-at-1',
    },
  ],
  meta: { total: 1, page: 1, limit: 25, pageCount: 1 },
};

test.describe('Accounting export readiness profile country mismatch (AUT-1294)', () => {
  for (const [locale, notice, link, chip] of [
    ['de', 'Exportprofil passt nicht zum Land des Rechtsträgers.', 'Exportprofil öffnen', 'Exportprofil ≠ Land'],
    ['en', "Export profile does not match the legal entity's country.", 'Open export profile', 'Profile ≠ country'],
  ] as const) {
    test(`AT legal entity with a DATEV profile shows one configuration notice (${locale})`, async ({ page }, testInfo) => {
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
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([AT_ENTITY]) }),
      );
      await page.route(AutoCorePage.apiRouteMatcher(/\/api\/finance\/accounting-export-readiness.*/), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(PROFILE_MISMATCH_READINESS) }),
      );

      await page.setViewportSize({ width: 375, height: 800 });
      await page.goto('/finance/accounting-export-readiness');
      await page.waitForLoadState('networkidle');

      await expect(page.getByText(notice)).toHaveCount(1);
      const settingsLink = page.getByRole('link', { name: link });
      await expect(settingsLink).toHaveAttribute('href', '/settings/finance?subtab=accounting-export');
      expect((await settingsLink.boundingBox())?.height).toBeGreaterThanOrEqual(44);

      await testInfo.attach(`accounting-export-readiness-profile-mismatch-${locale}-375`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });

      // The row chip is checked on the desktop table.
      await page.setViewportSize({ width: 1280, height: 900 });
      const row = page.getByRole('row', { name: /RE-2026-0101/ });
      await expect(row.getByText(chip)).toBeVisible();
      await expect(page.getByText(notice)).toHaveCount(1);
      await testInfo.attach(`accounting-export-readiness-profile-mismatch-${locale}-desktop`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });

      expect(failedResponses, 'failed API responses').toEqual([]);
      expect(consoleErrors, 'console errors').toEqual([]);
    });
  }
});

test.describe('Accounting export readiness stock adjustment link (AUT-1308)', () => {
  test('AUT-1308: blocked stock adjustment row opens the item ledger with the movement highlighted (375px)', async ({ page }, testInfo) => {
    const problems: string[] = [];
    page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
    page.on('console', (message) => {
      if (message.type() === 'error') problems.push(`console: ${message.text()}`);
    });
    page.on('response', (response) => {
      if (response.url().includes('/api/') && response.status() >= 400) problems.push(`${response.status()} ${response.url()}`);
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
    const readiness = {
      ...READINESS,
      data: [
        {
          id: 'tx-1308',
          kind: 'STOCK_ADJUSTMENT',
          number: 'BV-42',
          date: '2026-12-04',
          site: null,
          status: 'BLOCKED',
          blockers: [{ code: 'MISSING_ACCOUNT', message: 'Konto fehlt' }],
          href: '/inventory/item-1308/ledger?movement=tx-1308',
        },
      ],
      meta: { total: 1, page: 1, limit: 25, pageCount: 1 },
    };
    await page.route(AutoCorePage.apiRouteMatcher(/\/api\/finance\/accounting-export-readiness.*/), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(readiness) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/item-1308'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockInventoryItem({ id: 'item-1308', sku: 'BRK-1308' })) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/item-1308/stock-by-location'), (route) => route.fulfill({ json: [] }));
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/item-1308/stock-other-sites'), (route) => route.fulfill({ json: [] }));
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/item-1308/history'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(inventoryHistoryPage([
          { id: 'tx-other', quantity: '4', type: 'PURCHASE_RECEIPT', reference_id: 'r-1', reference: { kind: 'MANUAL_RECEIPT', number: null, document_id: null }, cost_basis: '5', extended_value: '20', createdAt: '2026-12-01T10:00:00.000Z', item: { sku: 'BRK-1308', name: 'Item' }, location: null },
          { id: 'tx-1308', quantity: '-2', type: 'ADJUSTMENT', reference_id: 'adj-1', reference: { kind: 'MANUAL_ADJUSTMENT', number: null, document_id: null }, cost_basis: '5', extended_value: '-10', reason: 'BREAKAGE', createdAt: '2026-12-04T10:00:00.000Z', item: { sku: 'BRK-1308', name: 'Item' }, location: null },
        ])),
      }),
    );

    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto('/finance/accounting-export-readiness');
    await page.getByText('BV-42').click();

    await expect(page).toHaveURL(/\/inventory\/item-1308\/ledger\?movement=tx-1308$/);
    const highlighted = page.locator('[data-highlighted="true"]:visible');
    await expect(highlighted).toHaveCount(1);
    await expect(highlighted).toContainText('Manuelle Korrektur');
    await expect(highlighted).toBeInViewport();
    // The page fades its cards in (opacity 0 -> 1); only screenshot once they are fully opaque.
    await expect
      .poll(() =>
        highlighted.evaluate((node) => {
          let opacity = 1;
          for (let el: Element | null = node; el; el = el.parentElement) {
            opacity = Math.min(opacity, Number(getComputedStyle(el).opacity));
          }
          return opacity;
        }),
      )
      .toBe(1);
    expect(problems).toEqual([]);
    await testInfo.attach('aut-1308-blocked-stock-adjustment-ledger-highlight-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});
