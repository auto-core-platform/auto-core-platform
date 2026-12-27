import { test, expect, type Page, type Route } from './fixtures/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_VEHICLE_STOCK } from './helpers/de-vehicle-stock';
import { expectNoPageScroll, PHONE_WIDTHS } from './utils/phone-layout';
import { trackErrors } from './utils/track-errors';
import deVehicleStock from '../../../locales/de/vehicleStock.json' with { type: 'json' };
import { mockNoEmployees } from './utils/mock-employees';

const VEHICLE_ID = 'vehicle-1';

const stockVehicle = {
  id: VEHICLE_ID,
  year: 2020,
  make: 'Volvo',
  model: 'V60',
  vin: null,
  plate: null,
  color: null,
  stock_status: 'IN_STOCK',
  inventory_role: 'DEALER',
  mileage: null,
  cost_basis: 20000,
  first_registration_date: '2020-01-02',
  reserved_for_customer_id: null,
  location_id: null,
  key_number: null,
  registration_certificate_no: null,
  ledger_entries: [],
  purchases: [],
  sales: [],
  workshop_orders: [],
};

async function fulfillJson(route: Route, body: unknown, status = 200) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

async function mockNewSale(page: Page, listing: unknown | null) {
  await mockNoEmployees(page);
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => fulfillJson(route, []));
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}`), (route) =>
    fulfillJson(route, stockVehicle),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/notices`), (route) =>
    fulfillJson(route, { data: [], open_count: 0 }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/parties`), (route) => fulfillJson(route, { data: [], suggested_bill_to: null }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/listing`), (route) =>
    listing
      ? fulfillJson(route, listing)
      : route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }),
  );
}

const priceField = (page: Page) => page.getByLabel(deVehicleStock.sale.salePriceGross);

test.describe('Vehicle sale listing price', () => {
  test('prefills the listing price and shows discount and margin', { tag: ['@golden-vehicle'] }, async ({ page }, testInfo) => {
    const corePage = new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle);
    await mockNewSale(page, { price_display: { price_gross_eur: 24990 } });

    await test.step('desktop prefills the listing price, then shows discount and margin', async () => {
      await corePage.navigate(`/vehicle-stock/sales/new?vehicleId=${VEHICLE_ID}`);

      await expect(priceField(page)).toHaveValue('24.990,00');
      await expect(page.getByText(deVehicleStock.sale.priceInsight.fromListing)).toBeVisible();
      await page.getByTestId('sale-price-insight').scrollIntoViewIfNeeded();
      await expect(page.getByTestId('sale-price-insight')).toContainText('4.990');
      await testInfo.attach('sale-price-prefilled-from-listing-de', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });

      await priceField(page).fill('23990');
      await expect(page.getByText(deVehicleStock.sale.priceInsight.fromListing)).toHaveCount(0);
      await expect(page.getByTestId('sale-price-insight')).toContainText(deVehicleStock.sale.priceInsight.discount);
      await expect(page.getByTestId('sale-price-insight')).toContainText('1.000');
      await testInfo.attach('sale-price-discount-margin-de', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    const errors = trackErrors(page);
    for (const width of PHONE_WIDTHS) {
      await test.step(`fits ${width}px with prefilled price`, async () => {
        await page.setViewportSize({ width, height: 800 });
        await corePage.navigate(`/vehicle-stock/sales/new?vehicleId=${VEHICLE_ID}`);
        await page.getByTestId('sale-price-insight').scrollIntoViewIfNeeded();
        await expect(page.getByTestId('sale-price-insight')).toBeVisible();
        await expectNoPageScroll(page);
        await testInfo.attach(`sale-price-prefilled-de-${width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        });
        expect(errors).toEqual([]);
      });
    }
  });

  test('leaves the price empty without a listing', async ({ page }, testInfo) => {
    const corePage = new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle);
    await mockNewSale(page, null);
    await corePage.navigate(`/vehicle-stock/sales/new?vehicleId=${VEHICLE_ID}`);

    await expect(priceField(page)).toHaveValue('');
    await expect(page.getByTestId('sale-price-insight')).toHaveCount(0);
    await testInfo.attach('sale-price-empty-without-listing-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});
