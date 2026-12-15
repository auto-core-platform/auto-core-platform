import { test, expect } from '@playwright/test';
import { DE_COMMON } from './helpers/de-common';
import { mockAccountingReadinessPage } from './utils/accounting-readiness-mock';

test.describe('Accounting export readiness on a phone (AUT-1301)', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true });

  test('cards show number, type, date, status and reasons; KPIs use two rows; no overflow or errors', async ({ page }, testInfo) => {
    const { consoleErrors, failedResponses } = await mockAccountingReadinessPage(page, [
      { id: 'inv-1', number: 'RE-2026-0001', date: '2026-12-02', partyName: 'Johanna Huber', grossTotal: '114.00', status: 'BLOCKED', blockerCode: 'LEGACY_DOCUMENT_UNSUPPORTED' },
      { id: 'tx-2', number: 'BV-0002', kind: 'STOCK_ADJUSTMENT', date: '2026-12-03' },
    ]);

    await page.goto('/finance/accounting-export-readiness');
    await page.waitForLoadState('networkidle');

    const card = page.locator('[data-table-list] li', { hasText: 'RE-2026-0001' });
    await expect(card).toBeVisible();
    await expect(card).toContainText('Rechnung');
    await expect(card).toContainText('Blockiert');
    await expect(card).toContainText('Älterer Beleg (nicht exportierbar)');
    await expect(card).toContainText(/02\. Dez\. 2026/);
    await expect(card).toContainText('Johanna Huber');
    await expect(card).toContainText(/114,00/);
    // Stock movement without customer and gross: the only placeholder is the reasons line, none for customer or gross.
    const movement = page.locator('[data-table-list] li', { hasText: 'BV-0002' });
    await expect(movement).toBeVisible();
    await expect(movement.getByText(DE_COMMON.placeholders.missing, { exact: true }).filter({ visible: true })).toHaveCount(1);
    await expect(movement.locator('dl')).not.toContainText(DE_COMMON.placeholders.missing);

    const tops = await page
      .getByRole('region', { name: 'Zusammenfassung Bereitschaft' })
      .locator(':scope > div')
      .evaluateAll((els) => new Set(els.map((el) => Math.round(el.getBoundingClientRect().top))).size);
    expect(tops, 'KPI rows').toBeLessThanOrEqual(2);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, 'horizontal overflow').toBeLessThanOrEqual(0);
    expect(failedResponses, 'failed API responses').toEqual([]);
    expect(consoleErrors, 'console errors').toEqual([]);

    await card.scrollIntoViewIfNeeded();
    await testInfo.attach('accounting-export-readiness-phone-cards-de-390', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await testInfo.attach('accounting-export-readiness-phone-blocked-card-de-390', {
      body: await card.screenshot(),
      contentType: 'image/png',
    });
  });
});
