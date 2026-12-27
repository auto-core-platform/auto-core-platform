import { test, expect } from './fixtures/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { draftPurchase as sharedDraftPurchase, fillPurchaseBase, mockPurchaseBase, watchForErrors } from './utils/vehicle-purchase-mocks';
import { deVehicleStock } from '../src/test/de-vehicleStock';

/** AUT-1712: the purchase captures first registration, fuel, power, certificate and key number. */
const PURCHASE_ID = 'purchase-aut1712';
const purchaseUrl = `/api/vehicle-purchases/${PURCHASE_ID}`;

function draftPurchase(overrides: Record<string, unknown> = {}) {
  return sharedDraftPurchase(PURCHASE_ID, {
    vin: 'WVWZZZ1JZXW000001',
    year: 2019,
    make: 'Volkswagen',
    model: 'Golf VII',
    purchase_price: 9000,
    first_registration_date: null,
    fuel_type: null,
    power_kw: null,
    registration_certificate_no: null,
    key_number: null,
    ...overrides,
  });
}
const reg = deVehicleStock.purchase.registration;

test.use({ viewport: { width: 375, height: 812 } });

test.describe('Vehicle purchase registration data (AUT-1712)', () => {
  test('WHEN the registration section is filled THEN the draft is saved with those values', { tag: ['@golden-vehicle'] }, async ({ page }, testInfo) => {
    await mockPurchaseBase(page);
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

    await fillPurchaseBase(page);
    await page.getByLabel(reg.firstRegistration).fill('2019-03-15');
    await page.getByLabel(reg.fuel).selectOption('DIESEL');
    await page.getByLabel(reg.powerKw).fill('110');
    await page.getByLabel(reg.certificateNo).fill('ZB-12345');
    await page.getByLabel(reg.keyNumber).fill('KEY-7');

    await expect.poll(() => posts.length).toBeGreaterThan(0);
    const last = posts[posts.length - 1];
    expect(last).toMatchObject({
      first_registration_date: '2019-03-15',
      fuel_type: 'DIESEL',
      power_kw: 110,
      registration_certificate_no: 'ZB-12345',
      key_number: 'KEY-7',
    });
    await page.getByLabel(reg.keyNumber).scrollIntoViewIfNeeded();
    await expect(page.getByLabel(reg.fuel)).toHaveValue('DIESEL');
    await testInfo.attach('aut1712-purchase-registration-filled-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
    expect(problems).toEqual([]);
  });

  test('WHEN a saved purchase is reopened THEN the registration values are shown', async ({ page }, testInfo) => {
    await mockPurchaseBase(page);
    const problems = watchForErrors(page);
    await page.route(AutoCorePage.apiRouteMatcher(purchaseUrl), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          draftPurchase({
            first_registration_date: '2019-03-15T00:00:00.000Z',
            fuel_type: 'DIESEL',
            power_kw: 110,
            registration_certificate_no: 'ZB-12345',
            key_number: 'KEY-7',
          }),
        ),
      }),
    );
    await new AutoCorePage(page, deVehicleStock.purchase.title).navigate(`/vehicle-stock/purchases/${PURCHASE_ID}`);

    await expect(page.getByLabel(reg.firstRegistration)).toHaveValue('15.03.2019');
    await expect(page.getByLabel(reg.fuel)).toHaveValue('DIESEL');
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
    await mockPurchaseBase(page);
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

    await fillPurchaseBase(page);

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

  test('WHEN saved optional fields are emptied and the page reloads THEN they stay empty', async ({ page }, testInfo) => {
    await mockPurchaseBase(page);
    const problems = watchForErrors(page);
    let stored: Record<string, unknown> = draftPurchase({ plate: 'W-1AB', color: 'Rot', mileage: 1000, key_number: 'KEY-7' });
    await page.route(AutoCorePage.apiRouteMatcher(purchaseUrl), (route) => {
      if (route.request().method() === 'PATCH') stored = { ...stored, ...route.request().postDataJSON() };
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(stored) });
    });
    const copy = deVehicleStock.purchase;
    await new AutoCorePage(page, copy.title).navigate(`/vehicle-stock/purchases/${PURCHASE_ID}`);
    const fields = [copy.plate, copy.color, copy.mileage, reg.keyNumber].map((label) => page.getByLabel(label, { exact: true }));
    await expect(fields[0]).toHaveValue('W-1AB');

    for (const field of fields) await field.fill('');

    await expect.poll(() => [stored.plate, stored.color, stored.mileage, stored.key_number]).toEqual([null, null, null, null]);
    await expect(page.getByText(deVehicleStock.shared.saved, { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByLabel(copy.make)).toHaveValue('Volkswagen');
    for (const field of fields) await expect(field).toHaveValue('');
    await fields[0].scrollIntoViewIfNeeded();
    await testInfo.attach('aut3593-purchase-cleared-fields-reloaded-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(problems).toEqual([]);
  });
});
