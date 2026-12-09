import { expect, test } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { pageOverflow } from './utils/phone-layout';

/** AUT-1167: the reports page actions are registry actions; Cmd+K runs the same ones. */

const AGE_REPORT = {
  data: [],
  meta: { total: 75, page: 1, limit: 25, pageSize: 25, totalPages: 3, pageCount: 3 },
  summary: { over_90_count: 0, over_90_cost_basis: '0.00', bucket_counts: {} },
};
const MARGIN_REPORT = {
  data: [],
  meta: { total: 0, page: 1, limit: 25, pageSize: 25, totalPages: 0, pageCount: 0 },
  totals: { count: 0, gross_margin_total: '0.00', gross_margin_average: null, gross_margin_known_count: 0, gross_margin_unknown_count: 0, by_inventory_role: {} },
};

for (const { name, width, height } of [
  { name: '375', width: 375, height: 800 },
  { name: '1280', width: 1280, height: 800 },
]) {
  test(`reports page: Cmd+K switches to the margin report (${name})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height });
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(AGE_REPORT) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/margin'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MARGIN_REPORT) }),
    );
    await page.goto('/vehicle-stock/reports');

    const ageTab = page.getByRole('tab', { name: 'Standzeit' });
    const marginTab = page.getByRole('tab', { name: 'Rohertrag' });
    await expect(ageTab).toHaveAttribute('data-action-id', 'vehicleStockReports.showAge');
    await expect(ageTab).toHaveAttribute('aria-selected', 'true');
    await testInfo.attach(`vehicle-stock-reports-age-${name}`, { body: await page.screenshot(), contentType: 'image/png' });

    await expect(page.locator('#main-content').getByRole('button', { name: 'Seitenleiste ein- oder ausblenden' })).toBeVisible();
    await page.keyboard.press('ControlOrMeta+k');
    await expect(page.getByRole('option', { name: /Weiter/ })).toBeEnabled();
    await expect(page.getByRole('option', { name: /Zurück/ })).toBeDisabled();
    await testInfo.attach(`vehicle-stock-reports-cmdk-open-${name}`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
    await page.getByRole('option', { name: /Rohertrag/ }).click();

    await expect(marginTab).toHaveAttribute('aria-selected', 'true');
    expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0);
    await testInfo.attach(`vehicle-stock-reports-margin-via-cmdk-${name}`, { body: await page.screenshot(), contentType: 'image/png' });
  });
}

for (const { name, width, height } of [
  { name: '375', width: 375, height: 800 },
  { name: '1280', width: 1280, height: 800 },
]) {
  test(`reports page: load failure shows an error with retry on both tabs (${name})`, async ({ page }, testInfo) => {
    const unexpectedErrors: string[] = [];
    // Resource-load failures are judged per request below (the smoke shard has no backend, so unrelated unmocked calls answer 502).
    page.on('console', (message) => {
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) unexpectedErrors.push(message.text());
    });
    page.on('response', (response) => {
      const { pathname } = new URL(response.url());
      const forced = /\/api\/vehicle-stock\/reports\/(stock-age|margin)$/.test(pathname) && response.status() === 500;
      if (pathname.startsWith('/api/vehicle-stock/') && response.status() >= 400 && !forced) unexpectedErrors.push(`${response.status()} ${pathname}`);
    });
    page.on('pageerror', (error) => unexpectedErrors.push(error.message));
    await page.setViewportSize({ width, height });
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }),
    );
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/margin'), (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }),
    );
    await page.goto('/vehicle-stock/reports');

    const alert = page.getByRole('alert').filter({ hasText: 'Bericht konnte nicht geladen werden' });
    await expect(alert).toBeVisible();
    await expect(alert.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();
    await expect(page.getByText('Über 90 Tage: — Fahrzeuge · Kostenbasis —')).toBeVisible();
    await expect(page.getByText('Keine Fahrzeuge für diese Auswahl.')).toHaveCount(0);
    await testInfo.attach(`vehicle-stock-reports-age-error-de-${name}`, { body: await page.screenshot(), contentType: 'image/png' });

    await page.getByRole('tab', { name: 'Rohertrag' }).click();
    await expect(alert).toBeVisible();
    await expect(alert.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();
    await expect(page.getByText('Rohertrag gesamt (—/— bekannt):')).toBeVisible();
    await expect(page.getByText('Keine Fahrzeuge für diese Auswahl.')).toHaveCount(0);
    await testInfo.attach(`vehicle-stock-reports-margin-error-de-${name}`, { body: await page.screenshot(), contentType: 'image/png' });

    const retried = page.waitForResponse((response) => /\/reports\/margin/.test(response.url()));
    await alert.getByRole('button', { name: 'Erneut versuchen' }).click();
    await retried;
    await expect(alert).toBeVisible();
    expect(unexpectedErrors, 'no console, page or vehicle-stock network errors besides the forced 500s').toEqual([]);
  });
}
