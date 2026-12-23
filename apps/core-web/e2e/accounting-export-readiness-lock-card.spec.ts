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
        // Only roles that may edit the finance settings get the link to them (AUT-2891).
        session: { role: 'ADMIN' },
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
      const lockLink = summary.getByRole('link', { name: 'Sperrdatum einstellen' });
      await expect(lockLink).toBeVisible();
      // AUT-2881: the link opens the lock date of the entity the card shows.
      await expect(lockLink).toHaveAttribute('href', '/settings/finance?legalEntityId=le-1');
      expect(failedResponses, 'failed API responses').toEqual([]);
      expect(consoleErrors, 'console errors').toEqual([]);

      await summary.scrollIntoViewIfNeeded();
      await testInfo.attach(`readiness-lock-card-locked-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  }

  test('AUT-1307: no lock date shows "Nicht gesperrt" and "Kein Sperrdatum gesetzt"', async ({ page }, testInfo) => {
    const { consoleErrors, failedResponses } = await mockAccountingReadinessPage(page, undefined, {
      response: { periodClosed: false, lockDate: null },
    });

    await page.goto('/finance/accounting-export-readiness');
    await page.waitForLoadState('networkidle');

    const summary = page.getByRole('region', { name: 'Zusammenfassung Bereitschaft' });
    await expect(summary.getByText('Nicht gesperrt')).toBeVisible();
    await expect(summary.getByText('Kein Sperrdatum gesetzt')).toBeVisible();

    expect(failedResponses, 'failed API responses').toEqual([]);
    expect(consoleErrors, 'console errors').toEqual([]);

    await testInfo.attach('readiness-lock-card-not-locked-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});

test('AUT-1307: lock date set but period still open shows "Nicht gesperrt" and "Sperrdatum: ..."', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await mockAccountingReadinessPage(page, undefined, {
    response: { periodClosed: false, lockDate: '2026-10-31T00:00:00.000Z' },
  });

  await page.goto('/finance/accounting-export-readiness');
  await page.waitForLoadState('networkidle');

  const summary = page.getByRole('region', { name: 'Zusammenfassung Bereitschaft' });
  await expect(summary.getByText('Nicht gesperrt')).toBeVisible();
  await expect(summary.getByText('Sperrdatum: 31. Okt. 2026')).toBeVisible();
  await expect(summary.getByText(/^Gesperrt bis/)).toHaveCount(0);

  await summary.scrollIntoViewIfNeeded();
  await testInfo.attach('readiness-lock-card-open-with-lock-date-de-375', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
});
