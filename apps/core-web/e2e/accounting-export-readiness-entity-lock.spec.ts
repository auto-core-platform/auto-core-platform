import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockFinanceSettings, createMockLegalEntity, createMockListResponse } from './utils/mock-factories';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';

const FIRM_A = createMockLegalEntity({ id: 'legal-entity-a', name: 'Firma A GmbH', country_iso: 'AT' });
const FIRM_B = createMockLegalEntity({ id: 'legal-entity-b', name: 'Firma B GmbH', country_iso: 'AT' });

// Pure display fixtures: the mocks answer per entity, the dates are never compared with today. Firm A is in closing (AUT-4901).
const CLOSING_OF_FIRM_A = '2026-11-30';
const LOCK_BY_ENTITY: Record<string, string | null> = {
  [FIRM_A.id]: null,
  [FIRM_B.id]: '2026-12-18',
};

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

async function installMocks(page: Page, errors: { console: string[]; failed: string[] }) {
  page.on('console', (message) => {
    if (message.type() === 'error') errors.console.push(message.text());
  });
  page.on('pageerror', (error) => errors.console.push(error.message));
  page.on('response', (response) => {
    if (response.url().includes('/api/') && response.status() >= 400) {
      errors.failed.push(`${response.status()} ${response.url()}`);
    }
  });
  await ensureDefaultScopeContextHandshake(page);
  for (const path of ['/api/me/sites', '/api/saved-views', '/api/finance/revenue-groups', '/api/finance/accounting-export-not-exported', '/api/finance/accounting-export-not-exported/control-sums']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])));
  }
  for (const path of ['/api/brands', '/api/tenant-members', '/api/finance/accounting-exports']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(createMockListResponse([]))));
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) =>
    route.fulfill(json([FIRM_A, FIRM_B])),
  );
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/finance\/accounting-export-readiness.*/), (route) => {
    const legalEntityId = new URL(route.request().url()).searchParams.get('legalEntityId') ?? FIRM_A.id;
    const lockDate = LOCK_BY_ENTITY[legalEntityId] ?? null;
    return route.fulfill(
      json({
        legalEntityId,
        dateFrom: '2026-11-01',
        dateTo: '2026-11-30',
        periodClosed: lockDate !== null,
        lockDate: lockDate ? `${lockDate}T00:00:00.000Z` : null,
        closingDate: lockDate ? null : CLOSING_OF_FIRM_A,
        periodChangedAt: lockDate ? null : '2026-12-01T09:30:00.000Z',
        periodChangedByName: lockDate ? null : 'Anna Berger',
        exportProfile: { configured: true, canGenerate: true, gaps: [] },
        summary: { documentCount: 0, exportableCount: 0, blockedCount: 0, documentKinds: [], reasons: [] },
        tenantWideBlockers: [],
        data: [],
        meta: { total: 0, page: 1, limit: 25, pageCount: 1 },
      }),
    );
  });
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/finance\/settings.*/), (route) => {
    const legalEntityId = new URL(route.request().url()).searchParams.get('legal_entity_id') ?? FIRM_A.id;
    return route.fulfill(
      json({
        ...createMockFinanceSettings({ legal_entity_id: legalEntityId, lock_date: LOCK_BY_ENTITY[legalEntityId] }),
        legal_entities: [
          { id: FIRM_A.id, name: FIRM_A.name },
          { id: FIRM_B.id, name: FIRM_B.name },
        ],
      }),
    );
  });
}

for (const viewport of [
  { name: 'desktop', width: 1280, height: 900 },
  { name: '375', width: 375, height: 812 },
]) {
  test(`AUT-2881: lock card follows the chosen entity and the link opens its settings (${viewport.name})`, async ({
    page,
  }, testInfo) => {
    const errors = { console: [] as string[], failed: [] as string[] };
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await installMocks(page, errors);

    await page.goto('/finance/accounting-export-readiness');
    await page.waitForLoadState('networkidle');
    const summary = page.getByRole('region', { name: 'Zusammenfassung Bereitschaft' });
    await expect(summary.getByText('Im Abschluss', { exact: true })).toBeVisible();

    await page.locator('#readiness-entity').click();
    await page.getByRole('option', { name: FIRM_B.name }).click();
    await expect(summary.getByText('Gesperrt bis 18. Dez. 2026')).toBeVisible();
    await summary.scrollIntoViewIfNeeded();
    await testInfo.attach(`readiness-lock-card-entity-b-locked-de-${viewport.name}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.locator('#readiness-entity').click();
    await page.getByRole('option', { name: FIRM_A.name }).click();
    await expect(summary.getByText('Im Abschluss', { exact: true })).toBeVisible();
    await expect(summary.getByText('Im Abschluss bis 30. Nov. 2026')).toBeVisible();
    await expect(summary.getByTestId('period-last-change')).toContainText('Anna Berger');
    await expect(summary.getByText(/^Gesperrt bis/)).toHaveCount(0);
    await summary.scrollIntoViewIfNeeded();
    await testInfo.attach(`readiness-lock-card-entity-a-in-closing-de-${viewport.name}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.locator('#readiness-entity').click();
    await page.getByRole('option', { name: FIRM_B.name }).click();
    await expect(summary.getByText('Gesperrt bis 18. Dez. 2026')).toBeVisible();
    await summary.getByRole('link', { name: 'Sperrdatum einstellen' }).click();

    await expect(page).toHaveURL(/\/settings\/finance\?legalEntityId=legal-entity-b/);
    await expect(page.getByTestId('finance-legal-entity-select')).toHaveText(FIRM_B.name);
    await expect(page.locator('#lock_date')).toBeVisible();
    await testInfo.attach(`finance-settings-opened-for-linked-entity-de-${viewport.name}`, {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });

    expect(errors.failed, 'failed API responses').toEqual([]);
    expect(errors.console, 'console errors').toEqual([]);
  });
}
