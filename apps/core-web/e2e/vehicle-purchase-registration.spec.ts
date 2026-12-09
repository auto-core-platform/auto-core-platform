import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockListResponse } from './utils/mock-factories';
import { deVehicleStock } from '../src/test/de-vehicleStock';

/** AUT-1712: the purchase captures first registration, fuel, power, certificate and key number. */
const PURCHASE_ID = 'purchase-aut1712';
const purchaseUrl = `/api/vehicle-purchases/${PURCHASE_ID}`;
const reg = deVehicleStock.purchase.registration;

test.use({ viewport: { width: 375, height: 812 } });

function watchForErrors(page: Page) {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`));
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`);
  });
  return problems;
}

function draftPurchase(extra: Record<string, unknown> = {}) {
  return {
    id: PURCHASE_ID,
    status: 'DRAFT',
    seller_type: 'VENDOR',
    vendor_id: 'vendor-1',
    customer_id: null,
    vin: 'VWZZZ12345678901',
    make: 'Volkswagen',
    model: 'Golf VII',
    year: 2019,
    plate: null,
    color: null,
    mileage: null,
    purchase_price: 9000,
    vehicle_id: null,
    first_registration_date: null,
    fuel_type: null,
    power_kw: null,
    registration_certificate_no: null,
    key_number: null,
    ...extra,
  };
}

async function mockBase(page: Page) {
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
}

test.describe('Vehicle purchase registration data (AUT-1712)', () => {
  test('WHEN the registration section is filled THEN the draft is saved with those values', async ({ page }, testInfo) => {
    await mockBase(page);
    const problems = watchForErrors(page);
    const posts: Array<Record<string, unknown>> = [];
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases'), (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      posts.push(route.request().postDataJSON());
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(draftPurchase(posts[posts.length - 1])) });
    });
    await page.route(AutoCorePage.apiRouteMatcher(purchaseUrl), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(draftPurchase(posts[posts.length - 1])) }),
    );
    await new AutoCorePage(page, deVehicleStock.purchase.title).navigate('/vehicle-stock/purchases/new');

    await page.locator('select').filter({ hasText: deVehicleStock.purchase.selectVendor }).selectOption({ label: 'Synthetic Vendor' });
    await page.getByLabel(deVehicleStock.purchase.vin).fill('VWZZZ12345678901');
    await page.getByLabel(deVehicleStock.purchase.make).fill('Volkswagen');
    await page.getByLabel(deVehicleStock.purchase.model).fill('Golf VII');
    await page.getByLabel(new RegExp(`^${deVehicleStock.purchase.year}`)).fill('2019');
    await page.getByLabel(deVehicleStock.purchase.purchasePrice).fill('9000');
    await page.getByLabel(reg.firstRegistration).fill('2019-03-15');
    await page.getByLabel(reg.fuel).selectOption('Diesel');
    await page.getByLabel(reg.powerKw).fill('110');
    await page.getByLabel(reg.certificateNo).fill('ZB-12345');
    await page.getByLabel(reg.keyNumber).fill('KEY-7');

    await expect.poll(() => posts.length).toBeGreaterThan(0);
    const last = posts[posts.length - 1];
    expect(last).toMatchObject({
      first_registration_date: '2019-03-15',
      fuel_type: 'Diesel',
      power_kw: 110,
      registration_certificate_no: 'ZB-12345',
      key_number: 'KEY-7',
    });
    await page.getByLabel(reg.keyNumber).scrollIntoViewIfNeeded();
    await expect(page.getByLabel(reg.fuel)).toHaveValue('Diesel');
    await testInfo.attach('aut1712-purchase-registration-filled-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
    expect(problems).toEqual([]);
  });

  test('WHEN a saved purchase is reopened THEN the registration values are shown', async ({ page }, testInfo) => {
    await mockBase(page);
    const problems = watchForErrors(page);
    await page.route(AutoCorePage.apiRouteMatcher(purchaseUrl), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          draftPurchase({
            first_registration_date: '2019-03-15T00:00:00.000Z',
            fuel_type: 'Diesel',
            power_kw: 110,
            registration_certificate_no: 'ZB-12345',
            key_number: 'KEY-7',
          }),
        ),
      }),
    );
    await new AutoCorePage(page, deVehicleStock.purchase.title).navigate(`/vehicle-stock/purchases/${PURCHASE_ID}`);

    await expect(page.getByLabel(reg.firstRegistration)).toHaveValue('2019-03-15');
    await expect(page.getByLabel(reg.fuel)).toHaveValue('Diesel');
    await expect(page.getByLabel(reg.powerKw)).toHaveValue('110');
    await expect(page.getByLabel(reg.certificateNo)).toHaveValue('ZB-12345');
    await expect(page.getByLabel(reg.keyNumber)).toHaveValue('KEY-7');
    await page.getByLabel(reg.keyNumber).scrollIntoViewIfNeeded();
    await testInfo.attach('aut1712-purchase-registration-reopened-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
    expect(problems).toEqual([]);
  });

  test('WHEN the registration section stays empty THEN the purchase is still saved without those fields', async ({ page }, testInfo) => {
    await mockBase(page);
    const problems = watchForErrors(page);
    const posts: Array<Record<string, unknown>> = [];
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases'), (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      posts.push(route.request().postDataJSON());
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(draftPurchase()) });
    });
    await page.route(AutoCorePage.apiRouteMatcher(purchaseUrl), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(draftPurchase()) }),
    );
    await new AutoCorePage(page, deVehicleStock.purchase.title).navigate('/vehicle-stock/purchases/new');

    await page.locator('select').filter({ hasText: deVehicleStock.purchase.selectVendor }).selectOption({ label: 'Synthetic Vendor' });
    await page.getByLabel(deVehicleStock.purchase.vin).fill('VWZZZ12345678901');
    await page.getByLabel(deVehicleStock.purchase.make).fill('Volkswagen');
    await page.getByLabel(deVehicleStock.purchase.model).fill('Golf VII');
    await page.getByLabel(new RegExp(`^${deVehicleStock.purchase.year}`)).fill('2019');
    await page.getByLabel(deVehicleStock.purchase.purchasePrice).fill('9000');

    await expect.poll(() => posts.length).toBe(1);
    for (const key of ['first_registration_date', 'fuel_type', 'power_kw', 'registration_certificate_no', 'key_number']) {
      expect(posts[0]).not.toHaveProperty(key);
    }
    await expect(page.getByLabel(reg.fuel)).toHaveValue('');
    await page.getByLabel(reg.keyNumber).scrollIntoViewIfNeeded();
    await testInfo.attach('aut1712-purchase-registration-empty-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
    expect(problems).toEqual([]);
  });
});
