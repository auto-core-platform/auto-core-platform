import { test, expect, type Page, type Route } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_VEHICLE_STOCK } from './helpers/de-vehicle-stock';
import deErrors from '../../../locales/de/errors.json' with { type: 'json' };
import deVehicleStock from '../../../locales/de/vehicleStock.json' with { type: 'json' };

const VEHICLE_ID = 'vehicle-1';
const RESERVED_HINT = deVehicleStock.sale.reservedBuyerHint.replace('{{name}}', 'Susi Sorglos');

const reservedVehicle = {
  id: VEHICLE_ID,
  year: 2022,
  make: 'Volvo',
  model: 'V60',
  vin: null,
  plate: null,
  color: null,
  stock_status: 'RESERVED',
  inventory_role: 'USED',
  mileage: null,
  cost_basis: 10000,
  first_registration_date: '2022-01-02',
  reserved_for_customer_id: 'cust-susi',
  reserved_for_customer: { id: 'cust-susi', first_name: 'Susi', last_name: 'Sorglos', company_name: null },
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

async function mockReservedSale(page: Page, vehicle: Record<string, unknown>, onCreate: (route: Route) => Promise<void>) {
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}`), (route) => fulfillJson(route, vehicle));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/notices`), (route) =>
    fulfillJson(route, { data: [], open_count: 0 }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-sales'), (route) => {
    if (route.request().method() === 'POST') return onCreate(route);
    return fulfillJson(route, { data: [], meta: { total: 0, page: 1, pageSize: 20, pageCount: 0 } });
  });
}

for (const viewport of [{ name: 'desktop', width: 1280 }, { name: '375', width: 375 }]) {
  test.describe(`Sale of a reserved vehicle (${viewport.name})`, () => {
    test.use({ viewport: { width: viewport.width, height: 844 } });

    test('prefills the reserving customer as buyer and shows the reservation', { tag: ['@golden-vehicle'] }, async ({ page }, testInfo) => {
      await mockReservedSale(page, reservedVehicle, (route) => fulfillJson(route, { message: 'unexpected' }, 500));
      await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(`/vehicle-stock/sales/new?vehicleId=${VEHICLE_ID}`);

      await expect(page.getByText(RESERVED_HINT)).toBeVisible();
      await expect(page.getByText('Susi Sorglos').first()).toBeVisible();
      await testInfo.attach(`reserved-sale-buyer-prefilled-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });

    test('names the reserving customer when another buyer is refused', { tag: ['@golden-vehicle'] }, async ({ page }, testInfo) => {
      await mockReservedSale(page, reservedVehicle, (route) =>
        fulfillJson(route, {
          statusCode: 409,
          error: 'Conflict',
          code: 'VEHICLE_SALE_RESERVED_FOR_OTHER_CUSTOMER',
          message: 'Vehicle is reserved for a different customer',
          customerName: 'Susi Sorglos',
        }, 409),
      );
      await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
        fulfillJson(route, {
          data: [{ id: 'cust-max', type: 'PRIVATE', first_name: 'Max', last_name: 'Mustermann', email: null }],
          meta: { total: 1, page: 1, pageSize: 10, pageCount: 1 },
        }),
      );
      await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(`/vehicle-stock/sales/new?vehicleId=${VEHICLE_ID}`);

      const buyer = page.getByRole('combobox', { name: /Susi Sorglos/ });
      await buyer.click();
      await page.getByRole('option', { name: /Max Mustermann/ }).click();
      await expect(page.getByRole('combobox', { name: /Max Mustermann/ })).toBeVisible();
      await page.getByLabel(deVehicleStock.sale.salePriceGross).fill('15000');

      const message = deErrors.codes.VEHICLE_SALE_RESERVED_FOR_OTHER_CUSTOMER.replace('{{customerName}}', 'Susi Sorglos');
      await expect(page.getByText(message)).toBeVisible();
      await expect(page.getByText(deVehicleStock.sale.saveStatus.error)).toBeVisible();
      await page.getByRole('combobox', { name: /Max Mustermann/ }).scrollIntoViewIfNeeded();
      await testInfo.attach(`reserved-sale-other-buyer-refused-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    });
  });
}

test.describe('Sale of a vehicle with an expired reservation (AUT-3596)', () => {
  test.use({ viewport: { width: 375, height: 844 } });

  test('WHEN another customer buys THEN one question releases the reservation and the sale is created', { tag: ['@golden-vehicle'] }, async ({ page }, testInfo) => {
    // Relative to the browser's clock: the reservation is always 19 days past its last day.
    const until = new Date(Date.now() - 19 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    let current: Record<string, unknown> = { ...reservedVehicle, reserved_until: until, reserved_at: null, reservation_deposit: '500.00' };
    const patches: unknown[] = [];
    const sales: unknown[] = [];
    const createdSale = {
      id: 'sale-1', sale_number: 'VS-1', status: 'DRAFT', vehicle_id: VEHICLE_ID, customer_id: 'cust-max', sale_price: 15000,
      customer: { id: 'cust-max', type: 'PRIVATE', first_name: 'Max', last_name: 'Mustermann', email: null },
      trade_in_purchase: null,
    };
    await mockReservedSale(page, current, async (route) => {
      sales.push(route.request().postDataJSON());
      await fulfillJson(route, createdSale, 201);
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-sales/sale-1'), (route) => fulfillJson(route, createdSale));
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), (route) =>
      fulfillJson(route, { data: [], meta: { total: 0, page: 1, pageSize: 50, pageCount: 1 } }),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}`), (route) => {
      if (route.request().method() === 'PATCH') {
        patches.push(route.request().postDataJSON());
        current = { ...reservedVehicle, stock_status: 'IN_STOCK', reserved_for_customer_id: null, reserved_for_customer: null };
      }
      return fulfillJson(route, current);
    });
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
      fulfillJson(route, {
        data: [{ id: 'cust-max', type: 'PRIVATE', first_name: 'Max', last_name: 'Mustermann', email: null }],
        meta: { total: 1, page: 1, pageSize: 10, pageCount: 1 },
      }),
    );
    await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(`/vehicle-stock/sales/new?vehicleId=${VEHICLE_ID}`);
    await page.getByLabel(deVehicleStock.sale.salePriceGross).fill('15000');
    await page.getByRole('combobox', { name: /Susi Sorglos/ }).click();
    await page.getByRole('option', { name: /Max Mustermann/ }).click();

    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText('Susi Sorglos');
    await expect(dialog).toContainText('500,00');
    await dialog.getByRole('radio', { name: deVehicleStock.reservation.resolutions.CUSTOMER_CREDIT }).check();
    await testInfo.attach('expired-reservation-question-de-375', { body: await page.screenshot(), contentType: 'image/png' });
    expect(sales).toHaveLength(0);
    await dialog.getByRole('button', { name: deVehicleStock.reservation.expiredSale.action }).click();

    await expect(page).toHaveURL(/\/vehicle-stock\/sales\/sale-1/);
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await expect(page.getByTestId('expired-reservation-notice')).toHaveCount(0);
    expect(patches).toEqual([
      expect.objectContaining({ reserved_for_customer_id: null, reservation_deposit_resolution: 'CUSTOMER_CREDIT' }),
    ]);
    expect(sales[0]).toMatchObject({ vehicle_id: VEHICLE_ID, customer_id: 'cust-max' });
    await testInfo.attach('expired-reservation-released-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });
});
