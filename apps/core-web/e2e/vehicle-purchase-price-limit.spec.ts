import { test, expect } from '@playwright/test';
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants';
import { AutoCorePage } from './pom/AutoCorePage';
import { mockPurchaseBase, watchForErrors } from './utils/vehicle-purchase-mocks';
import { deVehicleStock } from '../src/test/de-vehicleStock';
import { pageOverflow } from './utils/phone-layout';

/** AUT-1693: an oversized purchase price is explained at the price field (synthetic data). */
const CASES = [
  {
    lang: 'de', width: 375, text: /Preis zu hoch \(max\. 9\.999\.999\.999,99\)/,
    t: { vendor: 'Lieferant', vendorSearch: 'Lieferant suchen…', vin: 'FIN', make: 'Marke', model: 'Modell', year: 'Baujahr', price: 'Einkaufspreis' },
  },
  {
    lang: 'en', width: 1280, text: /Price too high \(max\. 9,999,999,999\.99\)/,
    t: { vendor: 'Vendor', vendorSearch: 'Search vendor...', vin: 'VIN', make: 'Make', model: 'Model', year: 'Year', price: 'Purchase price' },
  },
] as const;

for (const { lang, width, text, t } of CASES) {
  test(`WHEN the purchase price is 1e12 THEN the field shows the limit (${lang} ${width}px)`, async ({ page }, testInfo) => {
    await page.addInitScript(([k, v]) => window.localStorage.setItem(k, v), [UI_LANGUAGE_STORAGE_KEY, lang] as const);
    await page.setViewportSize({ width, height: 812 });
    await mockPurchaseBase(page);
    const problems = watchForErrors(page, (url, status) => status === 400 && url.endsWith('/api/vehicle-purchases'));
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases'), (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      return route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({
          statusCode: 400,
          code: 'VEHICLE_PRICE_TOO_LARGE',
          message: ['purchase_price is too large'],
          field_issues: [{ field: 'purchase_price', code: 'VEHICLE_PRICE_TOO_LARGE' }],
        }),
      });
    });
    await new AutoCorePage(page, deVehicleStock.purchase.title).navigate('/vehicle-stock/purchases/new');
    await page.getByRole('combobox', { name: t.vendor, exact: true }).click();
    await page.getByPlaceholder(t.vendorSearch).fill('Synthetic Vendor');
    await page.getByRole('option', { name: 'Synthetic Vendor' }).click();
    await page.getByLabel(t.vin).fill('WVWZZZ1JZXW000001');
    await page.getByLabel(t.make).fill('Volkswagen');
    await page.getByLabel(t.model).fill('Golf VII');
    await page.getByLabel(new RegExp(`^${t.year}`)).fill('2018');
    await page.getByLabel(t.price).fill('1000000000000');

    const alert = page.getByRole('alert').filter({ hasText: text });
    await expect(alert).toBeVisible();
    await expect(page.getByLabel(t.price)).toHaveAttribute('aria-invalid', 'true');
    await alert.scrollIntoViewIfNeeded();
    if (width < 600) expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    await testInfo.attach(`aut1693-purchase-price-limit-${lang}-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    // The browser logs the provoked mocked 400 as a console error; anything else is a problem.
    expect(problems.filter((problem) => !problem.includes('400 (Bad Request)'))).toEqual([]);
  });
}
