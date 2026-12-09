import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockListResponse } from './utils/mock-factories';
import { deVehicleStock } from '../src/test/de-vehicleStock';

/** AUT-1691: a VIN that already is dealer stock is flagged with a link before any draft exists. */
const PURCHASE_ID = 'purchase-aut1691';
const STOCK_VEHICLE_ID = 'veh-aut1691';
const STOCK_VIN = 'ZFA31200000UA0203';
const purchaseUrl = `/api/vehicle-purchases/${PURCHASE_ID}`;

test.use({ viewport: { width: 375, height: 812 } });

function watchForErrors(page: Page, allowed: (url: string, status: number) => boolean = () => false) {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('409 (Conflict)')) {
      problems.push(`console: ${message.text()}`);
    }
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  page.on('response', (response) => {
    if (response.status() >= 400 && !allowed(response.url(), response.status())) {
      problems.push(`${response.status()}: ${response.url()}`);
    }
  });
  return problems;
}

function draftPurchase(vin: string) {
  return {
    id: PURCHASE_ID,
    status: 'DRAFT',
    seller_type: 'VENDOR',
    vendor_id: 'vendor-1',
    customer_id: null,
    vin,
    make: 'Fiat',
    model: '500',
    year: 2020,
    plate: null,
    color: null,
    mileage: null,
    purchase_price: 8000,
    vehicle_id: null,
  };
}

async function mockBase(page: Page, inStock: boolean) {
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(createMockListResponse([{ id: 'vendor-1', name: 'Synthetic Vendor' }])),
    }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases/vin-check'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(inStock ? { inStock: true, vehicleId: STOCK_VEHICLE_ID } : { inStock: false, vehicleId: null }),
    }),
  );
}

async function fillPurchase(page: Page, vin: string) {
  await page.locator('select').filter({ hasText: deVehicleStock.purchase.selectVendor }).selectOption({ label: 'Synthetic Vendor' });
  await page.getByLabel(deVehicleStock.purchase.make).fill('Fiat');
  await page.getByLabel(deVehicleStock.purchase.model).fill('500');
  await page.getByLabel(new RegExp(`^${deVehicleStock.purchase.year}`)).fill('2020');
  await page.getByLabel(deVehicleStock.purchase.purchasePrice).fill('8000');
  await page.getByLabel(deVehicleStock.purchase.vin).fill(vin);
}

test.describe('Vehicle purchase VIN already in stock (AUT-1691)', () => {
  test('WHEN a lower-case VIN of a stock vehicle is left THEN the hint links to the vehicle and no draft is created', async ({
    page,
  }, testInfo) => {
    await mockBase(page, true);
    const problems = watchForErrors(page);
    let posts = 0;
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases'), (route) => {
      if (route.request().method() === 'POST') posts += 1;
      return route.fallback();
    });
    await new AutoCorePage(page, deVehicleStock.purchase.title).navigate('/vehicle-stock/purchases/new');

    await fillPurchase(page, STOCK_VIN.toLowerCase());
    await page.getByLabel(deVehicleStock.purchase.make).focus();

    const hint = page.getByRole('alert').filter({ hasText: deVehicleStock.purchase.vinInStock });
    await expect(hint).toBeVisible();
    await expect(hint.getByRole('link', { name: deVehicleStock.purchase.vinInStockLink })).toHaveAttribute(
      'href',
      `/vehicle-stock/${STOCK_VEHICLE_ID}`,
    );
    await expect(page.getByRole('button', { name: deVehicleStock.purchase.receive })).toBeDisabled();
    // Negative check: wait past the 750 ms autosave debounce.
    await page.waitForTimeout(1500);
    expect(posts).toBe(0);
    expect(problems).toEqual([]);
    await testInfo.attach('aut1691-vin-in-stock-hint-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
  });

  test('WHEN the VIN is free THEN there is no hint and the draft is saved', async ({ page }, testInfo) => {
    await mockBase(page, false);
    const problems = watchForErrors(page);
    const posts: unknown[] = [];
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases'), (route) => {
      if (route.request().method() === 'POST') {
        posts.push(route.request().postDataJSON());
        return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(draftPurchase('WVWZZZ1JZXW000001')) });
      }
      return route.fallback();
    });
    await page.route(AutoCorePage.apiRouteMatcher(purchaseUrl), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(draftPurchase('WVWZZZ1JZXW000001')) }),
    );
    await new AutoCorePage(page, deVehicleStock.purchase.title).navigate('/vehicle-stock/purchases/new');

    await fillPurchase(page, 'WVWZZZ1JZXW000001');
    await expect.poll(() => posts.length).toBe(1);
    await expect(page.getByText(deVehicleStock.purchase.vinInStock)).toHaveCount(0);
    expect(problems).toEqual([]);
    await testInfo.attach('aut1691-vin-free-saved-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
  });

  test('WHEN receiving answers 409 VIN in stock THEN the concrete hint with link is shown instead of the generic conflict', async ({
    page,
  }, testInfo) => {
    await mockBase(page, false);
    const problems = watchForErrors(page, (url, status) => status === 409 && url.endsWith(`${PURCHASE_ID}/receive`));
    await page.route(AutoCorePage.apiRouteMatcher(purchaseUrl), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(draftPurchase(STOCK_VIN)) }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`${purchaseUrl}/receive`), (route) =>
      route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          statusCode: 409,
          code: 'VEHICLE_PURCHASE_VIN_IN_STOCK',
          message: 'VIN is already in dealer stock',
          vehicleId: STOCK_VEHICLE_ID,
        }),
      }),
    );
    await new AutoCorePage(page, deVehicleStock.purchase.title).navigate(`/vehicle-stock/purchases/${PURCHASE_ID}`);

    await page.getByRole('button', { name: deVehicleStock.purchase.receive }).click();
    const hint = page.getByRole('alert').filter({ hasText: deVehicleStock.purchase.vinInStock });
    await expect(hint).toBeVisible();
    await expect(hint.getByRole('link', { name: deVehicleStock.purchase.vinInStockLink })).toHaveAttribute(
      'href',
      `/vehicle-stock/${STOCK_VEHICLE_ID}`,
    );
    await expect(page.getByRole('button', { name: deVehicleStock.purchase.receive })).toBeDisabled();
    expect(problems).toEqual([]);
    await testInfo.attach('aut1691-receive-409-vin-in-stock-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
  });
});
