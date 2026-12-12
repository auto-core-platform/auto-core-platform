import { test, expect } from '@playwright/test';
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants';
import { AutoCorePage } from './pom/AutoCorePage';
import { mockPurchaseBase, watchForErrors } from './utils/vehicle-purchase-mocks';
import { deVehicleStock } from '../src/test/de-vehicleStock';
import { pageOverflow } from './utils/phone-layout';

/** AUT-1693: an oversized purchase price is explained at the price field (synthetic data). */
const CASES = [
  { lang: 'de', width: 375, label: deVehicleStock.purchase.purchasePrice, text: /Preis zu hoch \(max\. 9\.999\.999\.999,99\)/ },
  { lang: 'en', width: 1280, label: 'Purchase price', text: /Price too high \(max\. 9,999,999,999\.99\)/ },
] as const;

for (const { lang, width, label, text } of CASES) {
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
    await page.locator('select').filter({ hasText: deVehicleStock.purchase.selectVendor }).selectOption({ label: 'Synthetic Vendor' });
    await page.getByLabel(deVehicleStock.purchase.vin).fill('WVWZZZ1JZXW000001');
    await page.getByLabel(deVehicleStock.purchase.make).fill('Volkswagen');
    await page.getByLabel(deVehicleStock.purchase.model).fill('Golf VII');
    await page.getByLabel(new RegExp(`^${deVehicleStock.purchase.year}`)).fill('2018');
    await page.getByLabel(label).fill('1000000000000');

    const alert = page.getByRole('alert').filter({ hasText: text });
    await expect(alert).toBeVisible();
    await expect(page.getByLabel(label)).toHaveAttribute('aria-invalid', 'true');
    await alert.scrollIntoViewIfNeeded();
    if (width < 600) expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    await testInfo.attach(`aut1693-purchase-price-limit-${lang}-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(problems).toEqual([]);
  });
}
