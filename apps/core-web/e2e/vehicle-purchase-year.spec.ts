import { test, expect, type Page, type Route } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockListResponse } from './utils/mock-factories';
import { deVehicleStock } from '../src/test/de-vehicleStock';

/** AUT-1689: the purchase form has no preset year and never overwrites a known vehicle silently. */
const PURCHASE_ID = 'purchase-aut1689';
const purchaseUrl = `/api/vehicle-purchases/${PURCHASE_ID}`;

/** Console errors, page errors and failed or 4xx/5xx responses; the expected receive 409 is the only allowed one. */
function watchForErrors(page: Page) {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('409 (Conflict)')) {
      problems.push(`console: ${message.text()}`);
    }
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`));
  page.on('response', (response) => {
    const expected = response.status() === 409 && response.url().endsWith(`${PURCHASE_ID}/receive`);
    if (response.status() >= 400 && !expected) problems.push(`${response.status()}: ${response.url()}`);
  });
  return problems;
}

function stockDataDiffers409(route: Route) {
  return route.fulfill({
    status: 409,
    contentType: 'application/json',
    body: JSON.stringify({
      statusCode: 409,
      code: 'VEHICLE_PURCHASE_STOCK_DATA_DIFFERS',
      message: 'differs',
      currentYear: '2018',
      newYear: '2026',
      currentMake: 'Volkswagen',
      newMake: 'Volkswagen',
      currentModel: 'Golf VII',
      newModel: 'Golf VII',
    }),
  });
}

test.use({ viewport: { width: 375, height: 812 } });

function draftPurchase(year: number) {
  return {
    id: PURCHASE_ID,
    status: 'DRAFT',
    seller_type: 'VENDOR',
    vendor_id: 'vendor-1',
    customer_id: null,
    vin: 'VWZZZ12345678901',
    make: 'Volkswagen',
    model: 'Golf VII',
    year,
    plate: null,
    color: null,
    mileage: null,
    purchase_price: 9000,
    vehicle_id: null,
  };
}

async function mockBase(page: Page) {
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases/vin-check'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ inStock: false, vehicleId: null }) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(createMockListResponse([{ id: 'vendor-1', name: 'Synthetic Vendor' }])),
    }),
  );
}

test.describe('Vehicle purchase year (AUT-1689)', () => {
  test('WHEN a new purchase is opened THEN the year is empty and required, and nothing is saved without it', async ({
    page,
  }, testInfo) => {
    await mockBase(page);
    const problems = watchForErrors(page);
    const posts: Array<{ year?: number }> = [];
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases'), (route) => {
      if (route.request().method() === 'POST') {
        posts.push(route.request().postDataJSON());
        return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(draftPurchase(2018)) });
      }
      return route.fallback();
    });
    await page.route(AutoCorePage.apiRouteMatcher(purchaseUrl), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(draftPurchase(2018)) }),
    );
    await new AutoCorePage(page, deVehicleStock.purchase.title).navigate('/vehicle-stock/purchases/new');

    const year = page.getByLabel(new RegExp(`^${deVehicleStock.purchase.year}`));
    await expect(year).toHaveValue('');
    await expect(year).toHaveAttribute('required', '');

    // Everything but the year is filled, vendor included: the year is the only missing field.
    await page.locator('select').filter({ hasText: deVehicleStock.purchase.selectVendor }).selectOption({ label: 'Synthetic Vendor' });
    await page.getByLabel(deVehicleStock.purchase.vin).fill('VWZZZ12345678901');
    await page.getByLabel(deVehicleStock.purchase.make).fill('Volkswagen');
    await page.getByLabel(deVehicleStock.purchase.model).fill('Golf VII');
    await page.getByLabel(deVehicleStock.purchase.purchasePrice).fill('9000');

    await expect(page.getByRole('alert').filter({ hasText: deVehicleStock.purchase.yearRequired })).toBeVisible();
    // Negative check: wait past the 750 ms autosave debounce.
    await page.waitForTimeout(1500);
    expect(posts).toHaveLength(0);
    await testInfo.attach('aut1689-purchase-year-required-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await year.fill('2018');
    await expect.poll(() => posts.length).toBe(1);
    expect(posts[0].year).toBe(2018);
    expect(problems).toEqual([]);
  });

  test('WHEN receiving a known vehicle with a different year THEN the difference needs confirmation before the overwrite', async ({
    page,
  }, testInfo) => {
    await mockBase(page);
    const problems = watchForErrors(page);
    const receiveBodies: Array<string | null> = [];
    await page.route(AutoCorePage.apiRouteMatcher(purchaseUrl), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(draftPurchase(2026)) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`${purchaseUrl}/receive`), (route) => {
      const body = route.request().postData();
      receiveBodies.push(body);
      if (!body) return stockDataDiffers409(route);
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ ...draftPurchase(2026), status: 'RECEIVED', vehicle_id: 'veh-1' }),
      });
    });
    await new AutoCorePage(page, deVehicleStock.purchase.title).navigate(`/vehicle-stock/purchases/${PURCHASE_ID}`);

    await page.getByRole('button', { name: deVehicleStock.purchase.receive }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog.getByText(deVehicleStock.purchase.diff.title)).toBeVisible();
    await expect(dialog.getByText('2018 → 2026')).toBeVisible();
    expect(receiveBodies).toEqual([null]);
    await testInfo.attach('aut1689-purchase-overwrite-confirm-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await dialog.getByRole('button', { name: deVehicleStock.purchase.diff.confirm }).click();
    await expect.poll(() => receiveBodies.length).toBe(2);
    expect(JSON.parse(receiveBodies[1] as string)).toEqual({ confirm_stock_data_overwrite: true });
    expect(problems).toEqual([]);
  });

  test('WHEN the overwrite is declined THEN no second receive request is sent', async ({ page }, testInfo) => {
    await mockBase(page);
    const problems = watchForErrors(page);
    let receives = 0;
    await page.route(AutoCorePage.apiRouteMatcher(purchaseUrl), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(draftPurchase(2026)) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`${purchaseUrl}/receive`), (route) => {
      receives += 1;
      return stockDataDiffers409(route);
    });
    await new AutoCorePage(page, deVehicleStock.purchase.title).navigate(`/vehicle-stock/purchases/${PURCHASE_ID}`);

    await page.getByRole('button', { name: deVehicleStock.purchase.receive }).click();
    const dialog = page.getByRole('alertdialog');
    await dialog.getByRole('button', { name: deVehicleStock.purchase.diff.cancel }).click();
    await expect(dialog).toHaveCount(0);
    expect(receives).toBe(1);
    expect(problems).toEqual([]);
    await testInfo.attach('aut1689-purchase-overwrite-declined-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});
