import { test, expect, type Page, type Route } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockListResponse } from './utils/mock-factories';
import { mockNoEmployees } from './utils/mock-employees';
import { trackErrors } from './utils/track-errors';
import { expectNoPageScroll } from './utils/phone-layout';
import { deVehicleStock } from '../src/test/de-vehicleStock';
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' };

/** AUT-1690: purchase and trade-in offer the customer's vehicles and take over a known VIN. */
const CUSTOMER = { id: 'cust-1', type: 'PRIVATE', first_name: 'Max', last_name: 'Mustermann', email: null };
const GOLF = {
  id: 'veh-golf',
  customer_id: 'cust-1',
  vin: 'WVWZZZ1KZAW123456',
  make: 'Volkswagen',
  model: 'Golf VII',
  year: 2018,
  plate: 'W-12345AB',
  first_registration_date: '2018-05-04',
  mileage: 98000,
  color: 'Schwarz',
};
/** More other-owner rows than one list page: the customer's own vehicles must not depend on the list. */
const FOREIGN_ROWS = Array.from({ length: 60 }, (_, index) => ({
  ...GOLF,
  id: `veh-other-${index}`,
  customer_id: 'cust-2',
  vin: `WVWZZZ1KZAW9${String(index).padStart(5, '0')}`,
  plate: `W-9${String(index).padStart(4, '0')}ZZ`,
}));

test.use({ viewport: { width: 375, height: 812 } });

async function fulfillJson(route: Route, body: unknown) {
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}

async function mockBase(page: Page, listRows: unknown[], ownedVehicles: unknown[] = []) {
  await mockNoEmployees(page);
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => fulfillJson(route, []));
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) => fulfillJson(route, createMockListResponse([])));
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases/vin-check'), (route) =>
    fulfillJson(route, { inStock: false, vehicleId: null, knownVehicleId: null }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
    fulfillJson(route, createMockListResponse([CUSTOMER])),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cust-1'), (route) =>
    fulfillJson(route, { ...CUSTOMER, vehicles: ownedVehicles, workshop_orders: [] }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), (route) => {
    const search = (new URL(route.request().url()).searchParams.get('search') ?? '').toLowerCase();
    const rows = listRows.filter((vehicle) => JSON.stringify(vehicle).toLowerCase().includes(search));
    return fulfillJson(route, createMockListResponse(rows));
  });
}

async function pickCustomerSeller(page: Page) {
  await page.locator('select').first().selectOption('CUSTOMER');
  await page.getByText(deCustomers.search.selectPlaceholder).click();
  await page.getByPlaceholder(deCustomers.search.searchPlaceholder).fill('Mustermann');
  await page.getByRole('option', { name: /Max Mustermann/ }).click();
}

test.describe('Vehicle lookup in purchase (AUT-1690)', () => {
  test('WHEN a private seller is chosen THEN only their vehicles are offered and one click fills the fields', async ({
    page,
  }, testInfo) => {
    const errors = trackErrors(page);
    await mockBase(page, FOREIGN_ROWS, [GOLF]);
    await new AutoCorePage(page, deVehicleStock.purchase.title).navigate('/vehicle-stock/purchases/new');
    await pickCustomerSeller(page);

    await expect(page.getByRole('button', { name: /Golf VII · W-12345AB/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /ZZ/ })).toHaveCount(0);
    await page.getByRole('button', { name: /Golf VII · W-12345AB/ }).click();

    await expect(page.getByLabel(deVehicleStock.purchase.vin)).toHaveValue(GOLF.vin);
    await expect(page.getByLabel(deVehicleStock.purchase.make)).toHaveValue('Volkswagen');
    await expect(page.getByLabel(deVehicleStock.purchase.model)).toHaveValue('Golf VII');
    await expect(page.getByLabel(new RegExp(`^${deVehicleStock.purchase.year}`))).toHaveValue('2018');
    await expect(page.getByLabel(deVehicleStock.purchase.plate)).toHaveValue('W-12345AB');
    await expect(page.getByLabel(deVehicleStock.purchase.mileage)).toHaveValue('98.000');
    await expect(page.getByLabel(deVehicleStock.purchase.color)).toHaveValue('Schwarz');
    await expect(page.getByRole('status').filter({ hasText: deVehicleStock.lookup.applied })).toBeVisible();
    await expectNoPageScroll(page);
    await testInfo.attach('aut1690-purchase-customer-vehicle-picked-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
    expect(errors).toEqual([]);
  });

  test('WHEN a known VIN is typed THEN empty fields are filled and typed values stay', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockBase(page, [GOLF]);
    await new AutoCorePage(page, deVehicleStock.purchase.title).navigate('/vehicle-stock/purchases/new');

    await page.getByLabel(deVehicleStock.purchase.make).fill('Typed make');
    await page.getByLabel(deVehicleStock.purchase.vin).fill(GOLF.vin.toLowerCase());

    await expect(page.getByLabel(deVehicleStock.purchase.model)).toHaveValue('Golf VII');
    await expect(page.getByLabel(deVehicleStock.purchase.plate)).toHaveValue('W-12345AB');
    await expect(page.getByLabel(deVehicleStock.purchase.make)).toHaveValue('Typed make');
    await expect(page.getByRole('status').filter({ hasText: deVehicleStock.lookup.applied })).toBeVisible();
    await testInfo.attach('aut1690-purchase-vin-taken-over-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
    expect(errors).toEqual([]);
  });

  test('WHEN the VIN is unknown THEN nothing is taken over and no hint shows', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockBase(page, [GOLF]);
    await new AutoCorePage(page, deVehicleStock.purchase.title).navigate('/vehicle-stock/purchases/new');

    const lookup = page.waitForResponse((response) => response.url().includes('/api/vehicles?') && response.url().includes('search=WVWZZZ1KZAW000000'));
    await page.getByLabel(deVehicleStock.purchase.vin).fill('WVWZZZ1KZAW000000');
    await lookup;
    await expect(page.getByLabel(deVehicleStock.purchase.model)).toHaveValue('');
    await expect(page.getByRole('status').filter({ hasText: deVehicleStock.lookup.applied })).toHaveCount(0);
    await testInfo.attach('aut1690-purchase-vin-unknown-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(errors).toEqual([]);
  });
});

const SALE_ID = 'sale-1';
const STOCK_VEHICLE = {
  id: 'vehicle-1', year: 2020, make: 'Volkswagen', model: 'Golf', vin: null, plate: null, color: null,
  stock_status: 'IN_STOCK', inventory_role: 'DEALER', mileage: null, cost_basis: 10000,
  first_registration_date: '2020-01-02', reserved_for_customer_id: null, location_id: null, key_number: null,
  registration_certificate_no: null, ledger_entries: [], purchases: [], sales: [], workshop_orders: [],
};
const SALE = {
  id: SALE_ID, sale_number: 'VS-2026-0001', status: 'DRAFT', vehicle_id: 'vehicle-1', customer_id: 'cust-1',
  sale_price: 12000, buyer_is_consumer: true, trade_in_purchase: null, customer: CUSTOMER,
};

test.describe('Vehicle lookup in trade-in (AUT-1690)', () => {
  test('WHEN the buyer has vehicles THEN the trade-in offers them and a click fills the fields', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockBase(page, FOREIGN_ROWS, [GOLF]);
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/vehicle-1'), (route) => fulfillJson(route, STOCK_VEHICLE));
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/vehicle-1/listing'), (route) => fulfillJson(route, {}));
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/vehicle-1/parties'), (route) => route.fulfill({ json: { data: [], suggested_bill_to: null } }));
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/vehicle-1/notices'), (route) =>
      fulfillJson(route, { data: [], open_count: 0 }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}`), (route) => fulfillJson(route, SALE));
    await new AutoCorePage(page, deVehicleStock.sale.title).navigate(`/vehicle-stock/sales/${SALE_ID}`);

    const tradeIn = page.getByRole('region', { name: deVehicleStock.sale.tradeIn.title });
    await tradeIn.getByRole('button', { name: /Golf VII · W-12345AB/ }).click();
    await expect(tradeIn.getByLabel(deVehicleStock.sale.tradeIn.vin)).toHaveValue(GOLF.vin);
    await expect(tradeIn.getByLabel(deVehicleStock.sale.tradeIn.make)).toHaveValue('Volkswagen');
    await expect(tradeIn.getByLabel(deVehicleStock.sale.tradeIn.model)).toHaveValue('Golf VII');
    await expect(tradeIn.getByLabel(deVehicleStock.sale.tradeIn.year)).toHaveValue('2018');
    await expect(tradeIn.getByLabel(deVehicleStock.sale.tradeIn.firstRegistration)).toHaveValue('04.05.2018');
    await expect(tradeIn.getByLabel(deVehicleStock.sale.tradeIn.plateOptional)).toHaveValue('W-12345AB');
    await expect(tradeIn.getByLabel(deVehicleStock.sale.tradeIn.mileage)).toHaveValue('98.000');
    await expect(tradeIn.getByRole('status').filter({ hasText: deVehicleStock.lookup.applied })).toBeVisible();
    await tradeIn.scrollIntoViewIfNeeded();
    await testInfo.attach('aut1690-tradein-customer-vehicle-picked-de-375', {
      body: await tradeIn.screenshot(),
      contentType: 'image/png',
    });
    expect(errors).toEqual([]);
  });
});
