import { test, expect } from '@playwright/test';
import { mockAccountingExportReadiness } from './utils/accounting-export-readiness-mocks';
import { trackErrors } from './utils/track-errors';

// Documents exist only in the current month, so the default (previous month) period is empty.
const today = new Date();
const isoToday = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
const DOCUMENTS = [{ id: 'inv-1', number: 'RE-2026-0001', date: isoToday }];

const VIEWPORTS = [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
];

test.describe('Accounting export readiness empty states (AUT-1306)', () => {
  for (const { width, height } of VIEWPORTS) {
    test(`${width}px: empty previous month without filters offers the current month`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await page.setViewportSize({ width, height });
      await mockAccountingExportReadiness(page, { documents: DOCUMENTS, filterByPeriod: true, session: { role: 'ACCOUNTING' } });
      await page.goto('/finance/accounting-export-readiness');

      const empty = page.getByRole('cell', { name: /Im Zeitraum \d{2}\.\d{2}\.\d{4}–\d{2}\.\d{2}\.\d{4} gibt es keine Belege\./ });
      await expect(empty).toBeVisible();
      await expect(page.getByText('Keine Belege entsprechen diesen Filtern.')).toHaveCount(0);
      await testInfo.attach(`accounting-export-readiness-empty-period-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });

      const action = empty.getByRole('button', { name: 'Aktueller Monat' });
      expect((await action.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await action.click();
      await expect(page.getByText('RE-2026-0001')).toBeVisible();
      expect(errors, 'console, page and network errors').toEqual([]);
    });
  }

  test('375px: empty because of a search offers Filter zurücksetzen', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await mockAccountingExportReadiness(page, { documents: DOCUMENTS, filterByPeriod: true, session: { role: 'ACCOUNTING' } });
    await page.goto(`/finance/accounting-export-readiness?dateFrom=${isoToday.slice(0, 8)}01&dateTo=${isoToday}&search=ZZZ`);

    await expect(page.getByText('Keine Belege entsprechen diesen Filtern.')).toBeVisible();
    const reset = page.getByRole('button', { name: 'Filter zurücksetzen' });
    await expect(reset).toBeVisible();
    await testInfo.attach('accounting-export-readiness-empty-filtered-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
    expect((await reset.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await reset.click();
    await expect(page.getByText('RE-2026-0001')).toBeVisible();
    expect(errors, 'console, page and network errors').toEqual([]);
  });
});
