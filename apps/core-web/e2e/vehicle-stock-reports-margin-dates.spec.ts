import { expect, test } from '@playwright/test';
import { mockVehicleStockReports } from './utils/vehicle-stock-reports-mocks';

/** AUT-1715: the margin report defaults "Von"/"Bis" from the local calendar day, not the UTC date. */

test.use({ timezoneId: 'Europe/Vienna' });

const toDotted = (iso: string) => iso.split('-').reverse().join('.');

for (const { slug, instant, expected } of [
  // 00:30 Vienna on 1 Jan 2027 (UTC is still 31 Dec 2026): from and to must be the same new-year day.
  { slug: 'new-year-night', instant: '2026-12-31T23:30:00Z', expected: { from: '2027-01-01', to: '2027-01-01' } },
  // 00:30 Vienna (summer) on 15 Jul 2026 (UTC is still 14 Jul): "Bis" is today.
  { slug: 'after-midnight', instant: '2026-07-14T22:30:00Z', expected: { from: '2026-01-01', to: '2026-07-15' } },
]) {
  test(`margin report defaults to the local day (${slug})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.clock.setFixedTime(new Date(instant));
    const marginRequests: string[] = [];
    await mockVehicleStockReports(page, { onMarginRequest: (url) => marginRequests.push(url) });
    await page.goto('/vehicle-stock/reports');
    await page.getByRole('tab', { name: 'Rohertrag' }).click();

    await expect(page.getByLabel('Von', { exact: true })).toHaveValue(toDotted(expected.from));
    await expect(page.getByLabel('Bis', { exact: true })).toHaveValue(toDotted(expected.to));
    await expect.poll(() => marginRequests.length).toBeGreaterThan(0);
    for (const url of marginRequests) {
      expect(url).toContain(`from=${expected.from}`);
      expect(url).toContain(`to=${expected.to}`);
    }
    await expect(page.getByText('Keine abgerechneten Verkäufe im Zeitraum.')).toBeVisible();
    await expect(page.getByText(/Seite 1 von/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Filter zurücksetzen' })).toBeVisible();
    await page.getByRole('button', { name: 'Filter zurücksetzen' }).scrollIntoViewIfNeeded();
    await testInfo.attach(`vehicle-stock-margin-dates-${slug}-de-375`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  });
}
