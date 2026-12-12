import { test, expect } from '@playwright/test';
import { mockAccountingReadinessPage } from './utils/accounting-readiness-mock';

test.describe('Accounting export readiness lock card (AUT-1307)', () => {
  for (const viewport of [
    { name: 'desktop', width: 1280, height: 900 },
    { name: '375', width: 375, height: 800 },
  ]) {
    test(`AUT-1307: lock date set shows "Gesperrt bis" and the page subtitle (${viewport.name})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const { consoleErrors, failedResponses } = await mockAccountingReadinessPage(page, undefined, {
        response: { periodClosed: true, lockDate: '2026-11-30T00:00:00.000Z' },
      });

      await page.goto('/finance/accounting-export-readiness');
      await page.waitForLoadState('networkidle');

      await page.getByRole('button', { name: 'Hinweis zur Seite' }).click();
      await expect(
        page.getByText('Welche Belege in einem Zeitraum exportiert werden können und warum andere blockiert sind.').first(),
      ).toBeVisible();
      const summary = page.getByRole('region', { name: 'Zusammenfassung Bereitschaft' });
      await expect(summary.getByText('Periodensperre')).toBeVisible();
      await expect(summary.getByText('Gesperrt bis 30. Nov. 2026')).toBeVisible();
      await expect(summary.getByRole('link', { name: 'Sperrdatum einstellen' })).toBeVisible();
      expect(failedResponses, 'failed API responses').toEqual([]);
      expect(consoleErrors, 'console errors').toEqual([]);

      await testInfo.attach(`readiness-lock-card-locked-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  }

  test('AUT-1307: no lock date shows "Nicht gesperrt" and "Kein Sperrdatum gesetzt"', async ({ page }, testInfo) => {
    await mockAccountingReadinessPage(page, undefined, { response: { periodClosed: false, lockDate: null } });

    await page.goto('/finance/accounting-export-readiness');
    await page.waitForLoadState('networkidle');

    const summary = page.getByRole('region', { name: 'Zusammenfassung Bereitschaft' });
    await expect(summary.getByText('Nicht gesperrt')).toBeVisible();
    await expect(summary.getByText('Kein Sperrdatum gesetzt')).toBeVisible();

    await testInfo.attach('readiness-lock-card-not-locked-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});
