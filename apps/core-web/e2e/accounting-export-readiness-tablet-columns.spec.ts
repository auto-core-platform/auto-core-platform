import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { mockAccountingExportReadiness } from './utils/accounting-export-readiness-mocks';
import { trackErrors } from './utils/track-errors';
import deCommon from '../../../locales/de/common.json' with { type: 'json' };
import deFinance from '../../../locales/de/finance.json' with { type: 'json' };

const BLOCKERS = deFinance.accountingExportReadiness.blockers;

test.describe('Accounting export readiness columns on tablet (AUT-1302)', () => {
  test.use({ hasTouch: true });

  test('768px: document, reasons and status visible without horizontal scrolling, long reasons wrap, site stays in CSV', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.addInitScript(() => window.localStorage.setItem('acp:sidebar-collapsed', 'true'));
    await mockAccountingExportReadiness(page, {
      documents: [
        {
          id: 'inv-1',
          number: 'RE-2026-0001',
          date: '2026-12-02',
          status: 'BLOCKED',
          blockerCodes: ['ACCOUNTING_MAPPING_INCOMPLETE', 'UNSUPPORTED_EXPORT_TAX_MODE', 'MISSING_OWNERSHIP_EVIDENCE'],
        },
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

    // Long reasons: every label fully visible, wrapped and not clipped.
    const row = table.getByRole('row').filter({ hasText: 'RE-2026-0001' });
    const list = row.getByRole('list');
    for (const code of ['ACCOUNTING_MAPPING_INCOMPLETE', 'UNSUPPORTED_EXPORT_TAX_MODE', 'MISSING_OWNERSHIP_EVIDENCE'] as const) {
      await expect(list.getByText(BLOCKERS[code])).toBeVisible();
    }
    const clipped = await list.evaluate((el) => el.scrollWidth > el.clientWidth);
    expect(clipped, 'reasons clipped').toBe(false);
    const rowHeight = (await row.boundingBox())!.height;
    expect(rowHeight, 'reasons row grows past one line').toBeGreaterThan(80);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, 'horizontal overflow').toBeLessThanOrEqual(0);

    await row.scrollIntoViewIfNeeded();
    await testInfo.attach('accounting-export-readiness-columns-de-768', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });

    // The hidden Standort column is still exported.
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: deCommon.dataTable.exportCsv }).click();
    const download = await downloadPromise;
    const header = readFileSync((await download.path())!, 'utf8').replace(/^\uFEFF/, '').split('\r\n')[0];
    expect(header).toContain(deFinance.columns.site);
    expect(errors, 'console, page and network errors').toEqual([]);
  });
});
