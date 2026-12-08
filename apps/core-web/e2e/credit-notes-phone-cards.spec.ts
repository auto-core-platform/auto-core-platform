import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { mockScopeContextHandshake } from './utils/scope-context-handshake';
import { createMockCreditNote } from './utils/mock-factories';
import { pageOverflow } from './utils/phone-layout';

/** AUT-1345: on the phone each credit-note card shows number, status, amount and reason. */

const NOTES = [
  createMockCreditNote({ id: 'cn-final', status: 'FINALIZED', creditNumber: 'CN-2026-0002', totalGross: '60.00', reason: 'Falsche Menge verrechnet' }),
  createMockCreditNote({ id: 'cn-draft', status: 'DRAFT', creditNumber: null, totalGross: '120.00', reason: 'Kulanz' }),
];

async function mockApis(page: Page, notes: unknown[]) {
  await mockScopeContextHandshake(page);
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }));
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/credit-notes/capped-count'), (route) =>
    route.fulfill({ json: { count: notes.length, isCapped: false } }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/credit-notes'), (route) =>
    route.fulfill({ json: { data: notes, meta: { nextCursor: null, hasNextPage: false } } }),
  );
}

function watchForErrors(page: Page) {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`);
  });
  return problems;
}

test.describe('Credit notes phone cards (AUT-1345)', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('WHEN /finance/credit-notes is opened at 390px THEN each card shows number, status, amount and reason without overflow', async ({ page }, testInfo) => {
    const problems = watchForErrors(page);
    await mockApis(page, NOTES);
    await page.goto('/finance/credit-notes');

    const finalized = page.locator('[data-table-row="true"]').filter({ hasText: 'CN-2026-0002' });
    await expect(finalized).toBeVisible();
    await expect(finalized).toContainText('Falsche Menge verrechnet');
    await expect(finalized).toContainText('60,00');
    await expect(finalized).toContainText('Abgeschlossen');

    const draft = page.locator('[data-table-row="true"]').filter({ hasText: 'Kulanz' });
    await expect(draft).toContainText('120,00');
    await expect(draft).toContainText('Entwurf');

    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    expect(problems).toEqual([]);
    await testInfo.attach('credit-notes-phone-cards-de-390', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN there are no credit notes THEN the phone shows the empty state without errors', async ({ page }, testInfo) => {
    const problems = watchForErrors(page);
    await mockApis(page, []);
    await page.goto('/finance/credit-notes');

    await expect(page.locator('[data-table-row="true"]')).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    expect(problems).toEqual([]);
    await testInfo.attach('credit-notes-phone-empty-de-390', { body: await page.screenshot(), contentType: 'image/png' });
  });
});
