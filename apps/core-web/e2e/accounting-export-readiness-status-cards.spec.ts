import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { mockAccountingExportReadiness, type MockReadinessDocument } from './utils/accounting-export-readiness-mocks';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';

const PERIOD = 'legalEntityId=le-1&dateFrom=2026-11-01&dateTo=2026-11-30';
const URL_PATH = `/finance/accounting-export-readiness?${PERIOD}`;

// 44 documents, 13 of them blocked; every third position, so the date order mixes both.
const DOCUMENTS: MockReadinessDocument[] = Array.from({ length: 44 }, (_, index) => ({
  id: `inv-${index + 1}`,
  number: `RE-2026-${String(index + 1).padStart(4, '0')}`,
  status: index % 3 === 1 && index < 39 ? 'BLOCKED' : 'EXPORTABLE',
}));

function collectErrors(page: Page) {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => {
    if (response.url().includes('/api/') && response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
  });
  return errors;
}

const card = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const rows = (page: Page) => page.locator('tbody tr');

test.describe('Readiness summary cards filter the list (AUT-2889)', () => {
  test.beforeEach(async ({ page }) => {
    await ensureDefaultScopeContextHandshake(page);
  });

  test('WHEN the page opens without a filter THEN blocked documents come first', async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    await mockAccountingExportReadiness(page, { documents: DOCUMENTS });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(URL_PATH);

    await expect(rows(page)).toHaveCount(25);
    for (let index = 0; index < 13; index += 1) await expect(rows(page).nth(index)).toContainText('Blockiert');
    await expect(rows(page).nth(13)).not.toContainText('Blockiert');
    await testInfo.attach('aut-2889-default-blocked-first-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    expect(errors).toEqual([]);
  });

  test('WHEN the Blockiert card is clicked THEN exactly the 13 blocked documents show and the URL holds the filter', async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    await mockAccountingExportReadiness(page, { documents: DOCUMENTS });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(URL_PATH);
    await expect(rows(page)).toHaveCount(25);

    await card(page, 'Blockiert').click();

    await expect(rows(page)).toHaveCount(13);
    await expect(rows(page).filter({ hasText: 'Blockiert' })).toHaveCount(13);
    await expect(page).toHaveURL(/[?&]status=BLOCKED/);
    await expect(card(page, 'Blockiert')).toHaveAttribute('aria-pressed', 'true');
    await testInfo.attach('aut-2889-blocked-card-filter-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

    await page.reload();
    await expect(rows(page)).toHaveCount(13);
    expect(errors).toEqual([]);
  });

  test('WHEN the cards are used with the keyboard THEN Enter and Space toggle the filter', async ({ page }, testInfo) => {
    await mockAccountingExportReadiness(page, { documents: DOCUMENTS });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(URL_PATH);
    await expect(rows(page)).toHaveCount(25);

    await card(page, 'Exportierbar').focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/[?&]status=EXPORTABLE/);
    await expect(rows(page).filter({ hasText: 'Blockiert' })).toHaveCount(0);

    await page.keyboard.press('Tab');
    await expect(card(page, 'Blockiert')).toBeFocused();
    await page.keyboard.press('Space');
    await expect(rows(page)).toHaveCount(13);
    await testInfo.attach('aut-2889-card-keyboard-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

    await page.keyboard.press('Space');
    await expect(page).not.toHaveURL(/status=/);
    await expect(rows(page)).toHaveCount(25);
  });

  test('WHEN nothing is blocked THEN the Blockiert card shows an empty list with a reset', async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    await mockAccountingExportReadiness(page, { documents: DOCUMENTS.map((doc) => ({ ...doc, status: 'EXPORTABLE' })) });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(URL_PATH);

    await card(page, 'Blockiert').click();

    const reset = page.getByRole('button', { name: 'Filter zurücksetzen' });
    await expect(reset).toBeVisible();
    await testInfo.attach('aut-2889-blocked-empty-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    await reset.click();
    await expect(rows(page)).toHaveCount(25);
    expect(errors).toEqual([]);
  });

  test('WHEN the filtered list cannot be loaded THEN the error is shown', async ({ page }, testInfo) => {
    await mockAccountingExportReadiness(page, { documents: DOCUMENTS });
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/accounting-export-readiness'), (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }),
    );
    await page.goto(`${URL_PATH}&status=BLOCKED`);

    await expect(page.getByRole('alert').first()).toBeVisible();
    await expect(rows(page)).toHaveCount(0);
    await testInfo.attach('aut-2889-filter-load-error-de', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test.describe('phone', () => {
    test.use({ viewport: { width: 375, height: 812 }, hasTouch: true });

    test('WHEN the Blockiert card is tapped at 375px THEN the whole card is the target and the list is filtered', async ({ page }, testInfo) => {
      await mockAccountingExportReadiness(page, { documents: DOCUMENTS });
      await page.goto(URL_PATH);
      const blockedCard = card(page, 'Blockiert');
      // Wait for the data: the counts and sums change the card's height.
      await expect(page.getByText('RE-2026-0001').first()).toBeVisible();

      // Tap near the bottom edge (the gross sum), far from the label.
      const box = (await blockedCard.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(88);
      await blockedCard.tap({ position: { x: box.width / 2, y: box.height - 8 } });

      await expect(page).toHaveURL(/[?&]status=BLOCKED/);
      await expect(page.getByText('RE-2026-0002').first()).toBeVisible();
      await expect(page.getByText('RE-2026-0001')).toHaveCount(0);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
      await testInfo.attach('aut-2889-blocked-card-filter-de-375', { body: await page.screenshot(), contentType: 'image/png' });
    });
  });
});
