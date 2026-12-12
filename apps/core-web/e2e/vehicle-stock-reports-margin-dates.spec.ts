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
    const reset = page.getByRole('button', { name: 'Filter zurücksetzen' });
    await reset.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await reset.click({ trial: true });
    await testInfo.attach(`vehicle-stock-margin-dates-${slug}-de-375`, { body: await page.screenshot(), contentType: 'image/png' });
  });
}

/** AUT-1734: an invalid or empty Von/Bis shows a field hint and sends no request, instead of a silent empty state. */
for (const width of [375, 1280]) {
  test(`margin report: Von after Bis shows a field hint and sends no request (${width})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    const marginRequests: string[] = [];
    await mockVehicleStockReports(page, { onMarginRequest: (url) => marginRequests.push(url) });
    await page.goto('/vehicle-stock/reports?tab=margin&from=2026-01-01&to=2026-06-01');
    await expect(page.getByText('Keine abgerechneten Verkäufe im Zeitraum.')).toBeVisible();
    await expect.poll(() => marginRequests.length).toBeGreaterThan(0);
    const before = marginRequests.length;

    await page.getByLabel('Von', { exact: true }).fill('31.12.2026');
    await expect(page.getByRole('alert').filter({ hasText: '„Von“ liegt nach „Bis“' })).toBeVisible();
    await expect(page.getByLabel('Von', { exact: true })).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByText('Keine abgerechneten Verkäufe im Zeitraum.')).toHaveCount(0);
    expect(marginRequests.length).toBe(before);
    await expect(page.getByRole('button', { name: 'CSV exportieren' })).toBeDisabled();
    await testInfo.attach(`margin-range-from-after-to-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
  });
}

test('margin report: an emptied Bis shows "Zeitraum wählen" and sends no request', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 900 });
  const marginRequests: string[] = [];
  await mockVehicleStockReports(page, { onMarginRequest: (url) => marginRequests.push(url) });
  await page.goto('/vehicle-stock/reports?tab=margin&from=2026-01-01&to=2026-06-01');
  await expect.poll(() => marginRequests.length).toBeGreaterThan(0);
  const before = marginRequests.length;

  await page.getByLabel('Bis', { exact: true }).fill('');
  await expect(page.getByRole('alert').filter({ hasText: 'Zeitraum wählen' })).toBeVisible();
  await expect(page.getByText('Keine abgerechneten Verkäufe im Zeitraum.')).toHaveCount(0);
  expect(marginRequests.length).toBe(before);
  await testInfo.attach('margin-range-empty-to-de-375', { body: await page.screenshot(), contentType: 'image/png' });

  await page.getByLabel('Bis', { exact: true }).fill('01.07.2026');
  await expect(page.getByText('Keine abgerechneten Verkäufe im Zeitraum.')).toBeVisible();
  await expect.poll(() => marginRequests.length).toBeGreaterThan(before);
});

test('margin report: a deep link with Von after Bis shows the field hint and sends no request', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 900 });
  const marginRequests: string[] = [];
  await mockVehicleStockReports(page, { onMarginRequest: (url) => marginRequests.push(url) });
  await page.goto('/vehicle-stock/reports?tab=margin&from=2026-12-31&to=2026-01-01');
  await expect(page.getByRole('alert').filter({ hasText: '„Von“ liegt nach „Bis“' })).toBeVisible();
  await expect(page.getByText('Keine abgerechneten Verkäufe im Zeitraum.')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'CSV exportieren' })).toBeDisabled();
  expect(marginRequests).toHaveLength(0);
  await testInfo.attach('margin-range-deep-link-from-after-to-de-375', { body: await page.screenshot(), contentType: 'image/png' });
});
