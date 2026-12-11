import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { trackErrors } from './utils/track-errors';
import { mockPurchaseBase } from './utils/vehicle-purchase-mocks';
import { deVehicleStock } from '../src/test/de-vehicleStock';
import deErrors from '../../../locales/de/errors.json' with { type: 'json' };

/** AUT-1692: the purchase form flags VIN, make, model and year at the field and never saves invalid values. */
const PURCHASE_ID = 'purchase-aut1692';
const purchaseUrl = `/api/vehicle-purchases/${PURCHASE_ID}`;
const nextYear = new Date().getUTCFullYear() + 1;
const p = deVehicleStock.purchase;

test.use({ viewport: { width: 375, height: 812 } });

function draftPurchase(overrides: Record<string, unknown> = {}) {
  return {
    id: PURCHASE_ID,
    status: 'DRAFT',
    seller_type: 'VENDOR',
    vendor_id: 'vendor-1',
    customer_id: null,
    vin: 'WVWZZZ1JZXW000001',
    make: 'Volkswagen',
    model: 'Golf VII',
    year: 2018,
    plate: null,
    color: null,
    mileage: null,
    purchase_price: 9000,
    vehicle_id: null,
    ...overrides,
  };
}

function recordPosts(page: Page) {
  const posts: Array<Record<string, unknown>> = [];
  return page
    .route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases'), (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      posts.push(route.request().postDataJSON());
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(draftPurchase()) });
    })
    .then(() => posts);
}

async function openNewAndFill(page: Page, values: { vin: string; make: string; model: string; year: string }) {
  await new AutoCorePage(page, p.title).navigate('/vehicle-stock/purchases/new');
  await page.locator('select').filter({ hasText: p.selectVendor }).selectOption({ label: 'Synthetic Vendor' });
  await page.getByLabel(p.vin).fill(values.vin);
  await page.getByLabel(p.make).fill(values.make);
  await page.getByLabel(p.model).fill(values.model);
  await page.getByLabel(new RegExp(`^${p.year}`)).fill(values.year);
  await page.getByLabel(p.purchasePrice).fill('9000');
}

test.describe('Vehicle purchase identity validation (AUT-1692)', () => {
  test('WHEN VIN is 123, make is blank and year is 2099 THEN each field shows its error and nothing is saved', { tag: ['@golden-vehicle'] }, async ({
    page,
  }, testInfo) => {
    await mockPurchaseBase(page);
    const problems = trackErrors(page);
    const posts = await recordPosts(page);

    await test.step('VIN 123, blank make and year 2099 show field errors and nothing is saved', async () => {
      await openNewAndFill(page, { vin: '123', make: '   ', model: 'Golf VII', year: '2099' });

      await expect(page.getByRole('alert').filter({ hasText: p.vinInvalid })).toBeVisible();
      await expect(page.getByRole('alert').filter({ hasText: p.makeRequired })).toBeVisible();
      await expect(
        page.getByRole('alert').filter({ hasText: p.yearTooLate.replace('{{max}}', String(nextYear)) }),
      ).toBeVisible();
      await expect(page.getByLabel(p.vin)).toHaveAttribute('aria-invalid', 'true');
      // Negative check: wait past the 750 ms autosave debounce.
      await page.waitForTimeout(1500);
      expect(posts).toHaveLength(0);
      expect(problems).toEqual([]);
      await testInfo.attach('aut1692-purchase-field-errors-de-375', {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
    });

    await test.step('model of only spaces shows the model error and nothing is saved', async () => {
      await openNewAndFill(page, { vin: 'WVWZZZ1JZXW000001', make: 'Volkswagen', model: '   ', year: '2018' });

      await expect(page.getByRole('alert').filter({ hasText: p.modelRequired })).toBeVisible();
      await page.waitForTimeout(1500);
      expect(posts).toHaveLength(0);
      expect(problems).toEqual([]);
      await testInfo.attach('aut1692-purchase-model-blank-de-375', {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
    });
  });

  test('WHEN the values are valid, with spaces around them and year next year THEN the trimmed payload is saved', { tag: ['@golden-vehicle'] }, async ({
    page,
  }, testInfo) => {
    await mockPurchaseBase(page);
    const problems = trackErrors(page);
    const posts = await recordPosts(page);
    await page.route(AutoCorePage.apiRouteMatcher(purchaseUrl), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(draftPurchase({ year: nextYear })) }),
    );
    await openNewAndFill(page, {
      vin: ' wvwzzz1jzxw000001 ',
      make: ' Volkswagen ',
      model: ' Golf VII ',
      year: String(nextYear),
    });

    await expect.poll(() => posts.length).toBe(1);
    expect(posts[0]).toMatchObject({
      vin: 'WVWZZZ1JZXW000001',
      make: 'Volkswagen',
      model: 'Golf VII',
      year: nextYear,
    });
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(problems).toEqual([]);
    await testInfo.attach('aut1692-purchase-valid-saved-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
  });

  test('WHEN a legacy draft with an invalid VIN is received THEN the 422 reason is shown in plain text', async ({
    page,
  }, testInfo) => {
    await mockPurchaseBase(page);
    const problems = trackErrors(page, { status: 422, urlSuffix: `${PURCHASE_ID}/receive` });
    await page.route(AutoCorePage.apiRouteMatcher(purchaseUrl), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(draftPurchase({ vin: '123' })),
      }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`${purchaseUrl}/receive`), (route) =>
      route.fulfill({
        status: 422,
        contentType: 'application/json',
        body: JSON.stringify({
          statusCode: 422,
          code: 'VEHICLE_PURCHASE_VIN_INVALID',
          message: 'vin must be 17 characters',
          field: 'vin',
        }),
      }),
    );
    await new AutoCorePage(page, p.title).navigate(`/vehicle-stock/purchases/${PURCHASE_ID}`);

    await expect(page.getByRole('alert').filter({ hasText: p.vinInvalid })).toBeVisible();
    await page.getByRole('button', { name: p.receive }).click();
    const toast = page.getByText(deErrors.codes.VEHICLE_PURCHASE_VIN_INVALID).first();
    await expect(toast).toBeVisible();
    // Let the toast finish fading in so the screenshot shows it fully opaque.
    await expect(toast).toHaveCSS('opacity', '1');
    expect(problems).toEqual([]);
    await testInfo.attach('aut1692-purchase-receive-422-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
  });
});
