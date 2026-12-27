import { test, expect, type Page, type Route } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockListResponse } from './utils/mock-factories';
import { mockNoEmployees } from './utils/mock-employees';
import { trackErrors } from './utils/track-errors';
import { expectNoPageScroll } from './utils/phone-layout';
import { draftPurchase, mockPurchaseBase, watchForErrors } from './utils/vehicle-purchase-mocks';
import { deVehicleStock } from '../src/test/de-vehicleStock';
import enVehicleStock from '../../../locales/en/vehicleStock.json' with { type: 'json' };
import deErrors from '../../../locales/de/errors.json' with { type: 'json' };

/** AUT-3577: taking a car over from someone other than its owner asks first. */
const PURCHASE_ID = 'purchase-aut3577';
const purchaseUrl = `/api/vehicle-purchases/${PURCHASE_ID}`;
const SALE_ID = 'sale-1';

test.use({ viewport: { width: 375, height: 812 } });

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const differs = {
  statusCode: 409,
  code: 'VEHICLE_PURCHASE_STOCK_DATA_DIFFERS',
  message: 'differs',
  currentYear: '2018',
  newYear: '2018',
  currentMake: 'Audi',
  newMake: 'Audi',
  currentModel: 'A4 Avant',
  newModel: 'A4 Avant',
  currentOwner: 'Anna Wagner',
  sellerName: 'Max Mustermann',
  currentPlate: 'W 7741 UA',
  currentMileage: '80000',
  newMileage: '5',
  openOrders: JSON.stringify([{ id: 'wo-63', number: 'WO-2026-0063' }]),
};

async function openPurchaseDialog(page: Page, language: 'de' | 'en' = 'de') {
  const copy = language === 'de' ? deVehicleStock : enVehicleStock;
  if (language === 'en') await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'));
  await mockPurchaseBase(page);
  const bodies: Array<string | null> = [];
  await page.route(AutoCorePage.apiRouteMatcher(purchaseUrl), (route) =>
    json(route, 200, draftPurchase(PURCHASE_ID, { vin: 'WAUZZZ8K9BA000001', make: 'Audi', model: 'A4 Avant', year: 2018, mileage: 5 })),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`${purchaseUrl}/receive`), (route) => {
    const body = route.request().postData();
    bodies.push(body);
    if (!body) return json(route, 409, differs);
    return json(route, 201, { ...draftPurchase(PURCHASE_ID, { vin: 'WAUZZZ8K9BA000001' }), status: 'RECEIVED', vehicle_id: 'veh-1' });
  });
  await new AutoCorePage(page, copy.purchase.title).navigate(`/vehicle-stock/purchases/${PURCHASE_ID}`);
  await page.getByRole('button', { name: copy.purchase.receive }).click();
  return { dialog: page.getByRole('alertdialog'), bodies };
}

const isReceive409 = (url: string, status: number) => status === 409 && url.endsWith(`${PURCHASE_ID}/receive`);

test.describe('Purchase from someone other than the owner (AUT-3577)', () => {
  test('WHEN another owner is on file THEN the dialog names owner, plate, mileage and links the open order', async ({
    page,
  }, testInfo) => {
    const problems = watchForErrors(page, isReceive409);
    const { dialog, bodies } = await openPurchaseDialog(page);

    await expect(dialog.getByText('Halter laut Akte: Anna Wagner, Verkäufer: Max Mustermann')).toBeVisible();
    await expect(dialog.getByText('Kennzeichen W 7741 UA bleibt')).toBeVisible();
    await expect(dialog.getByText('80000 → 5')).toBeVisible();
    await expect(dialog.getByText(deVehicleStock.purchase.year)).toHaveCount(0);
    const order = dialog.getByRole('link', { name: 'WO-2026-0063' });
    await expect(order).toHaveAttribute('href', '/workshop/orders/wo-63');
    expect((await order.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expectNoPageScroll(page);
    await testInfo.attach('aut3577-purchase-foreign-owner-de-375', { body: await page.screenshot(), contentType: 'image/png' });

    await dialog.getByRole('button', { name: deVehicleStock.purchase.diff.confirm }).click();
    await expect.poll(() => bodies.length).toBe(2);
    expect(JSON.parse(bodies[1] as string)).toEqual({ confirm_stock_data_overwrite: true });
    expect(problems).toEqual([]);
  });

  test('WHEN the dialog is cancelled THEN nothing is received', async ({ page }, testInfo) => {
    const problems = watchForErrors(page, isReceive409);
    const { dialog, bodies } = await openPurchaseDialog(page);

    await dialog.getByRole('button', { name: deVehicleStock.purchase.diff.cancel }).click();

    await expect(dialog).toHaveCount(0);
    expect(bodies).toEqual([null]);
    expect(problems).toEqual([]);
    await testInfo.attach('aut3577-purchase-cancelled-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN the UI is English THEN the warning is English', async ({ page }, testInfo) => {
    const problems = watchForErrors(page, isReceive409);
    const { dialog } = await openPurchaseDialog(page, 'en');

    await expect(dialog.getByText('Owner on file: Anna Wagner, seller: Max Mustermann')).toBeVisible();
    await expect(dialog.getByText(enVehicleStock.purchase.diff.openOrders)).toBeVisible();
    await testInfo.attach('aut3577-purchase-foreign-owner-en-375', { body: await page.screenshot(), contentType: 'image/png' });
    expect(problems).toEqual([]);
  });
});

async function openSale(page: Page) {
  const customer = { id: 'cust-1', type: 'PRIVATE', first_name: 'Max', last_name: 'Mustermann', email: null };
  await mockNoEmployees(page);
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => json(route, 200, []));
  }
  for (const path of ['/api/vendors', '/api/customers', '/api/vehicles']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => json(route, 200, createMockListResponse([])));
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cust-1'), (route) =>
    json(route, 200, { ...customer, vehicles: [], workshop_orders: [] }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/vehicle-1'), (route) =>
    json(route, 200, {
      id: 'vehicle-1', year: 2020, make: 'Volkswagen', model: 'Golf', vin: null, plate: null, color: null,
      stock_status: 'IN_STOCK', inventory_role: 'DEALER', mileage: null, cost_basis: 10000,
      ledger_entries: [], purchases: [], sales: [], workshop_orders: [],
    }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/vehicle-1/listing'), (route) => json(route, 200, {}));
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/vehicle-1/parties'), (route) => route.fulfill({ json: { data: [], suggested_bill_to: null } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/vehicle-1/notices'), (route) =>
    json(route, 200, { data: [], open_count: 0 }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}`), (route) =>
    json(route, 200, {
      id: SALE_ID, sale_number: 'VS-2026-0001', status: 'DRAFT', vehicle_id: 'vehicle-1', customer_id: 'cust-1',
      sale_price: 12000, buyer_is_consumer: true, trade_in_purchase: null, customer,
    }),
  );
}

async function fillTradeIn(page: Page) {
  const copy = deVehicleStock.sale.tradeIn;
  const section = page.getByRole('region', { name: copy.title });
  await section.getByLabel(copy.allowanceLabel).fill('3000');
  await section.getByLabel(copy.make).fill('Audi');
  await section.getByLabel(copy.model).fill('A4 Avant');
  await section.getByLabel(copy.year).fill('2018');
  await section.getByLabel(copy.mileage).fill('5');
  await section.getByLabel(copy.vin).fill('WAUZZZ8K9BA000001');
}

test.describe('Trade-in of a car someone else owns (AUT-3577)', () => {
  test('WHEN another owner is on file THEN the trade-in asks and saves only after confirmation', async ({
    page,
  }, testInfo) => {
    await openSale(page);
    const bodies: Array<{ confirm_stock_data_overwrite?: boolean }> = [];
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}/trade-in`), (route) => {
      const body = route.request().postDataJSON() as { confirm_stock_data_overwrite?: boolean };
      bodies.push(body);
      if (!body.confirm_stock_data_overwrite) return json(route, 409, differs);
      return json(route, 200, { id: SALE_ID, trade_in_purchase: { id: 'tp-1' } });
    });
    await new AutoCorePage(page, deVehicleStock.sale.title).navigate(`/vehicle-stock/sales/${SALE_ID}`);
    await fillTradeIn(page);

    const dialog = page.getByRole('alertdialog');
    await expect(dialog.getByText('Halter laut Akte: Anna Wagner, Verkäufer: Max Mustermann')).toBeVisible();
    await expect(dialog.getByRole('link', { name: 'WO-2026-0063' })).toBeVisible();
    await expectNoPageScroll(page);
    await testInfo.attach('aut3577-trade-in-foreign-owner-de-375', { body: await page.screenshot(), contentType: 'image/png' });

    await dialog.getByRole('button', { name: deVehicleStock.purchase.diff.confirmTradeIn }).click();
    await expect.poll(() => bodies.length).toBe(2);
    expect(bodies[1].confirm_stock_data_overwrite).toBe(true);
    await expect(page.getByRole('status').filter({ hasText: deVehicleStock.sale.tradeIn.saveStatus.saved })).toBeVisible();
    await testInfo.attach('aut3577-trade-in-confirmed-de-375', { body: await page.screenshot(), contentType: 'image/png' });
  });

  test('WHEN the trade-in VIN is in dealer stock THEN it is rejected without a confirmation', async ({
    page,
  }, testInfo) => {
    const errors = trackErrors(page);
    await openSale(page);
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}/trade-in`), (route) =>
      json(route, 409, { statusCode: 409, code: 'VEHICLE_PURCHASE_VIN_IN_STOCK', message: 'in stock', vehicleId: 'veh-9' }),
    );
    await new AutoCorePage(page, deVehicleStock.sale.title).navigate(`/vehicle-stock/sales/${SALE_ID}`);
    await fillTradeIn(page);

    await expect(page.getByText(deErrors.codes.VEHICLE_PURCHASE_VIN_IN_STOCK)).toBeVisible();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await testInfo.attach('aut3577-trade-in-vin-in-stock-de-375', { body: await page.screenshot(), contentType: 'image/png' });
    expect(errors.filter((error) => !error.includes('409'))).toEqual([]);
  });
});
