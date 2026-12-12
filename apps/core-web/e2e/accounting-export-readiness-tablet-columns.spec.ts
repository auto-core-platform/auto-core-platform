import { test, expect } from '@playwright/test';
import { mockAccountingExportReadiness } from './utils/accounting-export-readiness-mocks';
import { trackErrors } from './utils/track-errors';

test.describe('Accounting export readiness columns on tablet (AUT-1302)', () => {
  test.use({ hasTouch: true });

  test('768px: document, reasons and status visible without horizontal scrolling, site hidden', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.addInitScript(() => window.localStorage.setItem('acp:sidebar-collapsed', 'true'));
    await mockAccountingExportReadiness(page, {
      documents: [
        { id: 'inv-1', number: 'RE-2026-0001', date: '2026-12-02', status: 'BLOCKED' },
        { id: 'inv-2', number: 'RE-2026-0002', date: '2026-12-03', status: 'BLOCKED' },
      ],
      session: { role: 'ACCOUNTING' },
    });
    await page.goto('/finance/accounting-export-readiness');
    await page.waitForLoadState('networkidle');

    const table = page.getByRole('table');
    const headers = table.getByRole('columnheader');
    await expect(headers.first()).toContainText('Beleg');
    await expect(headers.nth(1)).toContainText('Gründe');
    await expect(headers.nth(2)).toContainText('Status');
    await expect(table.getByRole('columnheader', { name: 'Standort' })).toHaveCount(0);

    const viewport = page.viewportSize()!.width;
    for (const name of ['Beleg', 'Gründe', 'Status']) {
      const box = (await table.getByRole('columnheader', { name }).first().boundingBox())!;
      expect(box.x + box.width, `${name} inside viewport`).toBeLessThanOrEqual(viewport);
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, 'horizontal overflow').toBeLessThanOrEqual(0);
    expect(errors, 'console, page and network errors').toEqual([]);
    await testInfo.attach('accounting-export-readiness-columns-de-768', { body: await page.screenshot(), contentType: 'image/png' });
  });
});
